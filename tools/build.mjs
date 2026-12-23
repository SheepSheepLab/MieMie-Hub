import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';

const project = fileURLToPath(new URL('../', import.meta.url));
const flags = new Map();
for (const arg of process.argv.slice(2)) {
  const match = /^--(bundled|output-dir)=(.*)$/.exec(arg);
  if (!match || flags.has(match[1])) throw Error('Use --bundled=<comma-separated IDs> and --output-dir=<directory>.');
  flags.set(match[1], match[2]);
}
const output = path.resolve(project, flags.get('output-dir') || 'build');
const read = file => readFile(path.join(project, file), 'utf8');
const data = JSON.parse(await read('packaging/script-template.json'));
const pkg = JSON.parse(await read('package.json'));
if (typeof pkg.version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$(?![\s\S])/.test(pkg.version)) throw Error('MieMie 官方版本必须使用纯 MAJOR.MINOR.PATCH。');
const identity = {schemaVersion: 1, productId: 'miemie.hub', version: pkg.version, scriptId: data.id};
// Production must carry a real official endpoint; development may remain offline.
// This setting contains only a public root URL, never server secrets.
const buildMode = process.env.MIEMIE_BUILD_MODE || 'development';
if (!['development', 'production'].includes(buildMode)) throw Error('MIEMIE_BUILD_MODE 必须为 development 或 production。');
let defaultRegistry = '';
if (buildMode === 'production' && !process.env.MIEMIE_DEFAULT_REGISTRY_URL) throw Error('生产构建必须配置真实官方 HTTPS Registry 地址。');
if (process.env.MIEMIE_DEFAULT_REGISTRY_URL) {
  const url = new URL(process.env.MIEMIE_DEFAULT_REGISTRY_URL);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(buildMode === 'development' && loopback && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('默认 Registry 必须为不含凭据的 HTTPS 服务根地址（开发模式允许本机 HTTP）。');
  const placeholder = /(?:^|\.)(?:example\.(?:com|org|net)|example|invalid|test|localhost|local)$/.test(url.hostname.replace(/\.$/, ''));
  if (buildMode === 'production' && (loopback || placeholder || /^[\d.]+$/.test(url.hostname) || url.hostname.startsWith('[') || !url.hostname.includes('.'))) throw Error('生产构建必须配置真实官方 HTTPS Registry 域名，不能使用示例或本机地址。');
  defaultRegistry = url.origin;
}
const {default:buildAbout} = await import('../about/build.cjs');
const {HUB_PRODUCT} = await import('../src/product-identity.js');
const icons = {home: 'data:image/png;base64,' + (await readFile(path.join(project, 'assets/hub.png'))).toString('base64')};
for (const name of ['center', 'settings', 'fallback']) {
  icons[name] = 'data:image/svg+xml;base64,' + (await readFile(path.join(project, `assets/launcher/watch-${name}.svg`))).toString('base64');
}
const assets = {
  icons,
  shellStyles: (await read('assets/theme.css')) + '\n' + (await read('assets/shell.css')),
  menuStyles: (await read('assets/launcher.css')) + '\n' + (await read('assets/panel-transitions.css')),
  hubStyles: await read('assets/hub-panels.css'),
  notificationStyles: await read('assets/notification-center.css'),
  notificationMascot: 'data:image/png;base64,' + (await readFile(path.join(project, 'assets/notification-mascot.png'))).toString('base64'),
  orbHTML: (await read('assets/orb.html')).replace(' src="__HUB_ICON__"', ''),
};
// Build-only assembly; Core has no imports or identifiers for specific bundles.
const bundled = [], includedProducts = [], bundledSources = [], seen = new Set();
const selected = flags.has('bundled') ? new Set(flags.get('bundled').split(',').filter(Boolean)) : null;
const within = (directory, file) => {
  const resolved = path.resolve(project, directory, file);
  if (!resolved.startsWith(path.resolve(project, directory) + path.sep)) throw Error('Bundle path escapes its directory.');
  return resolved;
};
for (const entry of JSON.parse(await read('packaging/bundled-extensions.json'))) {
  if (!/^extensions\/[a-z0-9-]+$/.test(entry.directory) || !/^[A-Za-z_$][\w$]*$/.test(entry.factory)) throw Error('Invalid bundle declaration.');
  const manifest = JSON.parse(await read(entry.directory + '/manifest.json'));
  if (seen.has(manifest.id)) throw Error('Duplicate bundle ID.');
  seen.add(manifest.id);
  if (selected && !selected.has(manifest.id)) continue;
  // Only bundles opting into the host's release cycle inherit its version.
  // Both the launcher runtime and the local About pages use this same manifest.
  if (entry.versionSource === 'hub') manifest.version = pkg.version;
  const resources = {};
  for (const [key, file] of Object.entries(entry.resources || {})) {
    const bytes = await readFile(within(entry.directory, file));
    resources[key] = file.endsWith('.png') ? 'data:image/png;base64,' + bytes.toString('base64') : bytes.toString('utf8');
  }
  const source = (await readFile(within(entry.directory, manifest.entry), 'utf8')).replace(/^export /gm, '');
  includedProducts.push(manifest);
  bundledSources.push(source);
  if (entry.policy && (Object.keys(entry.policy).some(key => key !== 'management') || entry.policy.management !== 'hub')) throw Error('Invalid bundled distribution policy.');
  const classification = entry.classification ?? 'community';
  if (!['community', 'official'].includes(classification)) throw Error('Invalid bundled extension identity.');
  let resourceSource = JSON.stringify(resources);
  if (entry.about) {
    const profile = JSON.parse(await readFile(within(entry.directory, entry.about), 'utf8'));
    const product = buildAbout.bundled(manifest, entry.directory, profile);
    resourceSource = '{...' + resourceSource + ',mountAbout:options=>mountMieMieAbout(options,' + JSON.stringify(product) + ')}';
  }
  bundled.push('{manifest:' + JSON.stringify(manifest) + ',classification:' + JSON.stringify(classification) + ',policy:' + JSON.stringify(entry.policy || {}) + ',factory:api=>' + entry.factory + '(api,' + resourceSource + ')}');
}
if (selected && [...selected].some(id => !seen.has(id))) throw Error('Unknown bundled Extension ID.');
const functions = [];
const qrSource = (await read('src/vendor/qrcode-generator.mjs')).replace(/^export default qrcode;\s*$/m, '').replace(/^export /gm, '');
const qrLicense = await read('src/vendor/qrcode-generator-LICENSE');
functions.push('const hubQRCode = (() => {\n/*\n' + qrLicense + '*/\n' + qrSource + '\nreturn qrcode;\n})();');
for (const file of ['src/product-identity.js', 'about/page.js', 'src/ui-copy.js', 'src/motion-tuning.js', 'src/honeycomb-launcher.js', 'src/sidebar-launcher.js', 'src/surface-motion.js', 'src/surface-controller.js', 'src/extension-runtime.js', 'src/hub-root.js', 'src/hub-update-check.js', 'src/script-update-fields.js', 'src/hub-script-host.js', 'src/hub-self-update.js', 'src/registry-client.js', 'src/extension-packages.js', 'src/submission-select.js', 'src/hub-capsule.js', 'src/project-info.js', 'src/release-notes.js', 'src/extension-center.js', 'src/notification-center.js', 'src/native-notifications.js', 'src/notification-motion.js', 'src/notification-view.js', 'src/hub-ui.js', 'src/bundled-extensions.js']) {
  let source = (await read(file)).replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  functions.push(source);
}
const content = [
  '// MieMie-Hub-Build: ' + JSON.stringify(identity),
  '// ' + HUB_PRODUCT.name + ' ' + pkg.version + ' · 通知中心 / Hub 自更新 / 基于咩咩工具箱 1.0.1',
  '(() => {',
  "'use strict';",
  'const h=window.parent;',
  'if(h.__MieMieHub){h.__MieMieHub.open();return;}',
  "if(h.__meemeCombinedUI||(h.__meemeTranslation01&&!h.__MieMiePolisherSource)){h.alert(" + JSON.stringify('请先停用旧咩咩工具箱或旧版独立脚本并刷新，再启用' + HUB_PRODUCT.name + '。原有设置会沿用。') + ");return;}",
  'const HUB_VERSION=' + JSON.stringify(pkg.version) + ';',
  'const HUB_BUILD_MODE=' + JSON.stringify(buildMode) + ';',
  'const HUB_DEFAULT_REGISTRY_URL=' + JSON.stringify(defaultRegistry) + ';',
  'const __MIEMIE_ABOUT__=' + JSON.stringify(buildAbout(includedProducts)) + ';',
  'const HUB_ASSETS=' + JSON.stringify(assets) + ';',
  ...functions,
  ...bundledSources,
  'const BUNDLED_EXTENSIONS=[' + bundled.join(',') + '];',
  await read('src/bootstrap.js'),
  '})();\n',
].join('\n');
new vm.Script(content, {filename: 'miemie-hub.js'});
data.name = HUB_PRODUCT.name + ' ' + pkg.version;
data.info = '包含通知中心、固定设置、扩展中心及按发行配置加载的随包扩展；润色请另行导入独立扩展。首次从旧版本升级需手动导入并停用旧 Hub。设置可查询官方 GitHub Release；全局脚本支持校验后就地更新自身。浏览器 CORS 或宿主校验失败时拒绝安装；请保留更新前请求下载的恢复文件。扩展中心支持 Catalog、Discord 投稿管理和作者 GitHub Package 安装更新；在线服务地址可由构建预设，开发测试通过构建参数配置。';
data.content = content;
await mkdir(output, {recursive: true});
await writeFile(path.join(output, 'miemie-hub.js'), content);
const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n');
const assetName = 'MieMie-Hub-' + pkg.version + '.json';
await writeFile(path.join(output, HUB_PRODUCT.name + '-' + pkg.version + '.json'), bytes);
await writeFile(path.join(output, assetName), bytes);
const hash = value => createHash('sha256').update(value).digest('hex');
const update = {schemaVersion: 1, productId: identity.productId, version: pkg.version, tag: 'v' + pkg.version,
  format: 'tavern-helper-script', scriptId: data.id,
  asset: {name: assetName, size: bytes.length, sha256: hash(bytes)}, contentSha256: hash(Buffer.from(content))};
await writeFile(path.join(output, 'MieMie-Hub-update.json'), JSON.stringify(update, null, 2) + '\n');
console.log('Built ' + data.name + ' · ' + Buffer.byteLength(content) + ' bytes');
