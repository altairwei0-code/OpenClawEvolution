use anyhow::{anyhow, Result};
use std::path::{Path, PathBuf};
use url::Url;

pub const REVISION: &str = "w7b-webview-92";
/// Data-pack baseline: the stock Control UI snapshot version this build ships with.
pub const DATA_VERSION: &str = "2026.12.21";
pub const DEFAULT_TITLE: &str = "OpenClaw Evolution";
pub const NOTIFY_AUMID: &str = "OpenClaw.Evolution.Desktop";
pub const NOTIFY_SHORTCUT_NAME: &str = "OpenClaw Evolution.lnk";
pub const ICON_FILE_NAME: &str = "openclaw.ico";

/// Portability rule: every path / brand / identity value must be overridable
/// from the environment so one binary can serve any machine or install.
fn env_nonempty(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn app_title() -> String {
    env_nonempty("OC_EVOLUTION_TITLE").unwrap_or_else(|| DEFAULT_TITLE.to_string())
}

pub fn aumid() -> String {
    env_nonempty("OC_EVOLUTION_AUMID").unwrap_or_else(|| NOTIFY_AUMID.to_string())
}

pub fn shortcut_name() -> String {
    env_nonempty("OC_EVOLUTION_SHORTCUT_NAME").unwrap_or_else(|| NOTIFY_SHORTCUT_NAME.to_string())
}

pub fn icon_file_name() -> String {
    env_nonempty("OC_EVOLUTION_ICON_NAME").unwrap_or_else(|| ICON_FILE_NAME.to_string())
}

/// Explicit icon path override (`OC_EVOLUTION_ICON` / `--icon`).
pub fn icon_override() -> Option<PathBuf> {
    env_nonempty("OC_EVOLUTION_ICON").map(PathBuf::from)
}

/// Follow the active agent's avatar for the app icon (window / taskbar / tray /
/// shortcut). On by default so a normal launch reads the last cached local
/// agent avatar; the bundled OpenClaw logo is only the first-launch fallback
/// (before any avatar has been captured). `OC_EVOLUTION_ICON_FOLLOW=0` opts out
/// and keeps the logo.
pub fn icon_follow_enabled() -> bool {
    match std::env::var("OC_EVOLUTION_ICON_FOLLOW") {
        Ok(v) => {
            let v = v.trim().to_ascii_lowercase();
            !(v == "0" || v == "off" || v == "false" || v == "no")
        }
        Err(_) => true,
    }
}

/// Explicit dashboard config override (`OC_EVOLUTION_CONFIG` / `--config`).
pub fn config_override() -> Option<PathBuf> {
    env_nonempty("OC_EVOLUTION_CONFIG").map(PathBuf::from)
}

/// True for network / WSL UNC executables (`\\wsl.localhost\...`,
/// `\\server\share\...`, `//server/share/...`). The Windows shell cannot
/// reliably read icons or shortcut targets from those paths, so shortcut
/// writers must never point a Start Menu `.lnk` at one.
pub fn is_unc_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    let s = s.replace('/', "\\");
    if s.starts_with(r"\\.\") {
        return true;
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        return rest.to_ascii_uppercase().starts_with("UNC\\");
    }
    s.starts_with(r"\\")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cli {
    pub url: Option<String>,
    pub config: Option<PathBuf>,
    pub webui_root: Option<PathBuf>,
    pub user_data_dir: Option<PathBuf>,
    pub title: String,
    pub icon: Option<PathBuf>,
    pub offscreen: bool,
    pub capture: Option<PathBuf>,
    pub summary: Option<PathBuf>,
    pub dom: Option<PathBuf>,
    pub timeout_ms: u64,
    pub settle_ms: u64,
    pub width: i32,
    pub height: i32,
    pub window_layout: String,
    pub chrome_reveal: bool,
    pub notify_test: bool,
    pub splash_test: bool,
    pub splash_live: bool,
    pub selftest: bool,
    pub verify_manifest: Option<PathBuf>,
    pub setup: bool,
    pub audio_selftest_ms: u64,
    pub help: bool,
    pub version: bool,
}

impl Default for Cli {
    fn default() -> Self {
        Self {
            url: None,
            config: None,
            webui_root: None,
            user_data_dir: None,
            title: app_title(),
            icon: None,
            offscreen: false,
            capture: None,
            summary: None,
            dom: None,
            timeout_ms: 25_000,
            settle_ms: 3_500,
            width: 1_280,
            height: 820,
            window_layout: "auto".to_string(),
            chrome_reveal: false,
            notify_test: false,
            splash_test: false,
            splash_live: false,
            selftest: false,
            verify_manifest: None,
            setup: false,
            audio_selftest_ms: 0,
            help: false,
            version: false,
        }
    }
}

pub fn usage() -> &'static str {
    "openclaw-webview-host [options]\n\
\n\
Rust + WebView2 host for the locally owned OpenClaw Control UI baseline\n\
(webui/dist) with a minimal Rust<->JS bridge on window.chrome.webview.\n\
\n\
Options:\n\
  --url <url>              Dashboard URL (overrides config.json)\n\
  --setup                  Open the gateway connection setup page (choose URL)\n\
  --config <path>          config.json path (default: %APPDATA%\\OpenClawWindow\\config.json)\n\
  --webui-root <dir>       Local Control UI dist directory (default: auto-detect webui/dist)\n\
  --user-data-dir <dir>    WebView2 user data directory (default: %LOCALAPPDATA%\\OpenClawEvolution\\WebView2)\n\
  --title <text>           Window title (default: OpenClaw Evolution)\n\
  --icon <file.ico>        Window icon (default: openclaw.ico next to exe)\n\
  --size <WxH>             Content size (default: 1280x820)\n\
  --window-layout <auto|windows|mac>  Window control layout (default: auto by platform)\n\
  --chrome-reveal          Reveal window controls immediately (capture testing)\n\
  --notify-test            Offscreen: show one Windows toast after selftest and record the result\n\
  --offscreen              Place the window offscreen with WS_EX_TOOLWINDOW\n\
  --capture <file.png>     CapturePreview PNG after page selftest (offscreen test)\n\
  --dom <file.html>        Dump document.documentElement.outerHTML after selftest\n\
  --summary <file.json>    Write sanitized JSON self-test summary\n\
  --settle-ms <ms>         JS selftest delay after boot (default: 3500)\n\
  --timeout-ms <ms>        Offscreen timeout (default: 25000)\n\
  --selftest               Run pure offline self-tests and exit\n\
  --verify-manifest <file> Verify an oce-release.json manifest signature (exit 0 ok / 1 rejected)\n\
  --audio-selftest-ms <ms> Capture the default render endpoint (WASAPI loopback) for <ms> and print a JSON meter summary\n\
  --version                Print host version/revision and exit\n\
  --help                   Show this help\n\
\n\
Never prints the dashboard URL token; --summary output contains only origin + path.\n"
}

fn parse_size(value: &str) -> Result<(i32, i32)> {
    let (w, h) = value
        .split_once(['x', 'X'])
        .ok_or_else(|| anyhow!("--size expects WxH, got {value:?}"))?;
    let w: i32 = w.parse().map_err(|_| anyhow!("invalid --size width {w:?}"))?;
    let h: i32 = h.parse().map_err(|_| anyhow!("invalid --size height {h:?}"))?;
    if !(320..=7680).contains(&w) || !(240..=4320).contains(&h) {
        return Err(anyhow!("--size out of supported range: {w}x{h}"));
    }
    Ok((w, h))
}

pub fn parse_cli<I: IntoIterator<Item = String>>(args: I) -> Result<Cli> {
    let mut cli = Cli::default();
    let mut iter = args.into_iter().peekable();
    while let Some(arg) = iter.next() {
        let (key, inline_value) = match arg.split_once('=') {
            Some((k, v)) if k.starts_with("--") => (k.to_string(), Some(v.to_string())),
            _ => (arg.clone(), None),
        };
        let mut take_value = |name: &str| -> Result<String> {
            if let Some(v) = inline_value.clone() {
                return Ok(v);
            }
            iter.next()
                .ok_or_else(|| anyhow!("{name} requires a value"))
        };
        match key.as_str() {
            "--url" => cli.url = Some(take_value("--url")?),
            "--config" => cli.config = Some(PathBuf::from(take_value("--config")?)),
            "--webui-root" => cli.webui_root = Some(PathBuf::from(take_value("--webui-root")?)),
            "--user-data-dir" => {
                cli.user_data_dir = Some(PathBuf::from(take_value("--user-data-dir")?));
            }
            "--title" => cli.title = take_value("--title")?,
            "--icon" => cli.icon = Some(PathBuf::from(take_value("--icon")?)),
            "--capture" => cli.capture = Some(PathBuf::from(take_value("--capture")?)),
            "--summary" => cli.summary = Some(PathBuf::from(take_value("--summary")?)),
            "--dom" => cli.dom = Some(PathBuf::from(take_value("--dom")?)),
            "--timeout-ms" => {
                let v = take_value("--timeout-ms")?;
                cli.timeout_ms = v.parse().map_err(|_| anyhow!("invalid --timeout-ms {v:?}"))?;
            }
            "--settle-ms" => {
                let v = take_value("--settle-ms")?;
                cli.settle_ms = v.parse().map_err(|_| anyhow!("invalid --settle-ms {v:?}"))?;
            }
            "--size" => {
                let v = take_value("--size")?;
                let (w, h) = parse_size(&v)?;
                cli.width = w;
                cli.height = h;
            }
            "--window-layout" => cli.window_layout = take_value("--window-layout")?,
            "--chrome-reveal" => cli.chrome_reveal = true,
            "--notify-test" => cli.notify_test = true,
            "--splash-test" => cli.splash_test = true,
            "--splash-live" => cli.splash_live = true,
            "--offscreen" => cli.offscreen = true,
            "--selftest" => cli.selftest = true,
            "--verify-manifest" => {
                cli.verify_manifest = Some(PathBuf::from(take_value("--verify-manifest")?));
            }
            "--setup" => cli.setup = true,
            "--audio-selftest-ms" => {
                let v = take_value("--audio-selftest-ms")?;
                cli.audio_selftest_ms = v.parse().map_err(|_| anyhow!("invalid --audio-selftest-ms {v:?}"))?;
            }
            "--help" | "-h" => cli.help = true,
            "--version" | "-V" => cli.version = true,
            other => return Err(anyhow!("unknown argument: {other}")),
        }
    }
    if cli.timeout_ms < 1_000 {
        return Err(anyhow!("--timeout-ms must be >= 1000"));
    }
    if cli.settle_ms == 0 {
        return Err(anyhow!("--settle-ms must be > 0"));
    }
    if !matches!(cli.window_layout.as_str(), "auto" | "windows" | "mac") {
        return Err(anyhow!(
            "--window-layout must be auto, windows or mac (got {:?})",
            cli.window_layout
        ));
    }
    Ok(cli)
}

/// Redact query, fragment, userinfo and any token-bearing query values.
pub fn redact_url(raw: &str) -> String {
    match Url::parse(raw) {
        Ok(url) => {
            let host = url.host_str().unwrap_or("<redacted>");
            let port = url
                .port()
                .map(|p| format!(":{p}"))
                .unwrap_or_default();
            format!("{}://{}{}{}", url.scheme(), host, port, url.path())
        }
        Err(_) => "<unparseable-url>".to_string(),
    }
}

pub fn url_origin(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

pub fn dashboard_url_from_json(raw: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    let url = value.get("url").and_then(|v| v.as_str())?;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return None;
    }
    Some(url.to_string())
}

pub fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("webmanifest") => "application/manifest+json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("txt") | Some("md") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Resolve a URL path to a local file under `root`, rejecting traversal and
/// returning `None` for unknown/dynamic paths so they fall through to Gateway.
pub fn resolve_webui_file(root: &Path, request_url: &str) -> Option<(PathBuf, &'static str)> {
    let url = Url::parse(request_url).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let mut rel = url.path().trim_start_matches('/').to_string();
    if rel.is_empty() || rel.ends_with('/') {
        rel.push_str("index.html");
    }
    if rel.contains('\0') || rel.contains('\\') || rel.contains("..") {
        return None;
    }
    let full = root.join(&rel);
    let meta = std::fs::metadata(&full).ok()?;
    if !meta.is_file() {
        return None;
    }
    let mime = mime_for(&full);
    Some((full, mime))
}

fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\n' && c != '\r' && c != '\t' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// Build the ToastGeneric XML payload for a desktop notification.
pub fn toast_xml(title: &str, body: &str, silent: bool) -> String {
    let audio = if silent {
        "<audio silent=\"true\"/>"
    } else {
        ""
    };
    format!(
        "<toast duration=\"short\"><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual>{}</toast>",
        xml_escape(title),
        xml_escape(body),
        audio
    )
}

pub fn find_webui_root(explicit: Option<&Path>) -> Option<PathBuf> {
    if let Some(root) = explicit {
        return root.join("index.html").is_file().then(|| root.to_path_buf());
    }
    if let Ok(env_root) = std::env::var("OC_EVOLUTION_WEBUI_ROOT") {
        let p = PathBuf::from(env_root);
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for anc in dir.ancestors().take(8) {
                candidates.push(anc.join("webui").join("dist"));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for anc in cwd.ancestors().take(6) {
            candidates.push(anc.join("webui").join("dist"));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.join("index.html").is_file())
}

pub fn roaming_dir() -> Option<PathBuf> {
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return Some(PathBuf::from(appdata));
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return Some(PathBuf::from(profile).join("AppData").join("Roaming"));
        }
    }
    None
}

pub fn default_config_path_new() -> Option<PathBuf> {
    roaming_dir().map(|d| d.join("OpenClawEvolution").join("config.json"))
}

/// Config resolution: new default path first, then the legacy OpenClawWindow path.
pub fn default_config_path() -> Option<PathBuf> {
    let new_path = default_config_path_new()?;
    if new_path.is_file() {
        return Some(new_path);
    }
    if let Some(roaming) = roaming_dir() {
        let legacy = roaming.join("OpenClawWindow").join("config.json");
        if legacy.is_file() {
            return Some(legacy);
        }
    }
    Some(new_path)
}

/// Where the setup wizard writes the chosen gateway URL: --config > OC_EVOLUTION_CONFIG > new default.
pub fn config_write_path(cli_config: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = cli_config {
        return Some(p.to_path_buf());
    }
    if let Some(p) = config_override() {
        return Some(p);
    }
    default_config_path_new()
}

/// Best-effort discovery of the customer's own local OpenClaw gateway.
/// Reads the standard OpenClaw config (gateway.port) so the client adapts to
/// each user's gateway instead of assuming one fixed port.
pub fn local_openclaw_gateway_url() -> Option<String> {
    let path = if let Some(p) = env_nonempty("OC_EVOLUTION_OPENCLAW_CONFIG") {
        PathBuf::from(p)
    } else {
        let home = env_nonempty("USERPROFILE").or_else(|| env_nonempty("HOME"))?;
        PathBuf::from(home).join(".openclaw").join("openclaw.json")
    };
    let raw = std::fs::read_to_string(&path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let gw = v.get("gateway")?;
    if let Some(mode) = gw.get("mode").and_then(|m| m.as_str()) {
        if !mode.is_empty() && mode != "local" {
            return None;
        }
    }
    let port = gw
        .get("port")
        .and_then(|p| p.as_u64().or_else(|| p.as_str().and_then(|t| t.trim().parse::<u64>().ok())))
        .unwrap_or(18789);
    if port == 0 || port > 65535 {
        return None;
    }
    Some(format!("http://127.0.0.1:{port}/"))
}

/// Quick TCP reachability probe for a gateway URL (host:port only, no HTTP).
pub fn probe_tcp(raw_url: &str, timeout: std::time::Duration) -> bool {
    let Ok(u) = url::Url::parse(raw_url) else { return false; };
    let Some(host) = u.host_str() else { return false; };
    let port = u.port_or_known_default().unwrap_or(if u.scheme() == "https" { 443 } else { 80 });
    let Ok(addrs) = std::net::ToSocketAddrs::to_socket_addrs(&(host, port)) else { return false; };
    addrs.into_iter().any(|a| std::net::TcpStream::connect_timeout(&a, timeout).is_ok())
}

/// First-run / unreachable-gateway setup page (served locally at /__oce__/setup).
pub const SETUP_HTML: &str = r##"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>连接 OpenClaw 网关 · OpenClaw Evolution</title>
<style>
:root{color-scheme:light dark;--bg:#f6f6f4;--card:#ffffff;--text:#14161a;--muted:#5d636e;--border:#d9dbdf;--pri:#1f6feb;--ok:#1a7f37;--warn:#b42318;--code:#f1f2f4}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--card:#181b20;--text:#e8eaee;--muted:#9aa1ad;--border:#2a2f38;--pri:#4c8dff;--ok:#3fb950;--warn:#ff7b72;--code:#232830}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--text);font:14px/1.55 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;padding:24px}
main{width:min(620px,100%);background:var(--card);border:1px solid var(--border);border-radius:18px;padding:26px 28px 22px;box-shadow:0 18px 50px -24px rgba(0,0,0,.35)}
h1{margin:0 0 2px;font-size:20px;letter-spacing:-.01em}p{margin:6px 0}.sub{color:var(--muted);margin-bottom:16px}
label{display:block;font-weight:600;margin:14px 0 6px}input{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font:13.5px/1.4 ui-monospace,Consolas,monospace;outline:none}input:focus{border-color:var(--pri);box-shadow:0 0 0 3px color-mix(in srgb,var(--pri) 22%,transparent)}
.hint{color:var(--muted);font-size:12.5px}.row{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap}
button{font:inherit;font-weight:600;border-radius:10px;padding:9px 16px;cursor:pointer;border:1px solid var(--border);background:transparent;color:var(--text)}button.primary{background:var(--pri);border-color:var(--pri);color:#fff}
.status{min-height:20px;margin-top:12px;font-size:12.5px;color:var(--muted)}.status.ok{color:var(--ok)}.status.warn{color:var(--warn)}
details{margin-top:16px;border-top:1px dashed var(--border);padding-top:10px;color:var(--muted);font-size:12.5px}summary{cursor:pointer;font-weight:600}code{background:var(--code);padding:1px 5px;border-radius:5px;font-size:12px}
</style></head><body><main>
<h1>OpenClaw Evolution</h1>
<p class="sub">连接你的 OpenClaw 网关 / Connect to your OpenClaw gateway</p>
<label for="u">网关地址 / Gateway URL</label>
<input id="u" spellcheck="false" autocomplete="off" placeholder="http://127.0.0.1:18789/">
<p class="hint">本机已安装 OpenClaw 时通常用默认地址即可；远程网关或自定义端口请填完整地址（带控制台令牌的链接也可以）。<br>For a local OpenClaw the default usually works; for a remote gateway or custom port, paste the full URL (a dashboard URL with its token works too).</p>
<div class="row"><button id="go" class="primary">保存并连接 / Save &amp; connect</button><button id="test">检测连接 / Test</button></div>
<p id="st" class="status" role="status" aria-live="polite"></p>
<details><summary>从哪获取地址和令牌？ / Where do I get the URL and token?</summary>
<p>在运行 OpenClaw 的机器上执行 <code>openclaw dashboard --json</code>（或 <code>openclaw dashboard</code>）可得到控制台地址；默认地址通常是 <code>http://127.0.0.1:18789/</code>。</p>
<p>首次打开控制台时，如果网关要求令牌，把 <code>openclaw dashboard</code> 给出的令牌或其完整链接粘进来即可；验证一次后本客户端会记住设备授权。</p>
<p>Run <code>openclaw dashboard --json</code> (or <code>openclaw dashboard</code>) on the gateway machine. If the gateway asks for a token on first open, paste the token or full dashboard link; this client remembers the device auth afterwards.</p>
</details>
</main><script>
(function(){
  var q = new URLSearchParams(location.search);
  var input = document.getElementById('u');
  var st = document.getElementById('st');
  var prefill = q.get('url') || 'http://127.0.0.1:18789/';
  input.value = prefill;
  function setMsg(t, cls){ st.textContent = t; st.className = 'status ' + (cls || ''); }
  if (q.get('probe') === 'fail') setMsg('没有检测到该地址的网关，请检查地址/端口，或先启动 OpenClaw 网关。 / Could not reach a gateway at that address. Check the URL/port or start your OpenClaw gateway.', 'warn');
  else if (q.get('probe') === 'ok') setMsg('已检测到网关，点击「保存并连接」继续。 / Gateway reachable. Click "Save & connect" to continue.', 'ok');
  function normalize(v){
    v = (v || '').trim();
    if (!v) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'http://' + v;
    return v;
  }
  function valid(v){ return /^https?:\/\//i.test(v) && v.length <= 2048; }
  function probe(target, done){
    var ctl = new AbortController();
    var timer = setTimeout(function(){ ctl.abort(); }, 1800);
    fetch(target, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal })
      .then(function(){ return true; }, function(){ return false; })
      .then(function(ok){ clearTimeout(timer); done(ok); });
  }
  function saveAndGo(v){
    try {
      if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage(JSON.stringify({ type: 'setup-save', url: v }));
      }
    } catch (e) {}
    setMsg('已保存，正在打开… / Saved, opening…', 'ok');
    setTimeout(function(){ location.href = v; }, 120);
  }
  document.getElementById('test').addEventListener('click', function(){
    var v = normalize(input.value);
    if (!valid(v)) { setMsg('请输入 http(s) 地址。 / Enter an http(s) URL.', 'warn'); return; }
    input.value = v;
    setMsg('检测中… / Testing…', '');
    probe(v, function(ok){
      if (ok) setMsg('连接成功，点击「保存并连接」。 / Reachable. Click "Save & connect".', 'ok');
      else setMsg('连接失败：请确认网关正在运行且地址/端口正确。 / Unreachable: check the gateway is running and the URL/port are right.', 'warn');
    });
  });
  document.getElementById('go').addEventListener('click', function(){
    var v = normalize(input.value);
    if (!valid(v)) { setMsg('请输入 http(s) 地址。 / Enter an http(s) URL.', 'warn'); return; }
    input.value = v;
    setMsg('检测连接中… / Testing connection…', '');
    probe(v, function(ok){
      if (ok) saveAndGo(v);
      else setMsg('连不上这个地址，未保存。请先启动网关或修正地址后再试。 / Cannot reach that URL; not saved. Start the gateway or fix the URL and try again.', 'warn');
    });
  });
  input.addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); document.getElementById('go').click(); } });
  var testSave = q.get('ocTestSave');
  if (testSave) { input.value = testSave; setTimeout(function(){ document.getElementById('go').click(); }, 500); }
})();
</script></body></html>"##;


// ===== Release manifest signature (Ed25519) =====

/// Ed25519 public key (hex, 32 bytes) for signing `oce-release.json`.
/// The matching private key stays outside the repository (see scripts/package-w7.sh).
pub const UPDATE_PUBKEY_HEX: &str =
    "513d84a14a1217d8b47834e94dd9863b7af86ef55aedd74b0e5c7e286543933e";

/// Canonical byte string signed for a release manifest. Must match
/// `signing_payload()` in scripts/package-w7.sh exactly.
pub fn release_manifest_payload(v: &serde_json::Value) -> Option<String> {
    let f = |k: &str| v.get(k).and_then(|x| x.as_str());
    Some(format!(
        "oce-release-v1\napp={}\ndata={}\nappSha256={}\ndataSha256={}\nappUrl={}\ndataUrl={}",
        f("app")?,
        f("data")?,
        f("appSha256")?,
        f("dataSha256")?,
        f("appUrl")?,
        f("dataUrl")?
    ))
}

fn decode_hex(s: &str) -> Option<Vec<u8>> {
    let bytes = s.trim().as_bytes();
    if bytes.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks(2) {
        let hi = (pair[0] as char).to_digit(16)?;
        let lo = (pair[1] as char).to_digit(16)?;
        out.push(((hi << 4) | lo) as u8);
    }
    Some(out)
}

pub fn verify_release_manifest_with_key(
    v: &serde_json::Value,
    pubkey_hex: &str,
) -> std::result::Result<(), String> {
    use base64::Engine as _;
    let payload = release_manifest_payload(v)
        .ok_or_else(|| "manifest missing signed fields".to_string())?;
    let sig_b64 = v
        .get("sig")
        .and_then(|x| x.as_str())
        .ok_or_else(|| "manifest signature missing".to_string())?;
    let sig_vec = base64::engine::general_purpose::STANDARD
        .decode(sig_b64.trim())
        .map_err(|_| "manifest signature is not valid base64".to_string())?;
    let sig_arr: [u8; 64] = sig_vec
        .try_into()
        .map_err(|_| "manifest signature has wrong length".to_string())?;
    let key_vec = decode_hex(pubkey_hex).ok_or_else(|| "public key is not hex".to_string())?;
    let key_arr: [u8; 32] = key_vec
        .try_into()
        .map_err(|_| "public key has wrong length".to_string())?;
    let vk = ed25519_dalek::VerifyingKey::from_bytes(&key_arr)
        .map_err(|_| "public key is invalid".to_string())?;
    let sig = ed25519_dalek::Signature::from_bytes(&sig_arr);
    vk.verify_strict(payload.as_bytes(), &sig)
        .map_err(|_| "manifest signature invalid".to_string())
}

pub fn verify_release_manifest(v: &serde_json::Value) -> std::result::Result<(), String> {
    verify_release_manifest_with_key(v, UPDATE_PUBKEY_HEX)
}

pub fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

// ===== DPAPI (Windows) for secrets at rest =====

#[cfg(windows)]
pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData,
    };
    if plain.is_empty() {
        return Err(anyhow!("refusing to protect empty secret"));
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            windows::core::PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    }
    .map_err(|e| anyhow!("CryptProtectData failed: {e}"))?;
    let bytes = if out.pbData.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec()
    };
    if !out.pbData.is_null() {
        unsafe {
            let _ = LocalFree(Some(HLOCAL(out.pbData as *mut core::ffi::c_void)));
        }
    }
    if bytes.is_empty() {
        return Err(anyhow!("CryptProtectData returned empty output"));
    }
    Ok(bytes)
}

#[cfg(windows)]
pub fn dpapi_unprotect(blob: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptUnprotectData,
    };
    if blob.is_empty() {
        return Err(anyhow!("empty DPAPI blob"));
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: blob.len() as u32,
        pbData: blob.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    }
    .map_err(|e| anyhow!("CryptUnprotectData failed: {e}"))?;
    let bytes = if out.pbData.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec()
    };
    if !out.pbData.is_null() {
        unsafe {
            let _ = LocalFree(Some(HLOCAL(out.pbData as *mut core::ffi::c_void)));
        }
    }
    Ok(bytes)
}

#[cfg(not(windows))]
pub fn dpapi_protect(_plain: &[u8]) -> Result<Vec<u8>> {
    Err(anyhow!("DPAPI is only available on Windows"))
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(_blob: &[u8]) -> Result<Vec<u8>> {
    Err(anyhow!("DPAPI is only available on Windows"))
}

#[allow(dead_code)]
pub fn default_user_data_dir() -> Option<PathBuf> {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.trim().is_empty() {
            return Some(PathBuf::from(local).join("OpenClawEvolution").join("WebView2"));
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return Some(
                PathBuf::from(profile)
                    .join("AppData")
                    .join("Local")
                    .join("OpenClawEvolution")
                    .join("WebView2"),
            );
        }
    }
    None
}

pub fn read_config_url(path: &Path) -> Result<String> {
    let raw = std::fs::read_to_string(path)
        .map_err(|e| anyhow!("cannot read config {}: {e}", path.display()))?;
    dashboard_url_from_json(&raw)
        .ok_or_else(|| anyhow!("config {} has no valid http(s) url", path.display()))
}

pub fn count_files(root: &Path) -> (usize, u64) {
    fn visit(dir: &Path, count: &mut usize, bytes: &mut u64) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                visit(&path, count, bytes);
            } else if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    *count += 1;
                    *bytes += meta.len();
                }
            }
        }
    }
    let mut count = 0;
    let mut bytes = 0;
    visit(root, &mut count, &mut bytes);
    (count, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_full_cli() {
        let cli = parse_cli(
            [
                "--url",
                "http://127.0.0.1:18789/?token=secret#bootstrapToken=x",
                "--offscreen",
                "--capture",
                "out.png",
                "--summary=out.json",
                "--size",
                "1440x920",
                "--timeout-ms",
                "9000",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert!(cli.offscreen);
        assert_eq!(cli.width, 1440);
        assert_eq!(cli.height, 920);
        assert_eq!(cli.timeout_ms, 9000);
        assert_eq!(cli.capture.unwrap().to_str(), Some("out.png"));
        assert_eq!(cli.summary.unwrap().to_str(), Some("out.json"));
    }

    #[test]
    fn rejects_unknown_flag() {
        assert!(parse_cli(["--nope".to_string()]).is_err());
    }

    #[test]
    fn parses_window_layout_and_chrome_reveal() {
        let cli = parse_cli(
            [
                "--window-layout",
                "mac",
                "--chrome-reveal",
                "--size=1280x820",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert_eq!(cli.window_layout, "mac");
        assert!(cli.chrome_reveal);
        let default = Cli::default();
        assert_eq!(default.window_layout, "auto");
        assert!(!default.chrome_reveal);
    }

    #[test]
    fn rejects_invalid_window_layout() {
        let err = parse_cli(["--window-layout".to_string(), "linux".to_string()]).unwrap_err();
        assert!(err.to_string().contains("--window-layout"));
    }

    #[test]
    fn redacts_query_and_fragment_and_userinfo() {
        let u = redact_url("http://user:pass@127.0.0.1:18789/chat?token=abc#bootstrapToken=def");
        assert_eq!(u, "http://127.0.0.1:18789/chat");
        assert!(!u.contains("abc"));
        assert!(!u.contains("def"));
        assert!(!u.contains("pass"));
    }

    #[test]
    fn origin_comes_from_url() {
        assert_eq!(
            url_origin("http://127.0.0.1:18789/?token=x#y").as_deref(),
            Some("http://127.0.0.1:18789")
        );
        assert_eq!(url_origin("file:///tmp/x"), None);
    }

    #[test]
    fn config_url_is_read_from_json() {
        let raw = r#"{"url":"http://127.0.0.1:18789/?token=abc"}"#;
        assert_eq!(
            dashboard_url_from_json(raw).as_deref(),
            Some("http://127.0.0.1:18789/?token=abc")
        );
        assert_eq!(dashboard_url_from_json("{}"), None);
    }

    #[test]
    fn local_file_resolution_maps_root_and_assets() {
        let root = std::env::temp_dir().join(format!("oc-webui-test-{}", std::process::id()));
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("index.html"), "ok").unwrap();
        std::fs::write(root.join("assets/app.js"), "js").unwrap();

        let (p, mime) = resolve_webui_file(&root, "http://127.0.0.1:18789/?token=x").unwrap();
        assert_eq!(p, root.join("index.html"));
        assert_eq!(mime, "text/html; charset=utf-8");

        let (p, mime) = resolve_webui_file(&root, "http://127.0.0.1:18789/assets/app.js?v=1").unwrap();
        assert_eq!(p, root.join("assets/app.js"));
        assert_eq!(mime, "text/javascript; charset=utf-8");

        assert!(resolve_webui_file(&root, "http://127.0.0.1:18789/control-ui-config.json").is_none());
        assert!(resolve_webui_file(&root, "http://127.0.0.1:18789/../../etc/passwd").is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn dashboard_index_baseline_has_identity() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../webui/dist");
        let index = root.join("index.html");
        assert!(index.is_file(), "missing local baseline {}", index.display());
        let text = std::fs::read_to_string(index).unwrap();
        assert!(text.contains("OPENCLAW_CONTROL_UI_BUILD_INFO"));
        assert!(text.contains("openclaw-app"));
    }

    #[test]
    fn distinguishes_unc_from_local_paths() {
        assert!(is_unc_path(Path::new(r"\\wsl.localhost\Ubuntu\home\x.exe")));
        assert!(is_unc_path(Path::new(r"\\server\share\openclaw.exe")));
        assert!(is_unc_path(Path::new("//server/share/openclaw.exe")));
        assert!(is_unc_path(Path::new(r"\\?\UNC\server\share\openclaw.exe")));
        assert!(is_unc_path(Path::new(r"\\.\pipe\openclaw")));
        assert!(!is_unc_path(Path::new(r"C:\Temp\w7host\openclaw-webview-host.exe")));
        assert!(!is_unc_path(Path::new(r"\\?\C:\Temp\w7host\openclaw-webview-host.exe")));
        assert!(!is_unc_path(Path::new("/home/altair/projects/openclaw")));
    }

    fn sample_manifest() -> serde_json::Value {
        serde_json::json!({
            "app": "w7b-webview-90",
            "data": "2026.12.21",
            "appUrl": "https://example.invalid/OpenClawEvolution-win64.zip",
            "dataUrl": "https://example.invalid/OpenClawEvolution-data.zip",
            "appSha256": "a".repeat(64),
            "dataSha256": "b".repeat(64),
            "notes": ""
        })
    }

    #[test]
    fn release_manifest_signature_roundtrip_and_tamper() {
        use base64::Engine as _;
        use ed25519_dalek::Signer as _;
        let sk = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let pk_hex: String = sk.verifying_key().to_bytes().iter().map(|b| format!("{b:02x}")).collect();
        let mut v = sample_manifest();
        let payload = release_manifest_payload(&v).unwrap();
        let sig = sk.sign(payload.as_bytes());
        v["sig"] = serde_json::Value::String(base64::engine::general_purpose::STANDARD.encode(sig.to_bytes()));
        assert!(verify_release_manifest_with_key(&v, &pk_hex).is_ok());

        let mut tampered = v.clone();
        tampered["appSha256"] = serde_json::Value::String("c".repeat(64));
        assert!(verify_release_manifest_with_key(&tampered, &pk_hex).is_err());

        let mut missing = sample_manifest();
        missing.as_object_mut().unwrap().remove("sig");
        assert!(verify_release_manifest_with_key(&missing, &pk_hex).is_err());
    }

    #[test]
    fn fabricated_manifest_cannot_use_wrong_key() {
        use base64::Engine as _;
        let mut v = sample_manifest();
        v["sig"] = serde_json::Value::String(base64::engine::general_purpose::STANDARD.encode([0u8; 64]));
        assert!(verify_release_manifest(&v).is_err());
    }

    #[test]
    fn sha256_hex_shape() {
        assert!(is_sha256_hex(&"a".repeat(64)));
        assert!(!is_sha256_hex(""));
        assert!(!is_sha256_hex(&"g".repeat(64)));
        assert!(!is_sha256_hex(&"a".repeat(63)));
    }
}
