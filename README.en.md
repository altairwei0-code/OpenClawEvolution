# OpenClaw Evolution (OCE) Desktop Client

[![CI](https://github.com/altairwei0-code/OpenClawEvolution/actions/workflows/ci.yml/badge.svg)](https://github.com/altairwei0-code/OpenClawEvolution/actions/workflows/ci.yml)

[简体中文](README.md) | English

A Windows desktop client for OpenClaw: a Rust + WebView2 host that serves a local Control UI snapshot and injects the OCE overlay on top of it (pixel companions, usage card, themes, tray, in-app updates, and more).

## Architecture

```mermaid
flowchart TB
    GW["OpenClaw Gateway<br/>sessions · chat · usage"]
    HOST["webview-host.exe (Rust / WebView2)<br/>frameless window · tray · local asset interception · bridge · updates"]
    UI["Control UI page (same-origin)<br/>webui/dist snapshot + overlay evolution.js"]
    CFG["Local state<br/>config.json · update.json · prefs.json<br/>usage-cache.json · packs/&lt;ver&gt;"]

    HOST -- "injects overlay; serves snapshot / data pack assets" --> UI
    UI -- "WebSocket (reuses the authenticated Control UI socket)" --> GW
    HOST -- "window.chrome.webview postMessage" --> UI
    HOST --> CFG
```

Key points:

- The page stays same-origin with the gateway, reusing the Control UI login state and WebSocket; the local snapshot only serves as a static-asset fallback so the shell is decoupled from the gateway version.
- The overlay is injected at document-start (before page scripts) and only reads the DOM / adds nodes / talks to the host via postMessage; `webui/dist` itself is never modified.
- Data packs (`%LOCALAPPDATA%\OpenClawEvolution\WebView2\packs\<version>`) take precedence over the bundled snapshot and are hot-swapped with a reload.
- Local state: `%APPDATA%\OpenClawEvolution\config.json` (gateway URL), `update.json` (update token), plus `prefs.json` / `usage-cache.json` / `theme.json` / `last-agent.json` inside the WebView2 profile.

## Features

**Window & OS**

- Frameless window; self-drawn Windows caption buttons / macOS traffic lights; 6px top-edge hotspot reveals an angled blur; native drag and edge/corner resizing.
- Remembers the last close's window size / position / maximized state (stored in `prefs.json`, restored on launch and clamped to the current monitor work area); offscreen regressions never read or write it.
- Per-monitor-V2 DPI awareness: initial window clamped to the work area and centered; companions scale with the composer's logical width and follow it live.
- System tray icon that follows the current agent avatar (same ICO as window/taskbar); click restores, right-click shows the show/quit menu.
- Close-button behaviour: Quit or Keep in background (tray), selectable in settings; `OC_EVOLUTION_CLOSE_MODE` sets the default.
- Desktop notifications (ToastGeneric, click activates the window); splash screen (last agent avatar + progress bar, previewable); desktop-audio-reactive rail; icon follows the active agent (image avatar when present; emoji-only agents render as the emoji on a solid rounded background).

**Gateway & configuration**

- Gateway discovery: `--url` > `OC_EVOLUTION_URL` > config.json > `gateway.port` from local `~/.openclaw/openclaw.json` > default 18789.
- Unreachable / `--setup` / `OC_EVOLUTION_SETUP=1` → built-in bilingual "Connect to your OpenClaw gateway" page (probe / save & connect).
- Every path, port, title, icon, notification identity and shortcut name is overridable via environment variables (table below).

**OCE settings page (bilingual, own sidebar entry)**

- Window behaviour / splash / notifications / usage & quotas (OpenCode Go, subscription accounts, JSON import) / language / home greeting (name, birthday, holidays).
- Pixel companions: fisher / fish tank / cooking table / palm island / tank critters / always-show toggle, plus reset-to-defaults.
- Glow & motion: accent glow (composer focus halo, button / selected item / switch glow), ambient light (lava-lamp style blurred theme-colored blobs behind the page), animated background (the blobs drift, merge and separate) and micro-interactions (button hover lift / press squish, toggle spring, sidebar slide), with reset-to-defaults; honors the system reduced-motion preference.
- Built-in themes: codex (ink monochrome), claude (warm paper clay), antigravity (sky blue), or follow OpenClaw — hot-switched without gateway theme files.
- App updates: check, update data pack, update client and restart, access token.

**New-session page (/new)**

- Big greeting (holidays/birthdays take priority); usage card: Trace (year/30d/7d heatmap, book equivalents) × Balance (quotas, OpenCode Go weekly quota, imported quota).
- Pixel scene: 12-frame fisher, 64×16 fish tank with 15 species (3-frame tails) and crab/lobster/shrimp, cooking table with 9×4 flame, 36×34 palm island; fish → pan → stir-fry loop with persisted state.
- Usage card paints from local cache instantly: Trace and Balance render, cache and refresh independently (1y usage uses the fast overview query); the 7d / 30d / All charts always end on today, roll forward with the date and refresh across midnight; a loading skeleton replaces fake zero bars when no cache exists; optional always-show on session pages, with decorations kept beneath floating menus and the `/goal` panel.

**Performance**

- Hiding to the tray suspends WebView2: memory target drops to Low and `TrySuspend` runs; restoring from the tray calls `Resume` (measured WebView working set 675 → 428 MB while hidden).
- Pixel animations are driven by a low-rate JS sprite ticker (fish swim at ~20fps; fisher/tail-wag/flame share one 110ms timer) instead of infinite CSS animations, and pause while the page is hidden.
- WebView2 browser args disable background networking / component updates / sync / first-run and turn off autofill; local `webui/dist` assets use an in-memory hot cache (≤512KB, up to 512 entries) with immutable cache headers for hashed `assets/` and `fonts/`.
- Self checks: offscreen `?ocPerfProbe=1` reports running animations and the rAF rate; the summary's `navTiming` reports navigation/DOM timings; `?ocUsageSlow=<ms>` delays the usage result to inspect the skeleton.

**Built-in self checks (offscreen)**

`--offscreen --summary <json> [--capture <png>]`; overlay hooks `?ocPixelCheck=1`, `?ocFxCheck=1`, `?ocPixelMenuCheck=1`, `?ocPixelTrackCheck=1`, `?ocThemeCheck=1`, `?ocUpdateCheck=1`; `scripts/smoke-w7.sh` runs 8 regression checks.

## Repository layout

```
control/
  Cargo.toml                  Rust workspace (webview-host only)
  crates/webview-host/        host exe sources (src/{main,support,notify,audio,tray}.rs, build.rs, assets)
webui/overlay/evolution.js    OCE overlay injected into the Control UI
scripts/package-w7.sh         packaging: client zip + data-pack zip + update manifest oce-release.json
scripts/smoke-w7.sh           offscreen regression suite (8 checks)
scripts/check-anchors.mjs     anchor-table static check (names / required / direct selectors)
.github/workflows/ci.yml      CI: syntax + unit tests + npm Control UI snapshot package + manifest verify
.githooks/pre-commit          local hook: blocks memory/, .openclaw/, archives and other private/local artifacts from the public repo
```

The overlay reads the upstream Control UI DOM only through the `OC_ANCHORS` table in `evolution.js`; new upstream selectors must be added there (`node scripts/check-anchors.mjs` rejects direct selectors outside the table).

`webui/dist` (the stock Control UI snapshot) is not tracked — place it locally as described below.

After cloning, enable the hook: `git config core.hooksPath .githooks` (blocks `memory/`, `.openclaw/`, `webui/dist/`, `release/`, `*.zip`, etc.).

## Build

Requirements: Rust toolchain with the Windows target; on Linux/WSL use `cargo-xwin` (MSVC target), on Windows plain `cargo build` works.

1. Prepare the Control UI snapshot: copy `dist/control-ui` from your OpenClaw installation to `webui/dist` (or point `OC_EVOLUTION_WEBUI_ROOT` at it).
2. Build the host:

```bash
cd control
CARGO_TARGET_DIR=$PWD/target cargo xwin build --offline --target x86_64-pc-windows-msvc --release -p webview-host
# artifact: control/target/x86_64-pc-windows-msvc/release/openclaw-webview-host.exe
```

3. Package the portable client:

```bash
OCE_PACKAGE_OUT=/tmp/oce-release bash scripts/package-w7.sh
# outputs: OpenClawEvolution-win64.zip, OpenClawEvolution-data.zip, oce-release.json
```

4. Regression (offscreen on Windows): `bash scripts/smoke-w7.sh`

CI (`.github/workflows/ci.yml`) runs on every push/PR: `node --check`, `check-anchors.mjs`, `cargo test`, then fetches `dist/control-ui` from npm `openclaw@2026.12.21` to build, selftest, package and verify the signed manifest. The smoke suite needs a local gateway and stays manual.

## Configuration

Unzip and double-click `openclaw-webview-host.exe` (the app icon is the OpenClaw logo). On first launch you land on the "Connect to your OpenClaw gateway" page.

Common environment variables (all optional):

| Variable | Description |
|---|---|
| `OC_EVOLUTION_URL` | Dashboard URL override (takes precedence over config.json) |
| `OC_EVOLUTION_CONFIG` | Path to config.json (default `%APPDATA%\OpenClawEvolution\config.json`) |
| `OC_EVOLUTION_SETUP=1` | Open the setup page at launch |
| `OC_EVOLUTION_OPENCLAW_CONFIG` | openclaw.json used for port auto-discovery |
| `OC_EVOLUTION_CLOSE_MODE=tray\|exit` | Default close-button behaviour (overridable in settings) |
| `OC_EVOLUTION_UPDATE_FEED` | Update manifest URL (default: this repo's latest GitHub Release) |
| `OC_EVOLUTION_UPDATE_TOKEN` | GitHub token (also settable in settings) |
| `OC_EVOLUTION_WEBUI_ROOT` | Local `webui/dist` root |
| `OC_EVOLUTION_TITLE` / `OC_EVOLUTION_AUMID` / `OC_EVOLUTION_SHORTCUT_NAME` / `OC_EVOLUTION_ICON` / `OC_EVOLUTION_ICON_NAME` | Window title, notification identity, shortcut name, icons (default `openclaw.ico`, the OpenClaw logo) |
| `OC_EVOLUTION_ICON_FOLLOW=0` | Taskbar/tray/shortcut icon follows the current agent avatar (on by default: startup reads the last cached local agent avatar; the OpenClaw logo is only the first-launch fallback before any avatar is cached) |
| `OC_EVOLUTION_FISHER` / `OC_EVOLUTION_TANK` / `OC_EVOLUTION_COOK` / `OC_EVOLUTION_PALM` / `OC_EVOLUTION_TANK_CRITTERS` / `OC_EVOLUTION_PIXEL_ALWAYS` | Pixel scene toggles (also in settings, stored in localStorage) |
| `OC_EVOLUTION_PIXEL_DEFAULTS=1` | Ignore saved pixel prefs and use env/host defaults only (offscreen regression) |
| `OC_EVOLUTION_FX_DEFAULTS=1` | Ignore saved glow/motion prefs and use defaults only (offscreen regression) |

## In-app updates

Settings → OpenClawEvolution → App updates: checks GitHub Releases (reads the `oce-release.json` manifest) → "Update data pack" (downloads `OpenClawEvolution-data.zip`, verifies sha256, extracts to `packs\<version>` and hot-swaps) or "Update client and restart" (downloads the client zip, verifies, replaces the exe and restarts).

The manifest is Ed25519-signed: the host verifies it with a built-in public key and rejects unsigned manifests, bad signatures, and missing/mismatched sha256 values. Packaging needs the signing key (default `~/.openclaw/secrets/oce-release-ed25519.pem`, override with `OCE_SIGNING_KEY`; never committed) — `scripts/package-w7.sh` adds the `sig` field automatically. The optional GitHub token is encrypted with Windows DPAPI before being written to `update.json`.

## License

[MITNC-1.0](LICENSE) (MIT + NO CLAUDE — excluding Anthropic/Claude).
