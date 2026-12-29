# OpenClaw Evolution（OCE）桌面客户端

[![CI](https://github.com/altairwei0-code/OpenClawEvolution/actions/workflows/ci.yml/badge.svg)](https://github.com/altairwei0-code/OpenClawEvolution/actions/workflows/ci.yml)

简体中文 | [English](README.en.md)

OpenClaw 的 Windows 桌面客户端：Rust + WebView2 宿主承载一份本地 Control UI 快照，并在其上注入 OCE overlay（像素桌宠、用量卡、主题、托盘、应用内更新等）。

## 架构

```mermaid
flowchart TB
    GW["OpenClaw Gateway<br/>sessions · chat · usage"]
    HOST["webview-host.exe（Rust / WebView2）<br/>无边框窗口 · 托盘 · 本地资源拦截 · bridge · 更新"]
    UI["Control UI 页面（网关同源）<br/>webui/dist 快照 + overlay evolution.js"]
    CFG["本地状态<br/>config.json · update.json · prefs.json<br/>usage-cache.json · packs/&lt;ver&gt;"]

    HOST -- "注入 overlay；静态资源命中本地快照/数据包" --> UI
    UI -- "WebSocket（复用 Control UI 已认证连接）" --> GW
    HOST -- "window.chrome.webview postMessage" --> UI
    HOST --> CFG
```

**要点**

- 页面保持网关同源，直接复用 Control UI 的登录态与 WebSocket；本地快照只做静态资源兜底，保证与网关版本解耦。
- overlay 由宿主在 document-start 注入，先于页面脚本运行；它只读 DOM / 挂自绘节点 / 通过 postMessage 与宿主通信，不改动 `webui/dist` 本体。
- 数据包（`%LOCALAPPDATA%\OpenClawEvolution\WebView2\packs\<版本>`）优先于内置快照，可热切换并 `Reload`。
- 本机状态：`%APPDATA%\OpenClawEvolution\config.json`（网关地址）、`update.json`（更新令牌）、WebView2 profile 内的 `prefs.json` / `usage-cache.json` / `theme.json` / `last-agent.json`。

## 功能

**窗口与系统**

- 无边框窗口；自绘 Windows 三键 / macOS 红黄绿灯；顶边 6px 热区唤出斜角模糊；原生拖拽与四边/角缩放。
- 记住上次关闭时的窗口大小 / 位置 / 最大化状态（存 `prefs.json`，启动时恢复并按当前显示器工作区夹紧）；离屏回归不读写这份几何。
- Per-monitor V2 DPI 自适应：初始窗口按显示器工作区夹紧居中；桌宠按输入框逻辑宽度等比缩放并实时跟随。
- 系统托盘：图标跟随当前智能体头像（与窗口/任务栏同一 ICO）；左键恢复窗口，右键显示/退出。
- 关窗行为：设置页可选「关闭软件 / 保留后台（系统托盘）」；`OC_EVOLUTION_CLOSE_MODE` 可改默认。
- 桌面通知（ToastGeneric，点击激活窗口）；启动页（上次智能体头像 + 进度条，可预览）；桌面音频响应条；图标跟随智能体（有头像时用头像；无头像的 emoji 智能体渲染为 emoji + 纯色圆角背景）。

**网关与配置**

- 网关自适应：`--url` > `OC_EVOLUTION_URL` > config.json > 自动读取本机 `~/.openclaw/openclaw.json` 的 `gateway.port` > 默认 18789。
- 连不上 / `--setup` / `OC_EVOLUTION_SETUP=1` → 内置双语「连接 OpenClaw 网关」页（检测 / 保存并连接）。
- 所有路径、端口、标题、图标、通知身份、快捷键名均可由环境变量覆盖（见下表）。

**OCE 设置页（中英双语，独立侧栏入口）**

- 窗口行为 / 启动页 / 桌面通知 / 用量与额度（OpenCode Go、订阅账号、导入 JSON）/ 界面语言 / 主页问候（称呼、生日、节日）。
- 像素小伙伴：渔夫 / 鱼缸 / 烹饪桌 / 椰树小岛 / 缸底小生物 / 始终显示桌宠 六开关 + 恢复默认。
- 光效与动效：主题光效（输入框聚焦光晕、按钮 / 选中项 / 开关 accent 发光）、环境光晕（主背景的熔岩灯式主题色模糊光球）、动态背景（光球缓慢漂移 / 聚散）、微交互动画（按钮悬停上浮 / 按下回缩、开关回弹、侧栏滑动）四开关 + 恢复默认；遵循系统「减少动态效果」。
- 内置主题：codex（墨白极简）/ claude（暖纸陶土）/ antigravity（天穹蓝）/ 跟随 OpenClaw，热切换，无需网关主题文件。
- 应用更新：检查更新、更新数据包、更新客户端并重启、访问令牌。

**新建会话页（/new）**

- 大字问候（节日 / 生日优先）；用量卡 Trace（年/30/7 天热力图、书目换算）× Balance（额度、OpenCode Go 周额度、导入额度）。
- 像素场景：渔夫 12 帧、鱼缸 64×16 含 15 种鱼（各 3 帧摆尾）与蟹/龙虾/虾、烹饪桌 9×4 火苗、椰树小岛 36×34；钓鱼 → 下锅 → 翻炒出锅；状态持久化。
- 用量卡本地缓存秒开：Trace 与 Balance 分段渲染、各自缓存并在后台刷新（1y 用量走 overview 快路径）；7 天 / 近 30 天 / 全部三个图表始终以「今天」为终点并随日期自动滚动，跨零点自动刷新；无缓存时显示骨架占位而不是 0 柱；会话页可「始终显示桌宠」，装饰压在浮动菜单 / `/goal` 面板之下。

**性能**

- 托盘隐藏时挂起 WebView2：内存档位降到 Low 并 `TrySuspend`，从托盘恢复时 `Resume`（实测隐藏时 WebView 工作集 675 → 428 MB）。
- 像素动画改为低帧率 JS 精灵刷新（鱼群约 20fps 位移，渔夫/摆尾/火苗共用一个 110ms 精灵定时器），不再使用无限 CSS 动画；页面隐藏时全部暂停。
- WebView2 启动参数关闭后台联网 / 组件更新 / 同步 / 首次运行，关闭自动填充；本地 `webui/dist` 资产走内存热缓存（≤512KB、最多 512 条），`assets/`、`fonts/` 带 immutable 缓存头。
- 自检：离屏 `?ocPerfProbe=1` 输出运行中的动画列表与 rAF 频率；summary 的 `navTiming` 输出导航/DOM 时间，`?ocUsageSlow=<ms>` 可延迟用量结果以检查骨架。

**内建自检（离屏测试用）**

`--offscreen --summary <json> [--capture <png>]`；overlay 提供 `?ocPixelCheck=1`、`?ocFxCheck=1`、`?ocPixelMenuCheck=1`、`?ocPixelTrackCheck=1`、`?ocThemeCheck=1`、`?ocUpdateCheck=1` 等钩子，`scripts/smoke-w7.sh` 串起 8 项回归。

## 仓库结构

```
control/
  Cargo.toml                  Rust workspace（仅 webview-host）
  crates/webview-host/        宿主 exe 源码（src/{main,support,notify,audio,tray}.rs、build.rs、assets）
webui/overlay/evolution.js    注入到 Control UI 的 OCE overlay
scripts/package-w7.sh         打包：客户端 zip + 数据包 zip + 更新清单 oce-release.json
scripts/smoke-w7.sh           离屏回归（8 项）
scripts/check-anchors.mjs     锚点表静态校验（锚点名/必需项/表外直接选择器）
.github/workflows/ci.yml      CI：语法检查 + 单元测试 + 拉 npm Control UI 快照打包并验签
.githooks/pre-commit          本地钩子：阻止 memory/、.openclaw/、压缩包等私有/本地产物入公开仓
```

overlay 只通过 `evolution.js` 里的 `OC_ANCHORS` 表读取上游 Control UI 的 DOM；新增上游选择器必须加入该表（`node scripts/check-anchors.mjs` 会拦下直接写的选择器）。

`webui/dist`（stock Control UI 快照）不入库，需要本地放置，见下。

克隆后启用仓库钩子：`git config core.hooksPath .githooks`（`memory/`、`.openclaw/`、`webui/dist/`、`release/`、`*.zip` 等会被拦下）。

## 构建

环境：Rust 工具链 + Windows 目标；Linux/WSL 下用 `cargo-xwin`（MSVC 目标），Windows 下直接 `cargo build`。

1. 准备 Control UI 快照：把 OpenClaw 安装目录的 `dist/control-ui` 复制为 `webui/dist`（或用 `OC_EVOLUTION_WEBUI_ROOT` 指向它）。
2. 构建宿主：

```bash
cd control
CARGO_TARGET_DIR=$PWD/target cargo xwin build --offline --target x86_64-pc-windows-msvc --release -p webview-host
# 产物：control/target/x86_64-pc-windows-msvc/release/openclaw-webview-host.exe
```

3. 打包便携客户端：

```bash
OCE_PACKAGE_OUT=/tmp/oce-release bash scripts/package-w7.sh
# 产出：OpenClawEvolution-win64.zip、OpenClawEvolution-data.zip、oce-release.json
```

4. 回归（Windows 离屏）：`bash scripts/smoke-w7.sh`

CI（`.github/workflows/ci.yml`）在每次 push/PR 时运行：`node --check`、`check-anchors.mjs`、`cargo test`，并从 npm 拉 `openclaw@2026.12.21` 的 `dist/control-ui` 快照完成编译、自检、打包与 manifest 验签；smoke 需要本机网关，仍在本机跑。

## 配置

解压后双击 `openclaw-webview-host.exe`（应用图标为 OpenClaw 标志）。首次会进「连接 OpenClaw 网关」页填写网关地址。

常用环境变量（全部可选）：

| 变量 | 说明 |
|---|---|
| `OC_EVOLUTION_URL` | 直接指定网关控制台地址（优先于 config.json） |
| `OC_EVOLUTION_CONFIG` | config.json 路径（默认 `%APPDATA%\OpenClawEvolution\config.json`） |
| `OC_EVOLUTION_SETUP=1` | 启动直接打开「连接网关」页 |
| `OC_EVOLUTION_OPENCLAW_CONFIG` | 自动发现端口用的 openclaw.json |
| `OC_EVOLUTION_CLOSE_MODE=tray\|exit` | 关窗默认行为（设置页可覆盖） |
| `OC_EVOLUTION_UPDATE_FEED` | 更新清单 URL（默认本仓 GitHub Release latest） |
| `OC_EVOLUTION_UPDATE_TOKEN` | GitHub 令牌（设置页也可填） |
| `OC_EVOLUTION_WEBUI_ROOT` | 本地 `webui/dist` 根目录 |
| `OC_EVOLUTION_TITLE` / `OC_EVOLUTION_AUMID` / `OC_EVOLUTION_SHORTCUT_NAME` / `OC_EVOLUTION_ICON` / `OC_EVOLUTION_ICON_NAME` | 窗口标题、通知身份、快捷方式名、图标（默认 `openclaw.ico`，OpenClaw 标志） |
| `OC_EVOLUTION_ICON_FOLLOW=0` | 任务栏/托盘/快捷方式图标跟随当前智能体头像（默认开：启动即读上次缓存的本机智能体头像；OpenClaw 标志只在首次启动、尚无头像缓存时作默认） |
| `OC_EVOLUTION_FISHER` / `OC_EVOLUTION_TANK` / `OC_EVOLUTION_COOK` / `OC_EVOLUTION_PALM` / `OC_EVOLUTION_TANK_CRITTERS` / `OC_EVOLUTION_PIXEL_ALWAYS` | 像素场景开关（设置页也可改，存 localStorage） |
| `OC_EVOLUTION_PIXEL_DEFAULTS=1` | 忽略本机保存的像素偏好，只用环境/宿主默认（离屏回归用） |
| `OC_EVOLUTION_FX_DEFAULTS=1` | 忽略本机保存的光效/动效偏好，只用默认（离屏回归用） |

## 应用内更新

设置 → OpenClawEvolution → 应用更新：检查 GitHub Release（读取 `oce-release.json` 清单）→「更新数据包」（下载 `OpenClawEvolution-data.zip`，校验 sha256，解压到 `packs\<版本>` 并热切换）或「更新客户端并重启」（下载客户端 zip，校验，替换 exe 后重启）。

清单带 Ed25519 签名：宿主内置公钥验签，未签名、验签失败或 sha256 缺失/不匹配一律拒绝。发布打包需要签名私钥（默认 `~/.openclaw/secrets/oce-release-ed25519.pem`，可用 `OCE_SIGNING_KEY` 指定，不入库）；`scripts/package-w7.sh` 会自动生成 `sig` 字段。GitHub 访问令牌（可选）用 Windows DPAPI 加密后存 `update.json`。

## 许可

[MITNC-1.0](LICENSE)（MIT + NO CLAUDE，禁止 Anthropic/Claude 使用）。
