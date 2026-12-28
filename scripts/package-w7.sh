#!/usr/bin/env bash
# Build the release exe and assemble a portable client folder + zip.
# Env overrides: OCE_PACKAGE_OUT (default <repo>/release), OCE_PACKAGE_NAME,
#                OCE_SKIP_BUILD=1, OCE_EXE_BUILT, OCE_WEBUI_DIST, OCE_ICON
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${OCE_PACKAGE_OUT:-$ROOT/release}"
NAME="${OCE_PACKAGE_NAME:-OpenClawEvolution}"
EXE_SRC="${OCE_EXE_BUILT:-$ROOT/control/target/x86_64-pc-windows-msvc/release/openclaw-webview-host.exe}"
DIST_SRC="${OCE_WEBUI_DIST:-$ROOT/webui/dist}"
APP="$OUT_DIR/$NAME"

if [ "${OCE_SKIP_BUILD:-0}" != "1" ]; then
  ( cd "$ROOT/control" && CARGO_TARGET_DIR="$PWD/target" cargo xwin build --offline --target x86_64-pc-windows-msvc --release -p webview-host 2>&1 | tail -1 )
fi
[ -f "$EXE_SRC" ] || { echo "package: missing exe: $EXE_SRC" >&2; exit 1; }
[ -f "$DIST_SRC/index.html" ] || { echo "package: missing webui dist: $DIST_SRC" >&2; exit 1; }

REV="$(grep -oE 'w7b-webview-[0-9]+' "$ROOT/control/crates/webview-host/src/support.rs" | head -1)"
ICON_SRC="${OCE_ICON:-$ROOT/control/crates/webview-host/assets/openclaw.ico}"

rm -rf "$APP"
mkdir -p "$APP/webui"
cp "$EXE_SRC" "$APP/openclaw-webview-host.exe"
cp -a "$DIST_SRC" "$APP/webui/dist"
if [ -f "$ICON_SRC" ]; then cp "$ICON_SRC" "$APP/openclaw.ico"; fi
if [ -f "$ROOT/LICENSE" ]; then cp "$ROOT/LICENSE" "$APP/LICENSE"; fi

cat > "$APP/README.txt" <<README_EOF
OpenClaw Evolution 客户端 (portable)
=====================================
构建版本: __REV__  ·  Windows x64  ·  Rust WebView2 宿主

启动
----
双击 openclaw-webview-host.exe 即可（便携客户端，无需命令行脚本）。
启动后图标自动跟随本机智能体头像（首次启动尚无头像缓存时用 OpenClaw 标志）；如要固定标志，设置环境变量 OC_EVOLUTION_ICON_FOLLOW=0。

首次运行提示（SmartScreen）
---------------------------
从网络下载的未签名 exe 可能弹出「Windows 已保护你的电脑 / Microsoft Defender SmartScreen 阻止了无法识别的应用启动」。
这不是报毒，而是系统对「未知发布者」的提醒。任选一种方式处理：
  1) 解压前：右键下载的 zip → 属性 → 勾选「解除锁定」→ 确定，再解压运行；
  2) 已解压：右键 openclaw-webview-host.exe → 属性 → 勾选「解除锁定」，
     或在 PowerShell 里执行：Get-ChildItem '解压目录' -Recurse | Unblock-File
  3) 弹窗时：点「更多信息」→「仍要运行」。
彻底不再弹出需要给 exe 做 Authenticode 代码签名（自签证书对他人无效）。

连接你的 OpenClaw 网关
----------------------
· 客户端会自适应每台机器的网关：
  1) 读取 %USERPROFILE%\.openclaw\openclaw.json 里的 gateway.port（OpenClaw 本机安装）；
  2) 优先级：--url > 环境变量 OC_EVOLUTION_URL > config.json > 上面的自动发现 > 默认 http://127.0.0.1:18789/；
  3) 配置文件：%APPDATA%\OpenClawEvolution\config.json（仍兼容读取旧的 %APPDATA%\OpenClawWindow\config.json），
     内容 {"url":"<控制台地址>"}；可用 OC_EVOLUTION_CONFIG 指定别的文件。
· 网关连不上（或首次连远程/自定义端口）时自动进入「连接 OpenClaw 网关」页面：
  填入你的控制台地址（带令牌的完整 dashboard 链接也可以）→ 保存并连接；
  需要令牌时在 Control UI 登录页按提示粘贴 openclaw dashboard 给出的令牌即可（一次验证后记住设备授权）。
  也可用 --setup 或 OC_EVOLUTION_SETUP=1 强制打开连接页。
· exe 已内嵌 OpenClawEvolution overlay；webui/dist 是 stock Control UI 快照（本地离线资源）。

功能入口
--------
· 设置 → OpenClawEvolution：窗口控件 / 窗口行为（关闭软件或保留后台到托盘）/ 启动页 / 通知 /
  用量与额度 / 界面语言 / 主页问候 / 像素小伙伴（6 开关 + 恢复默认）/ 内置主题（codex · claude · antigravity）/
  应用更新（检查更新 / 更新数据包 / 更新客户端并重启）/ 关于
· 系统托盘：图标跟随当前智能体头像，左键恢复窗口，右键显示/退出
· /new 页：大字问候、用量轨迹 + 额度卡、输入框上沿像素场景（点渔夫抛收竿、点缸下锅、点锅烹饪）
· 会话页：打开「始终显示桌宠」后输入栏上方也显示；菜单位于装饰之上，斜杠/提及菜单打开时自动隐藏
· 首页用量卡：本地缓存秒开 + 启动预取

常用环境变量（均可不设）
------------------------
OC_EVOLUTION_CONFIG            指定 config.json（默认 %APPDATA%\OpenClawEvolution\config.json）
OC_EVOLUTION_URL               直接指定网关控制台地址（优先级高于 config.json）
OC_EVOLUTION_SETUP             1 = 启动即打开「连接 OpenClaw 网关」页面
OC_EVOLUTION_OPENCLAW_CONFIG   指定用于自动发现端口的 openclaw.json（默认 %USERPROFILE%\.openclaw\openclaw.json）
OC_EVOLUTION_WEBUI_ROOT        指定本地 Control UI 根（含 index.html）
OC_EVOLUTION_FISHER / _COLOR / _SCALE / _SHIFT / _MIN_WIDTH
OC_EVOLUTION_TANK / _RIM / _SCALE / _INTERVAL / _CRITTERS
OC_EVOLUTION_COOK / OC_EVOLUTION_PALM
OC_EVOLUTION_PIXEL_ALWAYS      1 = 会话页也显示像素场景（默认 0）
OC_EVOLUTION_TITLE / AUMID / SHORTCUT_NAME / ICON / ICON_NAME
OC_EVOLUTION_START_ROUTE       默认 /new
OC_EVOLUTION_LOCALE / USAGE_CARD / USAGE_PROVIDERS

数据与回滚
----------
· 本地偏好（语言、开关、鱼缸鱼群等）存于 WebView2 profile：
  %LOCALAPPDATA%\OpenClawEvolution\WebView2
· 删除该目录即可恢复全新状态（首次连接需重新配置）。

说明
----
· 这是本地客户端，不修改 OpenClaw 安装目录；不直写 openclaw.sqlite。
· 项目主页：https://github.com/altairwei0-code/OpenClawEvolution
· 许可：MITNC-1.0（MIT + NO CLAUDE），全文见同目录 LICENSE
README_EOF
sed -i "s/__REV__/$REV/g" "$APP/README.txt"

# zip (python zipfile; no external zip dependency)
python3 - "$OUT_DIR" "$NAME" <<'PY'
import os, sys, zipfile
out_dir, name = sys.argv[1], sys.argv[2]
src = os.path.join(out_dir, name)
zpath = os.path.join(out_dir, name + '-win64.zip')
if os.path.exists(zpath):
    os.remove(zpath)
with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for base, dirs, files in os.walk(src):
        for f in files:
            full = os.path.join(base, f)
            arc = os.path.join(name, os.path.relpath(full, src))
            z.write(full, arc)
print('zip:', zpath, os.path.getsize(zpath))

# Update feed artifacts: data pack of webui/dist (unzipped at its root).
dist = os.path.abspath(os.path.join(src, 'webui', 'dist'))
dpath = os.path.join(out_dir, name + '-data.zip')
if os.path.exists(dpath):
    os.remove(dpath)
with zipfile.ZipFile(dpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for base, dirs, files in os.walk(dist):
        for f in files:
            full = os.path.join(base, f)
            arc = os.path.relpath(full, dist)
            z.write(full, arc)
print('data zip:', dpath, os.path.getsize(dpath))
PY

# manifest for in-app updates
DATA_VER="${OCE_DATA_VERSION:-$(grep -oE 'DATA_VERSION: &str = "[^"]+"' "$ROOT/control/crates/webview-host/src/support.rs" | sed -E 's/.*"([^"]+)"/\1/')}"
TAG="${OCE_RELEASE_TAG:-$REV}"
BASE="${OCE_RELEASE_BASE_URL:-https://github.com/altairwei0-code/OpenClawEvolution/releases/download/$TAG}"
LOG="${OCE_RELEASE_NOTES:-}"
SIGN_KEY="${OCE_SIGNING_KEY:-$HOME/.openclaw/secrets/oce-release-ed25519.pem}"
[ -f "$SIGN_KEY" ] || { echo "package: missing Ed25519 signing key: $SIGN_KEY (set OCE_SIGNING_KEY)" >&2; exit 1; }
python3 - "$OUT_DIR" "$NAME" "$REV" "$DATA_VER" "$BASE" "$LOG" "$SIGN_KEY" <<'PY'
import base64, hashlib, json, os, subprocess, sys, tempfile
out_dir, name, rev, data_ver, base, notes, sign_key = sys.argv[1:8]
def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()
app_zip = os.path.join(out_dir, name + '-win64.zip')
data_zip = os.path.join(out_dir, name + '-data.zip')
manifest = {
    'app': rev,
    'data': data_ver,
    'appUrl': base + '/' + name + '-win64.zip',
    'dataUrl': base + '/' + name + '-data.zip',
    'appSha256': sha(app_zip),
    'dataSha256': sha(data_zip),
    'notes': notes,
}
# Must match release_manifest_payload() in support.rs byte for byte.
payload = '\n'.join([
    'oce-release-v1',
    'app=' + manifest['app'],
    'data=' + manifest['data'],
    'appSha256=' + manifest['appSha256'],
    'dataSha256=' + manifest['dataSha256'],
    'appUrl=' + manifest['appUrl'],
    'dataUrl=' + manifest['dataUrl'],
])
fd, tmp = tempfile.mkstemp(prefix='oce-sign-', suffix='.txt')
try:
    with os.fdopen(fd, 'wb') as f:
        f.write(payload.encode('utf-8'))
    sig = subprocess.check_output([
        'openssl', 'pkeyutl', '-sign', '-rawin', '-inkey', sign_key, '-in', tmp
    ])
finally:
    try:
        os.unlink(tmp)
    except OSError:
        pass
if len(sig) != 64:
    sys.exit('package: unexpected Ed25519 signature length %d' % len(sig))
manifest['sig'] = base64.b64encode(sig).decode('ascii')
mpath = os.path.join(out_dir, 'oce-release.json')
with open(mpath, 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
print('manifest:', mpath, manifest['app'], manifest['data'], 'signed')
PY

echo "package ok: $APP"
echo "revision: $REV"
