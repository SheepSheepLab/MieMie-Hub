# MieMie GitHub Extension Package v1

这是一份机器安装兼容规范，不是安全审核或作者认证。社区作者保留软件、仓库和 Release 的所有权与维护权；Registry 只保存目录元数据及投稿身份，不镜像软件文件。未适配本规范的公开 GitHub 项目仍可收录，按钮显示“查看 GitHub”；Discord 项目只跳转作者原帖，不保存附件地址，不自动安装。

Hub 0.9.0 使用 Runtime API v2 + Package v1；Back Navigation 与 Unified Native Window 是可选 Runtime 能力，不增加 Package 必填字段。开启或关闭独立悬浮球不改变符合本规范的安装、更新和物理卸载资格。适配路径与两个独立 Gate 见 [Developer Guide](EXTENSION-DEVELOPER-GUIDE.md)；Runtime 生命周期见 [Extension API v2](EXTENSION-API.md)。满足包格式不等于已验证 Runtime 运行兼容性。

### 2027.1.0 本地候选的校验范围

在本地候选中，以下说明优先于下文旧基线中的字段长度、文件大小及固定等待时间。Package v1 格式不变。生产 Registry 的能力须独立核实。

- `id` 须以小写字母或数字开头，其余字符可用小写字母、数字、点、下划线和连字符。继续保留 Hub 专用身份。名称、作者和已声明的入口标题仍须为有效非空文本，文字图标须为字符串。不再按字符数拒绝合法包。扩展中心投稿名称另有单独规则。
- [包管理器](../src/extension-packages.js)与本地 Registry 按可信 Release 声明的实际长度和哈希核验完整文件。身份行完整解析。旧基线的 64 KiB 元数据、16 MiB 安装包边界不适用于这组实现。少字节、多字节、摘要不一致或目标身份不符都不能写入。
- 合法下载、校验及持久化确认不按固定时长判定失败。可用中继时，[直连等待](../src/hub-update-check.js)达到探测间隔可并行发起受限中继请求。中继暂时不可用时，仍可由有效直连完成。保留用户取消、真实服务错误和来源校验。
- 内存写入、宿主持久保存及运行注册分别确认。保存事件可唤醒核验，未确认时不重复安装。在线安装、更新和运行兼容依旧分别验收。

## 最小发布要求

作者无需采用 MieMie 的源码目录结构。公开 GitHub Repository 的每个可安装 Release 提供：

1. Tag `vMAJOR.MINOR.PATCH`，例如 `v1.2.3`；允许将 Release 标记为 Pre-release，但版本本身没有后缀。
2. 一个 ASCII 文件名的酒馆助手单脚本 JSON。Hub 2027.1.0 候选版直连按 Release 声明长度读取该文件。需要兼容 Registry Relay 时，JSON 应在 16 MiB 服务上限以内。
3. `MieMie-Extension-update.json`，最大 64 KiB。
4. GitHub Release Asset API 为以上两个文件提供 `sha256:<hex>` digest。缺失 digest 时拒绝安装。

下载来自作者自己仓库的官方 GitHub API/Release，不接受机器元数据中另行指定的任意下载 URL。最高有效三段式 SemVer Release 作为当前候选；忽略 draft 和无效 tag，包含 Pre-release。第一版最多扫描 1,000 个 Release，超出时失败而不猜测。最新版缺少机器元数据时按外部项目处理；最高版本 API 不兼容时明确拒绝，不默默选择旧版。

## Manifest

以下 `Development Fixture` 是示例，不代表真实社区作者或项目：

```json
{
  "schemaVersion": 1,
  "apiVersion": 2,
  "id": "example.background-helper",
  "name": "Development Fixture",
  "version": "1.2.3",
  "author": "Example Author",
  "description": "Example only; not a real community submission.",
  "entry": "extension.js",
  "repository": "https://github.com/ExampleAuthor/ExampleRepository",
  "homepage": "https://github.com/ExampleAuthor/ExampleRepository",
  "license": "MIT",
  "icon": "assets/icon.png",
  "hubApi": {"min": 2, "max": 2}
}
```

必填：schemaVersion、apiVersion、稳定 id、name、version、author、description、entry、repository、license。`entry` 说明作者入口，第一版实际执行的是发布 JSON 中已经构建的完整 `content`，不会从元数据动态 import。`hubApi` 可选，若提供则 min/max 必须为正的安全整数，min≤max，且包含所声明的 apiVersion。仓库和作者不必使用 MieMie 品牌视觉或 GPL；作者声明自身许可证。

> 下段字符数及本页最小发布要求中的字节数仅适用于旧基线。当前候选见[本地候选的校验范围](#202710-本地候选的校验范围)。

`id` 使用小写字母/数字开头、其余小写字母/数字/点/下划线/短横线，共 2～80 字符；名称最多 80 字符。`contributes.launcher` 若提供则标题为 1～60 字符，`launcher.icon` 仍是最多 16 字符的短文本/emoji，图片使用顶层 `icon`，与 Runtime 的标题和图标校验一致。

`icon`、`homepage` 和 `contributes.launcher` 均可选。没有 Launcher 的后台 Extension 仍可安装、启停和卸载。不要求 `open()`；Runtime 单独处理无效 Launcher。`icon` 可使用 HTTPS URL 或指向固定 Release tag 对应源码的相对路径，不使用 `javascript:`、`data:`、上级目录或协议相对 URL。Hub 按 Manifest → Catalog → 默认图标选择资源，并使用统一圆形容器；不猜测仓库图片。

## Runtime 兼容与机器格式

Manifest Schema、Managed Package、Machine Metadata、Build Identity 的 Schema 均保持 **1**。`apiVersion` 独立声明 Runtime 契约。Package 结构校验可识别合法 API 1、2 及未知正整数声明；只有 API 2 可成为当前 Hub 的安装／更新目标。缺失、错误类型、非法范围属于 `manifest` 错误；结构合法但 Runtime 不支持属于 `api-incompatible`，不能混称包格式损坏。

Hub 在预览和写入前重新校验目标 API，并继续执行全部附件及身份验证。`packageValid` 表示机器元数据与 Release 附件锁一致，尚不表示脚本附件已下载或 Runtime 成功；`installable` 还要求目标 API 受支持，实际写入仍须完成全部字节验证。Catalog 的安装状态仅是服务端快照，客户端必须独立验证，不接受 Catalog 的兼容声明代替本机判断。

## 已有安装的 API 状态

构建身份行没有 apiVersion。已识别物理安装默认为 **API 未确认**；不从产品名、仓库名、业务字符串或最新 Release 猜测已安装版本的 API。

用户选择“核验 API”时，读取原仓库 `v<已安装版本>` 对应的 Release，验证元数据、两个 Asset digest、完整附件、contentSha256、Product ID、固定 Script ID、Repository 及 Release 复读，并要求发行包 content 与当前安装内容逐字相同。仅此证据可标为“API 2 声明已核验”或“版本不兼容”。证据仅在当前管理器内存保留并绑定完整 content；更改内容或重载后需要重新核验。无法取得可靠证据时保持未确认，不删除脚本或数据。

合法 API1 包仍可识别物理身份、显式停用、确认卸载，以及在原身份、稳定 Script ID、数据保护、目标 Release 和 API2 校验全部满足时升级。不运行 API1 Runtime。开启物理脚本前也需核验对应版本，未确认或不兼容时拒绝；不会为历史脚本恢复 Legacy Shortcut 或旧窗口系统。

## 构建身份行

单脚本 JSON 的 `content` 第一行必须是：

```text
// MieMie-Extension-Build: {"schemaVersion":1,"productId":"example.background-helper","version":"1.2.3","scriptId":"author-fixed-export-uuid","repository":"https://github.com/ExampleAuthor/ExampleRepository"}
```

后续内容是完整可运行脚本。JSON 的固定 `id` 等于 `scriptId`，用于校验包身份。Hub 安装时生成新的安装实例 ID；升级时保留当前实例 ID，不能根据脚本显示名判断身份。产品 ID 不得为 `miemie.hub`，也不得使用 Hub 固定包 ID。身份行必须与 Manifest、更新元数据及 Release 一致。

## 机器更新元数据

```json
{
  "schemaVersion": 1,
  "format": "tavern-helper-script",
  "productId": "example.background-helper",
  "version": "1.2.3",
  "tag": "v1.2.3",
  "scriptId": "author-fixed-export-uuid",
  "manifest": {},
  "asset": {
    "name": "Example-Extension-1.2.3.json",
    "size": 12345,
    "sha256": "<64 lowercase hexadecimal characters>"
  },
  "contentSha256": "<64 lowercase hexadecimal characters>"
}
```

`manifest` 填写上方完整 Manifest，不能实际使用空对象。`asset.sha256` 对最终上传 JSON 原始字节计算，`contentSha256` 对 JSON 解析后 `content` 字符串的 UTF-8 字节计算。以上占位值不是有效发行包。不得把下载 URL 放进元数据；来源只能来自指定作者仓库的 Release API。元数据只列声明字段，未知顶层字段会拒绝。

包采用酒馆助手标准 `type: "script"` 对象，包含 `enabled/name/id/content/info/button/data/export_with`。公开包的 `data` 必须为空对象，不接受携带用户设置的发行包。`button` 和 `export_with` 也按酒馆助手 4.9.3 已审计结构校验。

## 安装与更新

Hub 验证仓库为公开、Release ID、tag、Asset ID、上传状态、文件名、大小、API digest、机器元数据、JSON、身份、Manifest 和两层 SHA-256。下载前锁定候选，写入前再次查询 Release，发生任何变化则拒绝。

更新在所有下载及校验通过后、写入前请求导出包含旧 `content` 和当前脚本 `data` 的恢复 JSON；不以触发下载冒充已永久保存。请保留该文件。作者新版代码若在启动时出错，第一版没有自动回滚，需手工恢复；网络/Hash/身份校验失败不会覆盖旧代码。

所有下载及校验完成后，调用正式全局 `updateScriptTreesWith()`；同步 updater 只新增一个脚本或替换目标脚本 `content` 并同步名称末尾版本号。更新不替换目标 `id/enabled/info/button/export_with/data`，也不改变文件夹、排序、其他脚本或其他 Extension 的数据。当前内容被用户编辑或存在重复产品 ID 时拒绝。当前宿主只支持一层脚本文件夹，未知树字段/嵌套文件夹被安全拒绝，避免 schema 丢弃用户数据。

第一版仅管理全局脚本。物理停用/启用通过正式 API 修改目标 `enabled`；禁用文件夹须先由用户启用。物理卸载会移除目标脚本条目和其 `data`，确认删除后直接卸载，不生成备份。确认期间脚本字段变化会中止删除。脚本之外的 localStorage、世界书和其他 Extension 数据不会清理。仅存在于 Runtime 的临时扩展仍只能“注销”，不能冒充物理卸载。

同步 API 返回仅确认当前内存树写入，不等于服务器已经持久保存；安装与启停返回 `persistence: "unconfirmed"`；在线更新必须经过下方的保存及运行确认，请保留恢复文件并通过刷新验证宿主保存结果。宿主负责启动/停止脚本 iframe，Hub Runtime 仍负责原生命周期清理；管理器不会自行执行下载代码。更新开始前建议停止该扩展正在进行的工作。

## 旧版 Polisher

官方已公开的 Polisher 1.0.1 无标准身份行。只认可其完整 `content` SHA-256：

```text
ec6266a8cb4038dadf20c357ef1acb9b7d8239036467c8d13e6ec98ed3a000f4
```

该白名单绑定 `miemie.polisher`、固定发布 UUID `4dd658f1-9d4b-4f74-bba8-305c4ef2a9c8` 及 `SheepSheepLab/MieMie-Polisher`。安装实例可被宿主分配不同 ID，脚本可改名；修改过内容的旧副本不按名字猜测身份。旧 1.0.1 Release 不补写或重发，之后的标准包可以原地升级它。

## 网络与安全边界

Hub 浏览器客户端公开读取不要求用户提供 GitHub Token，不发送聊天、设置、API Key、宿主 Cookie 或 Authorization。Registry 服务端的 GitHub App 认证独立配置，凭据不进入 Hub。teardown 取消请求，重复写操作拒绝并行；流式读取始终限制实际字节数。

> 下表、其后关于响应超时、Relay 文件上限及保存超时的说明记录早期候选。当前本地候选以页首补充为准。

2027.1.0 候选的默认下载等待见 [Package Manager 实现](../src/extension-packages.js)。

| 阶段 | 默认时限与边界 |
| --- | --- |
| GitHub 查询／机器元数据 | 15 秒的阶段等待。机器元数据的直连尝试保留 5 秒时限 |
| 脚本附件直连等待 | 连续 5 秒没有收到有效正文时取消直连。实际收到有效字节会重新计时 |
| 脚本附件 Relay response wait | 等待中转响应最多 60 秒；进入正文读取后改用无进展计时 |
| Relay body no-progress | 连续 30 秒未收到新字节则取消；只有实际收到字节才重置 |
| 附件 digest 验证 | 独立等待 15 秒，响应用户取消 |

浏览器使用正常 CORS，从 GitHub API 读取作者 Release 附件，并仅接受官方 GitHub/CDN 重定向。具备有效附件上下文时，直连网络／CORS 失败、直连时限到期（包括正文停滞），或官方 GitHub 附件地址返回 HTTP 403／429，可以切换到已配置的受限 Registry Relay。其他 HTTP 错误、重定向、大小、digest 或其他校验错误会中止下载；取消操作也会中止下载。

Relay 只接收 `repository`、`releaseId`、`assetId`，由服务端验证公开仓库、Release、Manifest 及对应附件，不接受任意 URL，不是通用代理。Hub 仍独立核对 Release identity、Asset identity、GitHub digest、原始附件 SHA-256、`contentSha256`、`productId`、`scriptId` 和 repository identity，并在写入前重新读取 Release。Relay 不可用、超时或任一校验失败时拒绝写入，不使用公共代理、`no-cors` 或未校验安装。自动测试不能替代真实酒馆网络测试。

在 Hub 2027.1.0 候选版中，浏览器能够从作者 GitHub 直连时，安装包按受信 Release 和机器元数据一致声明的字节数读取，实际少一个或多一个字节都拒绝。Registry Relay 仍按现有服务合同只转发 16 MiB 以内的安装包。机器元数据继续适用 64 KiB 的格式限制。

Hash 只验证完整性和一致性，不证明作者身份、代码善意或安全。安装脚本拥有酒馆助手赋予的宿主能力；MVP 不提供代码沙盒。Catalog 上架、可安装状态及 Discord 投稿身份都不是官方审核安全或原作者认证。作者主动下架仅影响发现和新安装，不删除用户本地代码；已安装用户仍可从其原作者 GitHub 检查更新。

## 更新完成的确认

更新同时写入原全局脚本的 content 和名称末尾版本号，保留实例 ID、用户自定义名称主体、data、启用状态和文件夹位置。与 Hub 自更新共用同一字段写入函数；名称没有版本时追加，有旧版本时替换（无需与当前运行版本一致）。名称只用于展示，安装版本与身份仍来自严格校验的构建标记。

写入前确认内存内容及名称与 SillyTavern 服务器已保存记录一致。写入后重新读取宿主树和同源保存接口，只有实例 ID、完整内容与目标包一致，且保存后的名称与写入目标一致，且启用状态与文件夹均开启、存在 Runtime 确认接口时，Extension 已注册并启用目标 API2 版本（Bootstrap 同时核对 Product ID 与 Repository），才显示更新完成。保存延迟期间等待确认；超时、拒绝保存或内容不一致均不宣称成功。保存版本与运行版本不一致时分别显示，不自动刷新、不回滚覆盖并发编辑。没有保存核验接口时拒绝写入更新。停用脚本或停用文件夹仍保留停用状态，保存可以确认，但不会宣称新版运行；API1→API2 且脚本开启时，同样等待首次 API2 注册，不能因旧 Runtime 不存在而跳过确认。宿主设置只在本机同源接口读取，不发送给 GitHub 或 Registry。

## 生产服务 Gate

官方 [Registry 0.7.0](https://github.com/SheepSheepLab/MieMie-Registry/releases/tag/v0.7.0) 已部署，支持 API1／API2 Manifest 校验。生产目录、既有正式附件 Relay、精确 Origin 和 Registry 治理页的 Discord 登录已实测；三款新版官方扩展的正式在线安装与更新仍分别验收。 API2 Compatibility 与 Origin Compatibility 的结果分别记录；不通过改变 Origin、关闭 CORS 或跳过验证补救。正式官方 API2 产品与 Managed Package 生产验收另行进行。
