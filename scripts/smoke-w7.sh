#!/usr/bin/env bash
# OCE W7 offscreen smoke regression - one command, 8 checks.
# Coexists with a visible window (same WebView2 profile).
# Env overrides: OCE_EXE, OCE_URL, OCE_CHAT_PATH, OCE_SIZE, OCE_SMOKE_UNIX_DIR, OCE_SMOKE_WIN_DIR,
#                OCE_SETTLE_MS, OCE_TIMEOUT_MS, OCE_POWERSHELL
set -uo pipefail

EXE="${OCE_EXE:-/mnt/c/Temp/w7host/openclaw-webview-host.exe}"
PS="${OCE_POWERSHELL:-/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe}"
WIN_DIR="${OCE_SMOKE_WIN_DIR:-C:\\Temp\\w7-smoke}"
UNIX_DIR="${OCE_SMOKE_UNIX_DIR:-/mnt/c/Temp/w7-smoke}"
BASE_URL="${OCE_URL:-http://127.0.0.1:18789}"
CHAT_PATH="${OCE_CHAT_PATH:-/chat/main/daily-brief}"
SIZE="${OCE_SIZE:-1280x860}"
SETTLE="${OCE_SETTLE_MS:-6500}"
TIMEOUT="${OCE_TIMEOUT_MS:-17000}"
DEAD_URL="${OCE_DEAD_URL:-http://127.0.0.1:9/}"

mkdir -p "$UNIX_DIR"
if command -v wslpath >/dev/null 2>&1; then EXE_WIN="$(wslpath -w "$EXE")"; else EXE_WIN="$EXE"; fi
[ -f "$EXE" ] || { echo "smoke: exe not found: $EXE" >&2; exit 2; }

run_case() {
  local name="$1" url="$2" envname="${3:-}" envval="${4:-}" tmo="${5:-$TIMEOUT}"
  local win_sum="${WIN_DIR}\\${name}.json"
  rm -f "$UNIX_DIR/$name.json"
  # Offscreen regression must not touch the real agent.ico cache / shortcut.
  local env_prefix="\$env:OC_EVOLUTION_ICON_FOLLOW='0'; "
  if [ -n "$envname" ]; then
    local en ev
    IFS=';' read -ra EN <<< "$envname"
    IFS=';' read -ra EV <<< "$envval"
    for i in "${!EN[@]}"; do env_prefix="${env_prefix}\$env:${EN[$i]}='${EV[$i]}'; "; done
  fi
  local cmd="${env_prefix}& '${EXE_WIN}' --offscreen --size ${SIZE} --settle-ms ${SETTLE} --timeout-ms ${tmo}"
  if [ -n "$url" ]; then cmd="${cmd} --url '${url}'"; fi
  cmd="${cmd} --summary '${win_sum}'"
  "$PS" -NoProfile -Command "$cmd" >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do [ -f "$UNIX_DIR/$name.json" ] && break; sleep 0.4; done
}

run_case new "$BASE_URL/new?ocPixelDefaults=1" "" ""
run_case menu "$BASE_URL/new?ocPixelMenuCheck=1&ocPixelDefaults=1" "" ""
run_case settings "$BASE_URL/settings/appearance?ocPixelCheck=1&ocPixelDefaults=1&ocFxCheck=1" "OC_EVOLUTION_FX_DEFAULTS" "1"
run_case chat "$BASE_URL${CHAT_PATH}" "OC_EVOLUTION_PIXEL_ALWAYS;OC_EVOLUTION_PIXEL_DEFAULTS" "1;1"
run_case pick "$BASE_URL${CHAT_PATH}" "OC_EVOLUTION_PIXEL_ALWAYS;OC_EVOLUTION_PIXEL_DEFAULTS;OC_EVOLUTION_TEST_PIXEL_PICK" "1;1;1"
run_case palmoff "$BASE_URL/new?ocPixelDefaults=1" "OC_EVOLUTION_PALM" "0"
run_case setup "$DEAD_URL" "" "" 6000
SETTLE=8200 run_case track "$BASE_URL/new?ocPixelTrackCheck=1&ocPixelDefaults=1" "" ""
run_case dpi150 "$BASE_URL/new?ocPixelDefaults=1" "OC_EVOLUTION_TEST_RASTER_SCALE" "1.5"

python3 - "$UNIX_DIR" <<'PY'
import json, os, sys
d = sys.argv[1]
fails = []
def load(n):
    p = os.path.join(d, n + '.json')
    if not os.path.exists(p):
        fails.append(n + ': summary missing')
        return None
    try:
        return json.load(open(p, encoding='utf-8'))
    except Exception as e:
        fails.append(n + ': bad json ' + str(e))
        return None
def need(cond, msg):
    if not cond:
        fails.append(msg)

def need_anchors(pg, label):
    an = pg.get('anchors')
    if not isinstance(an, dict):
        fails.append(label + ': anchors summary missing')
        return
    if an.get('ok') is not True:
        fails.append(label + ': anchors missing=' + str(an.get('missing')))

n = load('new')
if n:
    pg = n.get('page') or {}
    px = pg.get('pixel') or {}
    need(n.get('errors') == [], 'new: errors=' + str(n.get('errors')))
    need(px.get('host') == 'new', 'new: host=' + str(px.get('host')))
    need(all((px.get('mounted') or {}).values()), 'new: mounted=' + str(px.get('mounted')))
    need((px.get('z') or {}).get('fisher') == '2147482000', 'new: fisher z=' + str((px.get('z') or {}).get('fisher')))
    mf = ((pg.get('usage') or {}).get('monthFit') or {})
    if mf.get('count'):
        need(mf.get('clipped') is False, 'new: usage month labels clipped ' + str(mf))
    need_anchors(pg, 'new')

m = load('menu')
if m:
    pg = m.get('page') or {}
    mc = pg.get('pixelMenuCheck') or {}
    need(m.get('errors') == [], 'menu: errors=' + str(m.get('errors')))
    need(mc.get('ok') is True, 'menu: pixelMenuCheck=' + str(mc))
    need_anchors(pg, 'menu')

s = load('settings')
if s:
    pg = s.get('page') or {}
    sc = pg.get('evolutionSelfCheck') or {}
    tc = sc.get('pixelToggleCheck') or {}
    need(s.get('errors') == [], 'settings: errors=' + str(s.get('errors')))
    need(sc.get('pixelSection') is True, 'settings: pixelSection missing')
    need(sc.get('pixelRows') == 6, 'settings: pixelRows=' + str(sc.get('pixelRows')))
    need(sc.get('closeSection') is True, 'settings: closeSection missing')
    need(sc.get('ocThemeChoice') is True, 'settings: ocThemeChoice missing')
    otc = (sc.get('ocThemeCheck') or {}).get('cases') or {}
    need(((otc.get('codex') or {}).get('attr')) == 'codex', 'settings: ockeck codex=' + str(otc))
    need(('"tank":false' in (tc.get('offStored') or '')) and (tc.get('offPrefs') or {}).get('tank') is False, 'settings: toggle=' + str(tc))
    need((tc.get('restored') or {}).get('tank') is True and tc.get('storedAfter') == tc.get('baseline'), 'settings: toggle restore=' + str(tc))
    rc2 = sc.get('pixelResetCheck') or {}
    need(rc2.get('button') is True and rc2.get('stored') is None and (rc2.get('prefs') or {}).get('cook') is True, 'settings: reset=' + str(rc2))
    need(sc.get('fxSection') is True, 'settings: fxSection missing')
    need(sc.get('fxRows') == 4, 'settings: fxRows=' + str(sc.get('fxRows')))
    fx = sc.get('fx') or {}
    need((fx.get('prefs') or {}).get('glow') is True and (fx.get('attrs') or {}).get('glow') == '1' and fx.get('style') is True, 'settings: fx snapshot=' + str(fx))
    ftc = sc.get('fxToggleCheck') or {}
    need(('"glow":false' in (ftc.get('offStored') or '')) and (ftc.get('offPrefs') or {}).get('glow') is False and ftc.get('offAttr') == '0', 'settings: fx toggle=' + str(ftc))
    need((ftc.get('restored') or {}).get('glow') is True and ftc.get('storedAfter') == ftc.get('baseline'), 'settings: fx toggle restore=' + str(ftc))
    frc = sc.get('fxResetCheck') or {}
    need(frc.get('button') is True and frc.get('stored') is None and (frc.get('prefs') or {}).get('ambient') is True and frc.get('ambientAttr') == '1', 'settings: fx reset=' + str(frc))
    fc = sc.get('fxComputed') or {}
    need(fc.get('shellIsolation') is True and fc.get('lavaLayer') is True and float(fc.get('lavaOpacity') or 0) > 0 and fc.get('lavaAnim') is True and fc.get('toggleShadow') is True and fc.get('btnTransformTransition') is True, 'settings: fx computed=' + str(fc))
    need_anchors(pg, 'settings')

c = load('chat')
if c:
    pg = c.get('page') or {}
    px = pg.get('pixel') or {}
    fr = (pg.get('fisher') or {}).get('rect') or {}
    hr = px.get('hostRect') or {}
    need(c.get('errors') == [], 'chat: errors=' + str(c.get('errors')))
    need(px.get('host') == 'chat', 'chat: host=' + str(px.get('host')) + ' (set OCE_CHAT_PATH to an existing session)')
    need(all((px.get('mounted') or {}).values()), 'chat: mounted=' + str(px.get('mounted')))
    need((px.get('z') or {}).get('tank') == '8', 'chat: tank z=' + str((px.get('z') or {}).get('tank')))
    need(bool(fr) and bool(hr) and fr.get('top', 0) + fr.get('h', 0) == hr.get('top', 0) + 15,
         'chat: fisher bottom=' + str(fr.get('top', 0) + fr.get('h', 0)) + ' hostTop=' + str(hr.get('top')))
    need_anchors(pg, 'chat')

p = load('pick')
if p:
    pg = p.get('page') or {}
    pk = pg.get('pixelPickCheck') or {}
    need(p.get('errors') == [], 'pick: errors=' + str(p.get('errors')))
    need(pk.get('ok') is True, 'pick: tiny clone pulled the scene: ' + str(pk))

p = load('palmoff')
if p:
    pg = p.get('page') or {}
    px = pg.get('pixel') or {}
    need((px.get('defaults') or {}).get('palm') is False, 'palmoff: defaults.palm=' + str((px.get('defaults') or {}).get('palm')))
    need((px.get('mounted') or {}).get('palm') is False, 'palmoff: mounted.palm=' + str((px.get('mounted') or {}).get('palm')))
    need_anchors(pg, 'palmoff')

su = load('setup')
if su:
    stp = su.get('setup') or {}
    la = su.get('local_assets') or {}
    need(stp.get('mode') is True and stp.get('probe_ok') is False, 'setup: mode=' + str(stp))
    need(la.get('setup_served') is True, 'setup: setup_served=' + str(la.get('setup_served')))

t = load('track')
if t:
    pg = t.get('page') or {}
    pc = pg.get('pixelTrackCheck') or {}
    need(t.get('errors') == [], 'track: errors=' + str(t.get('errors')))
    need(pc.get('ok') is True, 'track: pixelTrackCheck=' + str(pc))
    need(pc.get('scaleShrunk') is True, 'track: scaleShrunk=' + str(pc))
    need_anchors(pg, 'track')

dp = load('dpi150')
if dp:
    pg = dp.get('page') or {}
    px = pg.get('pixel') or {}
    hr = px.get('hostRect') or {}
    fx = (pg.get('fisher') or {}).get('rect') or {}
    dpr = (pg.get('viewport') or {}).get('dpr')
    ratio = (fx.get('w') or 0) / max(1, hr.get('w') or 1)
    need(dp.get('errors') == [], 'dpi150: errors=' + str(dp.get('errors')))
    need(dpr == 1.5, 'dpi150: dpr=' + str(dpr))
    need(0.065 <= ratio <= 0.095, 'dpi150: fisher/host width ratio=' + str(round(ratio, 3)) + ' scale=' + str((pg.get('fisher') or {}).get('scale')))
    need_anchors(pg, 'dpi150')

if fails:
    print('SMOKE FAIL (' + str(len(fails)) + ')')
    for f in fails:
        print('  - ' + f)
    sys.exit(1)
print('SMOKE PASS (8/8): new, menu, settings, chat-always, palm-off, setup, track, dpi150 (+anchors)')
PY
