# MieMie Hub · 咩咩Hub

在 SillyTavern 里用一个入口打开时间线、查找扩展，管理已安装的脚本。只想用时间线，装 Hub 就够了。

**源码版本 `2027.1.0`** · [最新正式版](https://github.com/SheepSheepLab/MieMie-Hub/releases/latest) · [项目源码](https://github.com/SheepSheepLab/MieMie-Hub) · [下载与更新日志](https://github.com/SheepSheepLab/MieMie-Hub/releases) · [扩展开发指南](docs/EXTENSION-DEVELOPER-GUIDE.md) · [反馈问题](https://github.com/SheepSheepLab/MieMie-Hub/issues)

咩咩Hub 是咩咩（MieMie）开源软件与社区生态的官方项目。生态由 SheepSheep 发起和创建（Founder / 创始人）；SheepSheepLab 是官方 GitHub 开发、维护与发布命名空间，官方项目主要通过该命名空间维护和发布，并欢迎社区贡献者共同参与。

## 安装 Hub

1. 在[最新正式版](https://github.com/SheepSheepLab/MieMie-Hub/releases/latest)的附件中下载 `MieMie-Hub-<版本号>.json`。`MieMie-Hub-update.json` 供更新程序读取。
2. 在酒馆助手的全局脚本中导入并启用，打开 Hub，选择「时间线」或「扩展中心」。
3. 已安装的用户可在「设置」里检查 Hub 更新。首次安装或从不支持自更新的版本升级时，手动导入正式包。

> **更新前请保存编辑、停止生成并导出旧脚本。** 如果更新后扩展无法启动，可手动恢复。物理卸载会删除脚本条目和它的 `data`，不会自动备份。请只安装信任的作者发布的脚本。

## 快捷入口与时间线

在「设置 → 悬浮球」中选择右侧栏模式。鼠标移到屏幕右缘，或从右边缘向左滑动即可展开。入口随页面居中，放不下时可滚动，点边缘的小图标会先移入正常显示区。

时间线切换器随 Hub 安装和更新。打开单人角色聊天后，可在绑定的世界书中选择当前篇章和下一篇。「自动连接时间线」为符合规则的相邻篇章设置接续关系，「自动模式」控制对话中的推进。修改前请核对选中的世界书和章节。

## 扩展中心

首页保留一个「扩展中心」入口，内部为 **发现 / 已安装 / 我的**。发现页始终是普通用户视角，编辑和上下架只在「我的」。在线服务不可达时，Core、时间线和本地扩展照常运行。

- **发现**：从在线服务获取当前身份有权看到的主动投稿，分页、搜索及来源筛选；未登录只展示公开项目。作者与 Discord 投稿者分别展示；机器兼容性不等于官方审核。
- **GitHub**：文件始终来自作者自己的公开 Repository / Release。符合 [Package v1](docs/EXTENSION-PACKAGE.md) 才能安装；普通 GitHub 项目仍可跳转获取。也可直接输入作者仓库预览安装兼容性。
- **Discord**：仅展示原帖入口，不缓存临时 CDN 附件或自动安装。
- **已安装**：打开、启停、检查更新、更新，以及确认后物理卸载已识别的全局 Package。未识别为 Package 的运行扩展明确标为「Runtime 注销」，不会冒称已删除助手条目。
- **我的**：投稿、编辑、上下架，以及服务器成员限定可见。Registry 登录会话仅留在当前 Hub 内存；重载后需重新登录。Official 身份来自服务端可信角色；治理后台独立于 Hub。

从 1.1.1 起，GitHub 投稿的简介取自作者仓库 About，修改后会在目录同步时更新。Discord 投稿仍在 Hub 填写简介。投稿表单与详情已移除自定义标签。

发现页可直接粘贴作者的 GitHub 仓库地址，点击「预览」查看安装兼容性。GitHub 项目在「发现」和「已安装」共用仓库简介，没有可用的仓库资料时可显示本机缓存或安装包说明。在扩展详情和「设置 → Hub 更新」中，可以展开对应版本的更新日志。已装版本和最新发行分别显示。

<details>
<summary>投稿、Discord 登录与目录治理</summary>

普通用户打开「发现」直接使用构建内置的官方服务，在扩展中心右上角使用 Discord 登录，不需要 MieMie 账号或任何服务配置。扩展中心不提供 Registry 地址输入。设置不再显示高级入口；开发服务通过构建参数配置，已有自定义地址偏好继续沿用。官方生产构建内置 `https://registry.sheepsheeplab.com`；普通开发构建可离线。OAuth Secret、管理员 ID 名单始终只在服务器。配置见 [生态使用与安全边界](docs/ECOSYSTEM.md) 及 [Registry 部署说明](https://github.com/SheepSheepLab/MieMie-Registry/blob/main/docs/DEPLOYMENT.md)。

### Discord 登录

普通网页酒馆从「Discord 登录」菜单选择授权窗口、授权链接或扫码。支持系统浏览器跳转的 TT 酒馆会显示「在默认浏览器中授权」，需要 Registry 0.7.3 或以上并启用 TT 来源。选择「授权链接」后，点击链接即可复制一次性地址，成功时会短暂显示「已复制」。在指定浏览器里打开该链接，或用手机相机打开扫码入口提供的授权链接。在 Discord 官方页面完成授权后，返回原 Hub 页面。登录结果使用绑定原 Origin 和 PKCE 的一次性交接，不依赖弹窗消息或第三方 Cookie；收到 Registry 会话后验证当前用户并刷新「我的」。原消息交接保持旧服务兼容。生产发布构建使用 `MIEMIE_BUILD_MODE=production` 和真实 `MIEMIE_DEFAULT_REGISTRY_URL`。关闭 Hub/重载后需重新登录；不要复制任何 Token。

## Catalog 类型与治理

发现页区分 Community / MieMie 官方、酒馆扩展 / 独立应用 / Web 工具及平台。只有 Tavern + managed_install + 有效 Package 可以进入安装；独立程序跳转作者发布页，Web 工具跳转其 HTTPS 网站，Hub 不执行 EXE/APK/DMG。投稿的 Source、Type、Distribution 与 Platforms 分开；Official 身份由 Registry 服务端治理，Hub 投稿表单不提供身份选择。管理操作全部移至 Registry `/admin`，普通 Hub 不提供 Ban、角色、保护或审计操作。

</details>

## 通知中心

聊天顶部的咩咩像素头像是通知中心入口。进行中的后台任务可以从紧凑行打开并定位。展开后可查看「应用通知」和「原生酒馆通知」，按来源浏览，或清除临时通知。未读角标只计算临时通知。关闭通知中心、清除通知和切换页面不取消已发起的安装。通知随当前页面保留，刷新酒馆后清空。

在扩展中心当前视图已经显示同一个安装或更新时，进度和结果只在该视图出现。切离后由通知中心显示后台进度和结果。新安装写入酒馆助手全局脚本后，会再次读取酒馆服务器保存结果。无法核验时可从通知前往「已安装」检查。

原生通知接收已核验的普通角色回复和角色复制事件。聊天中已可见的同一条回复与当前页原生复制提示不会重复出现。扩展作者可选用 [API2 通知能力](docs/EXTENSION-API.md#optional-notification-center)。

## 兼容性与使用边界

本仓源码对应 **2027.1.0**。各版本的公开状态以发行页为准。安装或升级请使用 [GitHub Releases](https://github.com/SheepSheepLab/MieMie-Hub/releases) 中正式发布的完整包。扩展能在 Hub 打开，说明运行入口可用。要通过 Hub 安装和更新，还需该版本提供兼容的 **Package v1**。选择前请核对发行页的版本和预发布标记。

- **运行入口**。Hub 使用 Extension API v2，时间线随包提供。Hub 不扫描或删除第三方悬浮球。Launcher 可选，后台扩展无需提供 `open()`。独立运行情况请查阅各扩展自己的说明。
- **安装与更新**。物理安装状态、API 声明和运行状态分别显示。支持从作者仓库检查安装兼容性，普通项目可跳转至原发布页。扩展更新和 Hub 自更新走各自的流程。
- **验证范围**。运行、托管分发和生产目录要分开验证，详见 [测试记录](docs/TESTING.md)。服务不可用时，仍可打开本地扩展。

当前版本不包含 Pinned、社交功能、镜像、Discord 附件安装、Extension 代码沙盒或 Loader/A/B。

<details>
<summary>安装、更新与数据保护细节</summary>

## 安装、更新与数据

Extension 安装和更新先验证目标 API2 兼容性、Release/Asset、Manifest、产品身份、版本、大小和双 SHA-256，才写入酒馆助手全局脚本。更新同时写入目标 content 与名称末尾版本，保留实例 ID、自定义名称主体、data、文件夹与其他脚本；同源保存回读必须同时确认内容和名称。公开包 data 必须为空。脚本 API 返回不等于服务器持久保存或作者代码已成功启动；界面明确提示保存/运行待确认。更新前请求导出旧脚本，作者代码启动失败时可手工恢复，第一版没有自动回滚。

物理卸载会删除目标脚本条目及其 data，仅确认删除，不自动生成备份；不清空 localStorage、酒馆变量、Polisher 历史设置或其他脚本。请保存编辑并停止正在生成的任务后更新。Hash 校验不能保证作者代码安全，软件并未运行在完整沙盒里。

GitHub Extension 下载首先直连作者 Release。已验证来源的附件在直连等待较久、遇到网络／CORS 失败或 HTTP 403／429 时，可使用内置官方服务（或开发者显式覆盖的 Registry）受限字节转发。转发无需 Discord 登录，不携带 Token、聊天、密钥或宿主凭据。Registry 必须先验证作者仓库、Release 与 Manifest，只能转发匹配的两个附件；Hub 再独立校验 digest／SHA-256／身份。Registry 不持久托管软件文件。可用路径均失败或完整性校验未通过时不写入，不开启宿主 Proxy、不使用公共代理或 no-cors。当前下载规则见 [Package v1 网络与安全边界](docs/EXTENSION-PACKAGE.md#网络与安全边界)，历史排查见 [浏览器下载修复与复测](docs/DOWNLOAD-TRANSPORT.md)。Hub 自更新使用官方仓库限定的安全转发入口，需要 Registry 0.3.1 或以上，详见 [自更新说明](docs/SELF-UPDATE.md)。

Hub 自更新使用设置页独立流程，仅更新自己；安装实例定位、content 与名称末尾版本号同步写入、新 iframe 交接与保存读回确认见 [自更新说明](docs/SELF-UPDATE.md)。首次安装或从不支持自更新的版本引导时，手动导入正式包。

## 当前安装体验与验证

安装下载显示进度、速度与取消入口，点击取消可中止尚未写入的安装。离开页面后仍可从通知中心查看进度。写入后自动复核保存状态。扩展列表显示关键信息，完整简介和管理操作在条目详情中查看。Runtime Compatibility 与 Managed Package Compatibility 分别验证。

下载、校验和持久化确认期间，等待时间本身不会导致本地操作失败。直连较慢时可并行尝试中继，原请求仍可完成。服务端规则、主动取消和完整性校验仍然有效。详见 [Package v1](docs/EXTENSION-PACKAGE.md#202710-本地候选的校验范围)。阶段性调查保留在 [慢速下载验收记录](docs/PROGRESS-TIMEOUT-VALIDATION.md)，历史版本说明见 [Releases](https://github.com/SheepSheepLab/MieMie-Hub/releases)。

</details>

<details>
<summary>API2 迁移与 Registry 0.7.0 阶段记录</summary>

以下保留当时的验证范围。生产环境后续版本请查阅对应的发行及部署记录。

当前客户端支持 API2 + Package v1，目标 API 在写入前检查；物理安装、API 声明与 Runtime 运行分别显示。三款官方 Extension 的 API2 开发候选与隔离 Runtime／Native／Package 已有验收；正式新版资产及生产 Managed Package 分别验收。官方 [Registry 0.7.0](https://github.com/SheepSheepLab/MieMie-Registry/releases/tag/v0.7.0) 已部署，支持 API1／API2 Manifest 校验。生产目录、既有正式附件 Relay、精确 Origin 和 Registry 治理页的 Discord 登录已实测；三款新版官方扩展的正式在线安装与更新仍分别验收。

只启用 Hub 即可使用时间线。Polisher、Preset Manager、Story Director 的新版候选只接入 API2，并保留自身 Standalone；版本与实测范围见下方测试文档。Hub 不扫描或删除第三方悬浮球。Launcher 是可选能力，后台 Extension 不需要 open()。

</details>

## 开发者资料

当前契约为 Extension API v2：统一 Native Window、严格 Surface Lease。Core 负责 Runtime、Package 安全及 Self Update；扩展中心和设置为 System Modules。Bundled Timeline 使用 API2，随 Hub 打包并通过 Launcher 打开。

双入口遵循 Dual Entrance、Single Business Instance、Independent Presentation Ownership。
蜂窝入口使用 Hub Surface；主动接入 [Native Window Ownership](docs/EXTENSION-API.md#unified-native-window)
的原生入口由扩展控制窗口操作；拖动、缩放和其他原生功能由扩展自己的实现负责。所有运行期能力按需采用，未注册 Back Handler 的扩展保留既有 Escape 行为。

测试方法与验收边界见 [TESTING](docs/TESTING.md)。通用 Fixture 不替代正式官方扩展验收；Registry API2 与 Origin 独立验证。升级注意事项见 [0.9.0 发行说明草稿](docs/RELEASE-0.9.0-DRAFT.md)。

- [Core 架构、随包时间线与架构测试构建](docs/CORE-ARCHITECTURE.md)

- **[Extension 开发统一入口：社区作者与 coding agent 从这里开始](docs/EXTENSION-DEVELOPER-GUIDE.md)**
- [社区投稿、目录与信任边界](docs/ECOSYSTEM.md)
- [Extension Package / Manifest v1](docs/EXTENSION-PACKAGE.md)
- [Extension API v2（开发契约）](docs/EXTENSION-API.md)
- [Launcher 双模式协议 v1](docs/LAUNCHER-PROTOCOL.md)
- [Launcher Icon Guideline v1](docs/ICON-GUIDELINE.md)
- [版本规则](docs/VERSIONING.md)
- [测试及黄金路径](docs/TESTING.md)

Hub 的基础测试独立运行。正式官方扩展的组合验收须使用经过独立适配、锁定身份与哈希的 API2 产品。

欢迎通过 [Issues](https://github.com/SheepSheepLab/MieMie-Hub/issues) 提交复现步骤。扩展接入问题请注明 Hub 和扩展版本、入口，以及出错时正在执行的操作。请隐去登录信息和私人聊天。

<details>
<summary>构建命令、输出文件与本地 UI 检查</summary>

## 开发与构建

Node.js 22+ 和 npm，在本项目目录执行：

```sh
npm ci
npm run build
npm test
```

默认 `MIEMIE_BUILD_MODE=development`，可不配置在线服务，或使用本机测试服务。正式构建必须执行：

```sh
MIEMIE_BUILD_MODE=production MIEMIE_DEFAULT_REGISTRY_URL="$OFFICIAL_REGISTRY_HTTPS_URL" npm run build
```

`OFFICIAL_REGISTRY_HTTPS_URL` 由维护者设为实际已部署的公开 HTTPS 根地址；缺失、示例域名或本机地址会阻止生产构建。开发构建可设置 `MIEMIE_DEFAULT_REGISTRY_URL=http://127.0.0.1:8787`。此配置只进入公开服务地址，不含任何 Secret。更多见 [生产构建配置](docs/PRODUCTION.md)。

输出：

```text
build/MieMie-Hub-2027.1.0.json
build/咩咩Hub-2027.1.0.json
build/MieMie-Hub-update.json
build/miemie-hub.js
```

中英文 JSON 字节一致，Release 使用 ASCII 文件名。版本来自 package.json，官方版本强制纯 x.x.x。node_modules、build、test-results 均不提交。

本地 UI 检查可先运行 `npm run build`，再执行 `node tools/ui-review.mjs`，打开 `http://127.0.0.1:5173` 查看实际构建（宿主与目录使用本地假数据）。测试方式见 [TESTING.md](docs/TESTING.md)；早期界面审查保留在 [Final UI 历史记录](docs/FINAL-UI.md)。

通知中心的本地验收先运行 `npm run build`，再运行 `node tools/notification-ui-review.mjs` 并打开 http://127.0.0.1:48963/。验收页用实际构建与隔离样例演示不同来源的任务行、临时预告、原生事件和展开区作者表格。

</details>

## 授权与来源

点击面板标题或左上角图标，打开「关于与许可」。版本、[贡献者与致谢](AUTHORS.md)、开源许可证、品牌与素材、第三方声明均可离线查看。时间线切换器有独立的「关于与许可」页，版本跟随 Hub。

Copyright © 2026 SheepSheep（限其依法享有相应权利的原创贡献）。社区贡献者（Community Contributors）保留各自的贡献者身份；除另有说明，贡献内容的版权归相应贡献者所有。

本项目的软件代码采用 **GNU General Public License v3.0 or later**（SPDX：`GPL-3.0-or-later`）。你可以按照 GNU 通用公共许可证第 3 版，或自行选择自由软件基金会发布的任何后续版本，使用、研究、修改、再分发及商业使用软件。在适用法律允许的范围内，除另有明确约定外，本软件不提供任何担保。具体权利与义务见 [LICENSE](LICENSE)。

分发受 GPL 覆盖的软件时，须随附许可副本，并保留适用的版权、许可及无担保声明。分发修改版本时，须显著标明修改事实及相关日期，并按照 GPL 的要求提供对应源码及必要的构建材料。详见[署名与分发](ATTRIBUTION.md)。

该授权包括本项目的 JavaScript、CSS、HTML、软件配置、构建脚本、测试及历史代码测试基线。`LICENSE` 是[GNU 官方 GPLv3 完整文本](https://www.gnu.org/licenses/gpl-3.0.txt)的原样副本；“or later”的选择由本声明及包元数据明确，不修改许可证正文。

“咩咩”与“MieMie”分别为地位同级的中文、英文官方品牌；中文语境优先写“咩咩 / MieMie”，英文、GitHub 与技术语境优先写“MieMie / 咩咩”，书写顺序不表示主次。官方品牌身份、Logo、角色形象及指定角色 Icon 不因软件代码采用 GPL 而自动获得同等授权。当前 Reserved Assets 包括 `assets/hub.png`、`extensions/timeline/icon.png` 和 `assets/notification-mascot.png`，目录中的软件代码仍适用 GPL。第三方修改版及商业 Fork 请查看 [BRAND.md](BRAND.md) 与 [ASSETS-LICENSE.md](ASSETS-LICENSE.md)：可使用自己的品牌和视觉资产按 GPL 收费分发代码；新素材政策允许免费原样转载含保留素材的官方包，默认不授权收费转售该含图包，历史版本按其发布时适用的许可处理。

- [品牌身份与正常引用规则](BRAND.md)
- [指定 PNG 的来源与素材使用范围](ASSETS-LICENSE.md)
- [第三方依赖及其原有许可证](THIRD_PARTY_NOTICES.md)

按既有来源记录，原咩咩工具箱及本项目初始创建阶段的需求、功能设计与架构决策由 SheepSheep 提出，初始代码主要由 Codex 按这些需求生成、修改和迭代。此记录说明初始创建来源，不将后续社区贡献归为 SheepSheep 的独占作品。早期审计未识别出复制或改写自第三方项目的产品代码。现行登录二维码使用 Kazuhiko Arase 的 qrcode-generator，随包保留 [MIT 许可](src/vendor/qrcode-generator-LICENSE)。第三方开发依赖保持其原有授权，不被重新声明为 SheepSheep 的代码。

对外分发时应随附 `LICENSE`、上述品牌／素材说明及适用的第三方声明，并按 GPL 提供对应版本源码和构建材料。本版脚本内附 GPL 全文和二维码组件的许可。单独分发酒馆助手 JSON 时，仍须按相应许可提供对应源码。
