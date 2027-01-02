(function () {
  "use strict";
  // Gateway setup page (served by host at /__oce__/setup): the overlay does not run there.
  if (location.pathname.indexOf("/__oce__/setup") === 0) return;
  var REVISION = "__OC_EVOLUTION_REVISION__";
  var SETTLE_MS = __OC_EVOLUTION_SETTLE_MS__;
  var HOST_OFFSCREEN = __OC_HOST_OFFSCREEN__;
  var WINDOW_LAYOUT_DEFAULT = "__OC_WINDOW_LAYOUT__";
  var CHROME_REVEAL = __OC_CHROME_REVEAL__;
  var NOTIFY_TEST = __OC_NOTIFY_TEST__;
  var SPLASH_TEST = __OC_SPLASH_TEST__;
  var SPLASH_LIVE = __OC_SPLASH_LIVE__;
  var SPLASH_THEME = "__OC_SPLASH_THEME__";
  var AUDIO_SIM = __OC_AUDIO_SIM__;
  var DIAG_OPEN_USAGE = __OC_DIAG_OPEN_USAGE__;
  var FISHER_ON = __OC_EVOLUTION_FISHER_ON__;
  var PIXEL_ALWAYS_DEFAULT = __OC_EVOLUTION_PIXEL_ALWAYS__;
  // Offscreen/test isolation: ignore localStorage["oc.pixel"] overrides.
  var PIXEL_DEFAULTS_ONLY = __OC_EVOLUTION_PIXEL_DEFAULTS__;
  // Offscreen/test isolation: ignore localStorage["oc.fx"] overrides.
  var FX_DEFAULTS_ONLY = __OC_EVOLUTION_FX_DEFAULTS__;
  // Offscreen regression hook: exercise decorHost() with a trailing tiny
  // composer-shell clone (the chat route drops query params, so use an env flag).
  var TEST_PIXEL_PICK = __OC_EVOLUTION_TEST_PIXEL_PICK__;
  // On by default: the window/tray/shortcut icon follows the active agent
  // avatar (the host falls back to the OpenClaw logo until one is cached).
  var ICON_FOLLOW = __OC_EVOLUTION_ICON_FOLLOW__;
  var FISHER_COLOR = "__OC_EVOLUTION_FISHER_COLOR__";
  var FISHER_SCALE = Number("__OC_EVOLUTION_FISHER_SCALE__") || 0;
  var FISHER_SHIFT = Number("__OC_EVOLUTION_FISHER_SHIFT__");
  if (!isFinite(FISHER_SHIFT) || FISHER_SHIFT < 0) FISHER_SHIFT = 16; // CSS px 左移量（用户要求 ≥15px）
  var FISHER_W = 20, FISHER_H = 19;
  var FISHER_MIN_W = Number("__OC_EVOLUTION_FISHER_MIN_WIDTH__");
  if (!isFinite(FISHER_MIN_W) || FISHER_MIN_W <= 0) FISHER_MIN_W = 760;
  var state = {
    revision: REVISION,
    baseline: "local-webui-dist",
    host: "rust-webview-host",
    bridge: "chrome.webview.postMessage",
    pingSent: 0,
    pong: null,
    bridgeReady: false,
    windowChrome: null,
    windowMaximized: false,
    windowFocused: null,
    chromeSelfCheck: null,
    settingSelfCheck: null,
    windowIcon: null,
    notify: null,
    startedAt: Date.now()
  };
  window.__OC_EVOLUTION_UI__ = state;
  state.setWindowLayout = function (value) {
    if (value !== "auto" && value !== "windows" && value !== "mac") return false;
    chrome.forcedLayout = value === "auto" ? "" : value;
    try {
      if (value === "auto") localStorage.removeItem("oc.windowLayout");
      else localStorage.setItem("oc.windowLayout", value);
    } catch (e) {}
    applyWindowLayout(resolveWindowLayout(), false);
    syncWindowLayoutSetting();
    return true;
  };
  state.windowChromeInfo = function () { return chromeSnapshot(); };

  // ===== DOM anchors for the upstream Control UI =====
  // Upstream class names change when the Control UI snapshot is upgraded.
  // Every selector the overlay needs from OpenClaw's own DOM lives here, in
  // priority order (first match wins), so a UI change is reported by
  // anchorSelfCheck() instead of silently breaking decorations/settings.
  // <oc-anchors:start>
  var OC_ANCHORS = {
    appRoot: ["openclaw-app"],
    routerOutlet: ["openclaw-router-outlet"],
    routerOutletMain: ["#control-ui-main openclaw-router-outlet", "openclaw-router-outlet"],
    newScroll: [".new-session-page__scroll"],
    newDraft: [".new-session-page__draft"],
    newComposer: [".new-session-page__composer", ".new-session-page__draft"],
    welcome: [".agent-chat__welcome"],
    composerShell: [".agent-chat__composer-shell"],
    composerInput: [".agent-chat__input"],
    chatRoot: [".chat[data-chat-session-key]"],
    chatTitle: [".chat-pane__session-title-text"],
    chatRailTick: [".chat-position-rail__tick"],
    chatRowAssistant: [".chat-group.assistant[data-chat-row-key]"],
    chatRowAny: [".chat-group"],
    chatStreaming: [".chat-group--working, [data-chat-streaming=\"true\"]"],
    agentRunStreaming: ["[data-chat-row-key^=\"agent-run:\"][data-chat-streaming=\"true\"]"],
    chatBubbleText: [".chat-bubble .chat-text"],
    settingsSidebar: ["aside.settings-sidebar"],
    settingsNav: ["nav.settings-sidebar__nav"],
    settingsNavItem: [".settings-sidebar__item"],
    settingsNavLink: ["a.settings-sidebar__item[href]"],
    settingsNavAppearance: ["a.settings-sidebar__item[href=\"/settings/appearance\"]"],
    settingsNavNative: ["a.settings-sidebar__item, button.settings-sidebar__back, a[data-oc-evolution-native-link]"],
    settingsGroup: [".settings-sidebar__group"],
    settingsGroupLabel: [".settings-sidebar__group-label"],
    sidebarCard: ["openclaw-sidebar-agent-card", ".sidebar-agent-card"],
    sidebarCardMain: [".sidebar-agent-card__main"],
    sidebarCardName: [".sidebar-agent-card__name-text"],
    sidebarNameText: [".sidebar-agent-card__name-text .hover-marquee__text", ".sidebar-agent-card__name-text"],
    sidebarActive: [".sidebar-recent-session--active[data-session-key]", ".sidebar-recent-session--active"],
    sidebarActiveText: [".sidebar-recent-session--active .hover-marquee__text", ".sidebar-recent-session--active"],
    sidebarSessionKey: ["[data-session-key^='agent:']"],
    sidebarIdentity: [".sidebar-identity-card__name"],
    sidebarIdentityText: [".sidebar-identity-card__name .hover-marquee__text", ".sidebar-identity-card__name"],
    avatar: ["img.identity-avatar__image"],
    avatarAgent: [".identity-avatar--agent"],
    avatarEmoji: [".identity-avatar__text[data-avatar]"],
    avatarFallback: [".identity-avatar__fallback svg"],
    agentArcFace: [".agent-arc__face[data-agent-id]"]
  };
  // Anchors that must resolve on each route (reported by anchorSelfCheck()).
  var OC_ANCHOR_REQUIRED = {
    "new": ["appRoot", "newScroll", "newDraft", "welcome"],
    chat: ["appRoot", "chatRoot", "composerShell"],
    settings: ["appRoot", "settingsSidebar", "settingsNav"]
  };
  // <oc-anchors:end>
  var anchorState = { missed: [], fallbackUsed: {} };

  function anchorAll(name, root) {
    var list = OC_ANCHORS[name];
    if (!list) { recordAnchorMiss(name); return []; }
    var scope = root || document;
    for (var i = 0; i < list.length; i++) {
      var found = null;
      try { found = scope.querySelectorAll(list[i]); } catch (e) { found = null; }
      if (found && found.length) {
        if (i > 0) anchorState.fallbackUsed[name] = list[i];
        return Array.prototype.slice.call(found);
      }
    }
    recordAnchorMiss(name);
    return [];
  }

  function anchorEl(name, root) {
    return anchorAll(name, root)[0] || null;
  }

  function anchorClosest(el, name) {
    var list = OC_ANCHORS[name];
    if (!el || !list) return null;
    for (var i = 0; i < list.length; i++) {
      try {
        var hit = el.closest(list[i]);
        if (hit) {
          if (i > 0) anchorState.fallbackUsed[name] = list[i];
          return hit;
        }
      } catch (e) {}
    }
    recordAnchorMiss(name);
    return null;
  }

  function recordAnchorMiss(name) {
    if (anchorState.missed.indexOf(name) < 0) anchorState.missed.push(name);
  }

  function anchorSelfCheck() {
    var forced = HOST_OFFSCREEN;
    try { if (location.search.indexOf("ocAnchorCheck=1") >= 0) forced = true; } catch (e) {}
    if (!forced) return null;
    var path = location.pathname || "";
    var route = path === "/new" || path.indexOf("/new/") === 0 ? "new"
      : path.indexOf("/chat/") === 0 ? "chat"
      : path.indexOf("/settings") === 0 ? "settings" : "other";
    var required = OC_ANCHOR_REQUIRED[route] || [];
    var missing = [], found = {};
    for (var i = 0; i < required.length; i++) {
      var hit = !!anchorEl(required[i]);
      found[required[i]] = hit;
      if (!hit) missing.push(required[i]);
    }
    var fallback = {};
    for (var k in anchorState.fallbackUsed) {
      if (Object.prototype.hasOwnProperty.call(anchorState.fallbackUsed, k)) fallback[k] = anchorState.fallbackUsed[k];
    }
    return {
      ok: missing.length === 0,
      route: route,
      required: required,
      found: found,
      missing: missing,
      fallbackUsed: fallback
    };
  }

  function root() {
    return document.documentElement;
  }

  // ===== i18n (W7-048) =====
  // Locale priority: ?ocLocale= → localStorage["oc.locale"] → env OC_EVOLUTION_LOCALE
  // → navigator.language → zh. New UI strings must go through tr(key, vars).
  var LOCALE_ENV = "__OC_EVOLUTION_LOCALE__";
  var I18N = {"zh":{"greet.morning":"早上好","greet.noon":"中午好","greet.afternoon":"下午好","greet.evening":"晚上好","greet.friend":"朋友","greet.birthday":"生日快乐","set.greet.head":"主页问候","set.greet.desc":"设置 /new 主页大字问候语里的自定义称呼和生日；生日当天会显示「生日快乐，xxx」，优先于其他节日。称呼留空时自动使用 OpenClaw 侧栏中的用户名。","set.greet.name":"自定义称呼","set.greet.name.desc":"留空则自动识别当前 OpenClaw 用户名：{name}","set.greet.name.ph":"输入称呼（留空自动识别）","set.greet.birthday":"生日（月 / 日）","set.greet.birthday.desc":"只填月日；当天主页显示生日祝福（2 月 29 日在非闰年按 2 月 28 日）。","set.greet.month":"月","set.greet.day":"日","set.greet.birthday.set":"已设置生日：{m} 月 {d} 日","set.greet.birthday.unset":"尚未设置生日","set.greet.clear":"清除","uc.range.7":"7天","uc.range.30":"近30天","uc.range.all":"全部","uc.rangeLabel.7":"近 7 天","uc.rangeLabel.30":"近 30 天","uc.rangeLabel.all":"近一年","uc.loading":"加载中…","uc.nodata":"暂无数据","uc.empty":"暂无用量数据","uc.quota.loading":"加载额度中…","uc.quota.empty":"暂无额度数据（可在设置页导入）","uc.more":"+{n} 个提供商","uc.tail.active":"活跃 <b>{n}</b> 天","uc.tail.peak":"峰值 <b>{p}</b>","uc.lit.lead":"相当于","uc.lit.unit":"本","uc.lit.title":"《{t}》","uc.lit.tip":"{range}合计 {total} tokens ≈ {m} 本《{title}》；全书约 {len}{unit}（1 token ≈ 1 字/词，仅供一乐）","uc.lit.over":"超过 5 万","uc.left":"（剩余）","uc.reset":" · 重置 {m}/{d} {hh}:{mm}","uc.win.5h":"5h","uc.win.week":"周","uc.win.month":"月","set.quota.head":"用量与额度","set.quota.desc":"新建会话页的 Trace / Balance 用量卡：Trace 读取 OpenClaw 官方会话用量，Balance 读取官方 usage.status 额度；也可以导入自定义额度 JSON 作为补充。","set.quota.show":"显示用量卡","set.quota.show.desc":"关闭后新建会话页只保留智能体选择和输入框。","set.quota.accounts":"订阅账号（GPT / Gemini）","set.quota.accounts.default":"尚未登录。","set.quota.accounts.none":"尚未登录订阅账号：打开「模型」→ 添加账号 → 选 OpenAI（Sign in with ChatGPT）或 Google（Sign in with Google）。","set.quota.accounts.list":"已登录：{list}","set.quota.models":"打开模型设置","set.quota.opencode":"OpenCode Go","set.quota.opencode.default":"未配置 API Key。","set.quota.opencode.empty":"未配置：粘贴 OpenCode API Key（控制台 → API keys）即可读取 Go 订阅额度（5h / 周 / 月）。","set.quota.opencode.connected.env":"已连接（环境变量）：{detail}","set.quota.opencode.connected":"已连接：{detail}","set.quota.opencode.fail":"读取失败：{err}","set.quota.opencode.loading":"读取中…","set.quota.opencode.saved":"已保存 Key，正在读取…","set.quota.opencode.placeholder":"粘贴 OpenCode API Key","set.quota.opencode.placeholder.saved":"已保存（输入新 Key 可替换）","set.quota.save":"保存","set.quota.clear":"清除","set.quota.import":"导入额度","set.quota.import.default":"尚未导入。","set.quota.import.none":"尚未导入自定义额度。JSON 格式：{\"providers\":[{\"name\":\"DeepSeek\",\"percent\":80,\"detail\":\"¥12.30\"}]}","set.quota.import.ok":"已导入 {n} 项：{list}","set.quota.import.btn":"导入 JSON","set.quota.import.fail.json":"导入失败：不是有效的 JSON 文件","set.quota.import.fail.fields":"导入失败：JSON 里没有可用的 name / percent 字段","set.quota.opencode.err.401":"Key 无效","set.quota.opencode.err.403":"该 Key 没有 OpenCode Go 订阅","set.quota.opencode.err.fields":"返回里没有用量字段","set.quota.opencode.err.json":"返回不是有效 JSON","set.quota.opencode.err.host":"桌面宿主不支持该请求","set.quota.opencode.err.timeout":"请求超时","set.quota.list.sep":"、","set.quota.accounts.sep":"；","set.quota.account.fmt":"{name}（{note}）","uc.weekdays":"日,一,二,三,四,五,六","uc.months":"1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月","uc.svgweeks":"周一,周三,周五","set.lang.head":"界面语言","set.lang.title":"语言","set.lang.desc":"切换 OpenClawEvolution 扩展界面（用量卡、设置页各段）的语言；选择后刷新立即生效。「自动」跟随 OpenClaw 自身的界面语言。","set.lang.auto":"跟随 OpenClaw","set.lang.zh":"中文","set.lang.en":"English","set.lang.now":"当前：{lang}（{source}）","set.lang.name.zh":"中文","set.lang.name.en":"English","set.lang.src.url":"URL 参数","set.lang.src.settings":"设置页","set.lang.src.env":"环境变量 OC_EVOLUTION_LOCALE","set.lang.src.navigator":"跟随系统","set.lang.src.default":"默认","win.close":"关闭","win.min":"最小化","win.max":"最大化","win.restore":"还原","set.win.head":"窗口控件","set.win.desc":"按平台自动选择；也可以在这里强制预览另一套布局。","set.win.layout":"窗口按钮布局","set.win.layout.desc":"Windows：右上角三键；macOS：左上角红黄绿三灯。鼠标移到窗口最顶边时浮现，移开自动隐藏。","set.win.auto":"自动","set.splash.head":"启动页","set.splash.desc":"启动时显示上次使用的智能体头像和名字，下面只跟一条加载进度条。","set.splash.show":"显示启动页","set.splash.info.loading":"上次使用的智能体：读取中…","set.splash.info.named":"上次使用的智能体：{name}","set.splash.info.noavatar":"（暂无头像记录）","set.splash.info.none":"还没有记录：第一次启动会显示默认头像，之后记住实际使用的智能体。","set.splash.color":"配色","set.splash.color.desc":"跟随系统时会随 Windows 深色/浅色自动切换。","set.splash.auto":"跟随系统","set.splash.dark":"深色","set.splash.light":"浅色","set.splash.preview":"预览","set.splash.preview.desc":"在窗口里完整播放一次启动页。","set.splash.preview.btn":"播放预览","notify.body.done":"回复已完成","notify.test.title":"测试通知","notify.test.body":"桌面通知已开启：会话完成时会像微信一样提醒","notify.selftest.title":"桌面通知自检","notify.selftest.sample":"模拟完成回复","set.notify.head":"桌面通知","set.notify.desc":"会话完成回复时，像微信一样在 Windows 右下角弹出一条通知；点击通知会切回这个窗口。窗口在前台且正在看该会话时不打扰。","set.notify.session":"会话完成通知","set.notify.status.checking":"系统通知权限：检查中…","set.notify.status.on":"系统通知权限：已开启（Windows 允许本应用发送通知）","set.notify.status.off":"系统通知权限：已关闭（请在 Windows 设置 → 通知 中允许 OpenClaw Evolution）","set.notify.status.global":"系统通知权限：已被系统全局关闭（请在 Windows 设置 → 通知 中开启）","set.notify.status.policy":"系统通知权限：被策略禁用","set.notify.status.unknown":"系统通知权限：未知（{n}）","set.notify.test":"测试通知","set.notify.test.desc":"立即发送一条 Windows 通知，确认系统没有拦截。","set.notify.test.btn":"发送测试通知","set.theme.head":"主题","set.theme.desc":"OpenClawEvolution 预置的个人主题：墨白 Ink（Codex 风）、暖纸陶土 Clay（Claude 风）、天穹蓝 Antigravity（Google 风）。主题切换仍由「外观 → 主题」管理，这里是快捷入口。","set.theme.appearance":"外观主题","set.theme.current":"当前主题：{name}","set.theme.open":"打开主题设置","set.pixel.head":"像素小伙伴","set.pixel.desc":"输入框上方的像素小世界：渔夫在右侧垂钓，鱼缸里养着 15 种鱼，左边是烹饪桌和椰树小岛。点渔夫抛竿/收竿，点鱼缸把一条鱼放进锅里，点锅翻炒 3–7 次直到出锅。下面的开关即时生效，只影响这个客户端的新建会话页；打开「始终显示桌宠」后，会话页的会话栏上方也会出现。","set.pixel.fisher":"像素渔夫","set.pixel.fisher.desc":"坐在输入框右上角，点击抛竿、再点收竿。","set.pixel.tank":"鱼缸","set.pixel.tank.desc":"15 种鱼与缸底小生物；钓鱼才增加鱼，烹饪才减少。","set.pixel.cook":"烹饪桌","set.pixel.cook.desc":"小灶与平底锅，点击翻炒直到鱼熟。","set.pixel.palm":"椰树小岛","set.pixel.palm.desc":"输入框左侧的椰子树与小沙丘。","set.pixel.critters":"缸底小生物","set.pixel.critters.desc":"在缸内沙地爬行的螃蟹、蓝龙虾和小虾米。","set.pixel.always":"始终显示桌宠","set.pixel.always.desc":"在会话页的会话栏（输入框）上方也显示像素场景。装饰始终压在 /goal 面板与浮动菜单之下，不会遮挡它们的使用。","set.pixel.reset":"恢复默认","set.pixel.reset.desc":"清空本页所有个性化开关的覆盖值，回到环境变量 / 宿主默认。","set.pixel.reset.btn":"恢复默认","set.about.head":"关于本页","set.about.desc":"OpenClawEvolution 的所有扩展功能都集中在这一页；后续新增的窗口、通知、快捷操作等都会统一收录在这里。","set.about.version":"构建版本","set.about.running":"运行中","evo.subtitle":"这里集中管理 OpenClawEvolution 为这个桌面客户端做的全部扩展功能。以后新做的功能都会统一加在这一页。","set.quota.opencode.err.generic":"请求失败","uc.err.usage":"用量：","uc.err.quota":"额度：","set.lang.src.openclaw":"OpenClaw 界面语言"},"en":{"greet.morning":"Good morning","greet.noon":"Good afternoon","greet.afternoon":"Good afternoon","greet.evening":"Good evening","greet.friend":"there","greet.birthday":"Happy Birthday","set.greet.head":"Home greeting","set.greet.desc":"Customize the name and birthday used by the big greeting on the /new page. On the birthday it shows “Happy Birthday, …” and takes precedence over other holidays. Leave the name empty to use the OpenClaw sidebar user name.","set.greet.name":"Custom name","set.greet.name.desc":"Leave empty to use the current OpenClaw user name: {name}","set.greet.name.ph":"Enter a name (empty = auto)","set.greet.birthday":"Birthday (month / day)","set.greet.birthday.desc":"Month and day only; the birthday greeting appears that day (Feb 29 falls back to Feb 28 in non-leap years).","set.greet.month":"Month","set.greet.day":"Day","set.greet.birthday.set":"Birthday set: {m}/{d}","set.greet.birthday.unset":"No birthday set","set.greet.clear":"Clear","uc.range.7":"7d","uc.range.30":"30d","uc.range.all":"All","uc.rangeLabel.7":"last 7 days","uc.rangeLabel.30":"last 30 days","uc.rangeLabel.all":"last year","uc.loading":"Loading…","uc.nodata":"No data","uc.empty":"No usage yet","uc.quota.loading":"Loading quotas…","uc.quota.empty":"No quota data (import in Settings)","uc.more":"+{n} more","uc.tail.active":"Active <b>{n}</b> days","uc.tail.peak":"Peak <b>{p}</b>","uc.lit.lead":"equivalent to","uc.lit.unit":"copies of","uc.lit.title":"“{t}”","uc.lit.tip":"{range}: {total} tokens ≈ {m} copies of “{title}”; the book is about {len} {unit} (1 token ≈ 1 word, just for fun)","uc.lit.over":"over 50,000","uc.left":" left","uc.reset":" · resets {m}/{d} {hh}:{mm}","uc.win.5h":"5h","uc.win.week":"wk","uc.win.month":"mo","set.quota.head":"Usage & balance","set.quota.desc":"The Trace / Balance card on the new-session page: Trace reads OpenClaw's session usage, Balance reads official usage.status quotas; custom quota JSON can also be imported.","set.quota.show":"Show usage card","set.quota.show.desc":"When off, the new-session page shows only the agent picker and composer.","set.quota.accounts":"Subscription accounts (GPT / Gemini)","set.quota.accounts.default":"Not signed in.","set.quota.accounts.none":"No subscription accounts yet: open Models → Add account → choose OpenAI (Sign in with ChatGPT) or Google (Sign in with Google).","set.quota.accounts.list":"Signed in: {list}","set.quota.models":"Open model settings","set.quota.opencode":"OpenCode Go","set.quota.opencode.default":"No API key configured.","set.quota.opencode.empty":"Not configured: paste an OpenCode API key (Console → API keys) to read Go subscription usage (5h / weekly / monthly).","set.quota.opencode.connected.env":"Connected (env var): {detail}","set.quota.opencode.connected":"Connected: {detail}","set.quota.opencode.fail":"Failed: {err}","set.quota.opencode.loading":"Loading…","set.quota.opencode.saved":"Key saved, loading…","set.quota.opencode.placeholder":"Paste OpenCode API key","set.quota.opencode.placeholder.saved":"Saved (type a new key to replace)","set.quota.save":"Save","set.quota.clear":"Clear","set.quota.import":"Import quota","set.quota.import.default":"Nothing imported.","set.quota.import.none":"Nothing imported yet. JSON format: {\"providers\":[{\"name\":\"DeepSeek\",\"percent\":80,\"detail\":\"¥12.30\"}]}","set.quota.import.ok":"Imported {n}: {list}","set.quota.import.btn":"Import JSON","set.quota.import.fail.json":"Import failed: not a valid JSON file","set.quota.import.fail.fields":"Import failed: no usable name / percent fields in JSON","set.quota.opencode.err.401":"Invalid key","set.quota.opencode.err.403":"This key has no OpenCode Go subscription","set.quota.opencode.err.fields":"No usage fields in response","set.quota.opencode.err.json":"Response is not valid JSON","set.quota.opencode.err.host":"Desktop host does not support this request","set.quota.opencode.err.timeout":"Request timed out","set.quota.list.sep":", ","set.quota.accounts.sep":"; ","set.quota.account.fmt":"{name} ({note})","uc.weekdays":"Sun,Mon,Tue,Wed,Thu,Fri,Sat","uc.months":"Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec","uc.svgweeks":"Mon,Wed,Fri","set.lang.head":"Language","set.lang.title":"Language","set.lang.desc":"Language for OpenClawEvolution surfaces (usage card and all settings sections on this page); applies after reload. Auto follows the OpenClaw UI language.","set.lang.auto":"Follow OpenClaw","set.lang.zh":"中文","set.lang.en":"English","set.lang.now":"Current: {lang} ({source})","set.lang.name.zh":"Chinese","set.lang.name.en":"English","set.lang.src.url":"URL parameter","set.lang.src.settings":"settings page","set.lang.src.env":"OC_EVOLUTION_LOCALE env","set.lang.src.navigator":"system","set.lang.src.default":"default","win.close":"Close","win.min":"Minimize","win.max":"Maximize","win.restore":"Restore","set.win.head":"Window controls","set.win.desc":"Chosen automatically per platform; you can also force a preview of the other layout here.","set.win.layout":"Window button layout","set.win.layout.desc":"Windows: three buttons top-right; macOS: red/yellow/green dots top-left. Shows when the pointer reaches the top edge, hides when it leaves.","set.win.auto":"Auto","set.splash.head":"Splash screen","set.splash.desc":"Shows the last-used agent's avatar and name on launch, with a single loading bar below.","set.splash.show":"Show splash screen","set.splash.info.loading":"Last-used agent: loading…","set.splash.info.named":"Last-used agent: {name}","set.splash.info.noavatar":" (no avatar recorded)","set.splash.info.none":"No record yet: the first launch shows the default avatar; later launches remember the agent actually used.","set.splash.color":"Color","set.splash.color.desc":"Auto follows the Windows light/dark setting.","set.splash.auto":"Auto","set.splash.dark":"Dark","set.splash.light":"Light","set.splash.preview":"Preview","set.splash.preview.desc":"Play the full splash once in the window.","set.splash.preview.btn":"Play preview","notify.body.done":"Reply finished","notify.test.title":"Test notification","notify.test.body":"Desktop notifications are on: you'll be pinged like WeChat when a reply finishes","notify.selftest.title":"Desktop notification self-test","notify.selftest.sample":"Simulated finished reply","set.notify.head":"Desktop notifications","set.notify.desc":"When a session finishes a reply, show a WeChat-style notification at the bottom-right of Windows; clicking it brings this window back. Skipped while this window is in front on that session.","set.notify.session":"Notify when a reply finishes","set.notify.status.checking":"System notifications: checking…","set.notify.status.on":"System notifications: on (Windows allows this app to notify)","set.notify.status.off":"System notifications: off (allow OpenClaw Evolution in Windows Settings → Notifications)","set.notify.status.global":"System notifications: disabled globally (turn them on in Windows Settings → Notifications)","set.notify.status.policy":"System notifications: blocked by policy","set.notify.status.unknown":"System notifications: unknown ({n})","set.notify.test":"Test notification","set.notify.test.desc":"Send a Windows notification now to confirm nothing is blocking it.","set.notify.test.btn":"Send test notification","set.theme.head":"Themes","set.theme.desc":"OpenClawEvolution preset themes: Ink (Codex-style), Clay (Claude-style), Antigravity (Google-style). Theme switching still lives under Appearance → Theme; this is a shortcut.","set.theme.appearance":"Appearance theme","set.theme.current":"Current theme: {name}","set.theme.open":"Open theme settings","set.pixel.head":"Pixel companions","set.pixel.desc":"A tiny pixel world above the composer: the fisher casts from the right, the tank homes 15 fish species, and the cooking table and palm island sit to the left. Click the fisher to cast and reel, click the tank to drop a fish into the pan, then click the pan 3–7 times to cook it. The toggles below apply instantly and only affect the new-session page of this client; turn on “Always show companions” to show the scene above the composer on session pages too.","set.pixel.fisher":"Pixel fisher","set.pixel.fisher.desc":"Sits on the top-right corner of the composer; click to cast, click again to reel.","set.pixel.tank":"Fish tank","set.pixel.tank.desc":"15 fish species and tank-floor critters; fish only grow by catching and shrink by cooking.","set.pixel.cook":"Cooking table","set.pixel.cook.desc":"Stove and pan: click to cook until the fish is done.","set.pixel.palm":"Palm island","set.pixel.palm.desc":"The palm tree and sand dune on the left of the composer.","set.pixel.critters":"Tank critters","set.pixel.critters.desc":"Crab, blue lobster and shrimp patrolling the tank floor.","set.pixel.always":"Always show companions","set.pixel.always.desc":"Also show the pixel scene above the composer on session pages. The scene stays below the /goal panel and floating menus so they remain usable.","set.pixel.reset":"Reset to defaults","set.pixel.reset.desc":"Clear every personalization override from this page and fall back to the env / host defaults.","set.pixel.reset.btn":"Reset","set.about.head":"About this page","set.about.desc":"All OpenClawEvolution extensions live on this page; new window, notification and shortcut features will be collected here.","set.about.version":"Build","set.about.running":"Running","evo.subtitle":"All OpenClawEvolution extensions for this desktop client live here. New features will be added to this page.","set.quota.opencode.err.generic":"Request failed","uc.err.usage":"Usage: ","uc.err.quota":"Quota: ","set.lang.src.openclaw":"OpenClaw UI language"}};
  I18N.zh["set.close.head"] = "窗口行为";
  I18N.zh["set.close.desc"] = "右上角关闭按钮的行为。保留后台时程序缩到系统托盘（图标跟随当前智能体头像），点托盘图标恢复窗口，右键菜单可真正退出；关闭软件则结束整个程序。";
  I18N.zh["set.close.mode"] = "点关闭按钮时";
  I18N.zh["set.close.mode.desc"] = "退出：窗口关闭、进程结束。保留后台：窗口隐藏、网关连接与通知继续工作。";
  I18N.zh["set.close.exit"] = "关闭软件";
  I18N.zh["set.close.tray"] = "保留后台（系统托盘）";
  I18N.en["set.close.head"] = "Window behavior";
  I18N.en["set.close.desc"] = "What the top-right close button does. Keep in background hides the window to the system tray (the tray icon follows the current agent avatar); click the tray icon to restore the window, right-click it to really quit.";
  I18N.en["set.close.mode"] = "When pressing the close button";
  I18N.en["set.close.mode.desc"] = "Quit: the window closes and the process exits. Keep in background: the window hides while the gateway connection and notifications keep running.";
  I18N.en["set.close.exit"] = "Quit app";
  I18N.en["set.close.tray"] = "Keep in background (tray)";
  I18N.zh["set.theme.oc"] = "OCE 内置主题";
  I18N.zh["set.theme.oc.desc"] = "三套内置配色直接切换，不依赖网关主题文件：codex（墨白极简 · Codex 风）、claude（暖纸陶土 · Claude 风）、antigravity（天穹蓝 · Google Antigravity 风）。选「跟随 OpenClaw」恢复官方主题设置。";
  I18N.zh["set.theme.auto"] = "跟随 OpenClaw";
  I18N.en["set.theme.oc"] = "OCE built-in themes";
  I18N.en["set.theme.oc.desc"] = "Three built-in palettes that work without any gateway theme files: codex (ink monochrome, Codex-style), claude (warm paper clay, Claude-style), antigravity (sky blue, Google Antigravity-style). Pick Follow OpenClaw to go back to the stock theme setting.";
  I18N.en["set.theme.auto"] = "Follow OpenClaw";
  I18N.zh["set.update.head"] = "应用更新";
  I18N.zh["set.update.desc"] = "应用内检测新版本：可单独更新「数据包」（本地 Control UI 网页资源，立即生效），或更新整个客户端（下载新 exe 并自动重启替换）。更新源是本仓 GitHub Release（公开仓库）；清单必须带 Ed25519 签名并通过内置公钥验签，未签名或哈希不符一律拒绝。启动后会静默检查一次。";
  I18N.zh["set.update.current"] = "当前版本";
  I18N.zh["set.update.check"] = "检查更新";
  I18N.zh["set.update.checking"] = "检查中…";
  I18N.zh["set.update.upToDate"] = "已是最新版本";
  I18N.zh["set.update.available"] = "发现新版本";
  I18N.zh["set.update.data.btn"] = "更新数据包";
  I18N.zh["set.update.app.btn"] = "更新客户端并重启";
  I18N.zh["set.update.token"] = "访问令牌（GitHub）";
  I18N.zh["set.update.token.desc"] = "可选：仅访问私有 Release 或遇到匿名限流时填写（也可用环境变量 OC_EVOLUTION_UPDATE_TOKEN）。令牌用 Windows DPAPI 加密后存于本机 %APPDATA%\\OpenClawEvolution\\update.json。";
  I18N.zh["set.update.token.ph"] = "粘贴 GitHub 令牌（可留空）";
  I18N.zh["set.update.token.save"] = "保存令牌";
  I18N.zh["set.update.token.saved"] = "已保存令牌";
  I18N.zh["set.update.applying"] = "正在更新…";
  I18N.zh["set.update.done.data"] = "数据包已更新，正在刷新界面…";
  I18N.zh["set.update.done.app"] = "已下载新客户端，正在重启安装…";
  I18N.zh["set.update.failed"] = "更新失败：{err}";
  I18N.en["set.update.head"] = "App updates";
  I18N.en["set.update.desc"] = "Detect new versions from inside the app: update just the data pack (local Control UI web assets, applies instantly), or update the whole client (downloads the new exe and restarts itself to replace it). The feed is this public repository's GitHub Release; the manifest must carry a valid Ed25519 signature checked against the built-in key, and unsigned manifests or hash mismatches are rejected. A silent check runs after every launch.";
  I18N.en["set.update.current"] = "Current version";
  I18N.en["set.update.check"] = "Check for updates";
  I18N.en["set.update.checking"] = "Checking…";
  I18N.en["set.update.upToDate"] = "Up to date";
  I18N.en["set.update.available"] = "Update available";
  I18N.en["set.update.data.btn"] = "Update data pack";
  I18N.en["set.update.app.btn"] = "Update client and restart";
  I18N.en["set.update.token"] = "Access token (GitHub)";
  I18N.en["set.update.token.desc"] = "Optional: only needed for private Releases or anonymous rate limits (or set OC_EVOLUTION_UPDATE_TOKEN). Stored locally in %APPDATA%\\OpenClawEvolution\\update.json, encrypted with Windows DPAPI.";
  I18N.en["set.update.token.ph"] = "Paste a GitHub token (optional)";
  I18N.en["set.update.token.save"] = "Save token";
  I18N.en["set.update.token.saved"] = "Token saved";
  I18N.en["set.update.applying"] = "Updating…";
  I18N.en["set.update.done.data"] = "Data pack updated, reloading the UI…";
  I18N.en["set.update.done.app"] = "New client downloaded, restarting to install…";
  I18N.en["set.update.failed"] = "Update failed: {err}";
  I18N.zh["set.fx.head"] = "光效与动效";
  I18N.zh["set.fx.desc"] = "为 OCE 界面加一层轻量的光效与微交互：输入框聚焦光晕、按钮悬停发光、主题色环境光，以及按钮按压、开关回弹、侧栏滑动等反馈。开关即时生效；系统开启「减少动态效果」时动画自动关闭。";
  I18N.zh["set.fx.glow"] = "主题光效";
  I18N.zh["set.fx.glow.desc"] = "输入框聚焦时的外发光、发送 / 主按钮悬停光晕、选中项与开关的 accent 光边。";
  I18N.zh["set.fx.ambient"] = "环境光晕";
  I18N.zh["set.fx.ambient.desc"] = "主背景上的熔岩灯式主题色光球：几团大而柔和的模糊光晕铺在背后，深浅主题自动适配，不影响正文读取。";
  I18N.zh["set.fx.lava"] = "动态背景（熔岩灯）";
  I18N.zh["set.fx.lava.desc"] = "让主题色光球像熔岩灯一样缓慢漂移、聚散；关闭后光球停在原地。需开启环境光晕；系统「减少动态效果」下不播放。";
  I18N.zh["set.fx.motion"] = "微交互动画";
  I18N.zh["set.fx.motion.desc"] = "按钮悬停上浮 / 按下回缩、开关拨动回弹、侧栏会话悬停滑动等细小过渡反馈。";
  I18N.zh["set.fx.reset"] = "恢复默认";
  I18N.zh["set.fx.reset.desc"] = "清空本段开关的覆盖值，恢复为默认（光效、环境光、微交互全开）。";
  I18N.zh["set.fx.reset.btn"] = "恢复默认";
  I18N.en["set.fx.head"] = "Glow & motion";
  I18N.en["set.fx.desc"] = "A light layer of glow and micro-interactions for the OCE UI: composer focus halo, button hover glow, theme-colored ambient light, plus press / hover feedback, toggle spring and sidebar slide. Switches apply instantly; motion turns off automatically when the system asks for reduced motion.";
  I18N.en["set.fx.glow"] = "Accent glow";
  I18N.en["set.fx.glow.desc"] = "Outer glow on the focused composer, hover glow on send / primary buttons, accent glow on selected items and switches.";
  I18N.en["set.fx.ambient"] = "Ambient light";
  I18N.en["set.fx.ambient.desc"] = "Lava-lamp style theme-colored light blobs behind the page: a few large, soft, blurred glows that adapt to dark and light themes and stay clear of body text.";
  I18N.en["set.fx.lava"] = "Animated background (lava lamp)";
  I18N.en["set.fx.lava.desc"] = "Let the theme-colored blobs drift, merge and separate like a lava lamp; when off they stay still. Requires Ambient light; paused under reduced motion.";
  I18N.en["set.fx.motion"] = "Micro-interactions";
  I18N.en["set.fx.motion.desc"] = "Button hover lift / press squish, toggle spring, sidebar row hover slide and other small transition feedback.";
  I18N.en["set.fx.reset"] = "Reset to defaults";
  I18N.en["set.fx.reset.desc"] = "Clear overrides from this section and restore defaults (glow, ambient light and micro-interactions all on).";
  I18N.en["set.fx.reset.btn"] = "Reset";
  I18N.zh["pv.pixel.off"] = "当前页面没有显示这个像素组件，先打开对应开关。";
  I18N.zh["pv.glow.note"] = "用的是界面自身的发光规则，实际效果如下。";
  I18N.zh["pv.motion.btn"] = "悬停 / 按下试试";
  I18N.zh["pv.motion.note"] = "把鼠标移上来：按钮会上浮、按下回缩，开关也会回弹。";
  I18N.zh["pv.theme.greet"] = "晚上好，未华。今天想聊点什么？";
  I18N.zh["pv.theme.card"] = "新的会话 · 今日待办 3 项";
  I18N.zh["pv.theme.send"] = "发送";
  I18N.zh["pv.theme.cancel"] = "取消";
  I18N.zh["pv.window.note"] = "仅示意顶栏按钮位置，实际窗口无边框。";
  I18N.en["pv.pixel.off"] = "This pixel component is not shown on this page; turn its switch on first.";
  I18N.en["pv.glow.note"] = "Uses the app's own glow rules — live preview below.";
  I18N.en["pv.motion.btn"] = "Hover / press me";
  I18N.en["pv.motion.note"] = "Move the pointer in: buttons lift and squish, the switch springs.";
  I18N.en["pv.theme.greet"] = "Good evening. What shall we work on?";
  I18N.en["pv.theme.card"] = "New session · 3 todos today";
  I18N.en["pv.theme.send"] = "Send";
  I18N.en["pv.theme.cancel"] = "Cancel";
  I18N.en["pv.window.note"] = "Only illustrates the controls position; the real window is frameless.";
  var localeState = { tag: "zh", source: "default" };

  function normalizeLocale(value) {
    var v = String(value || "").toLowerCase();
    if (v.indexOf("zh") === 0) return "zh";
    if (v.indexOf("en") === 0) return "en";
    return "";
  }

  // The Control UI publishes its active locale on <html lang> and updates it
  // when the user changes OpenClaw's language (Appearance → Language).
  function openclawLang() {
    try { return normalizeLocale(document.documentElement.getAttribute("lang")); } catch (e) { return ""; }
  }

  function detectLocale() {
    var v = "";
    try { v = normalizeLocale(new URLSearchParams(location.search).get("ocLocale")); } catch (e) {}
    if (v) return { tag: v, source: "url" };
    try { v = normalizeLocale(localStorage.getItem("oc.locale")); } catch (e) {}
    if (v) return { tag: v, source: "settings" };
    v = normalizeLocale(LOCALE_ENV);
    if (v) return { tag: v, source: "env" };
    v = openclawLang();
    if (v) return { tag: v, source: "openclaw" };
    v = normalizeLocale(navigator && navigator.language);
    if (v) return { tag: v, source: "navigator" };
    return { tag: "zh", source: "default" };
  }

  function refreshLocale() {
    localeState = detectLocale();
    state.locale = localeState.tag;
    state.localeSource = localeState.source;
    return localeState;
  }
  refreshLocale();
  state.setLocale = function (value) {
    var v = normalizeLocale(value);
    try {
      if (v) localStorage.setItem("oc.locale", v);
      else localStorage.removeItem("oc.locale");
    } catch (e) {}
    refreshLocale();
    return state.locale;
  };

  function tr(key, vars) {
    var dict = I18N[localeState.tag] || I18N.zh;
    var s = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : I18N.zh[key];
    if (s == null) s = key;
    if (!vars) return s;
    for (var k in vars) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) s = s.split("{" + k + "}").join(String(vars[k]));
    }
    return s;
  }
  try {
    root().setAttribute("data-oc-evolution-ui", REVISION);
    root().setAttribute("data-oc-evolution-baseline", "local-webui-dist");
  } catch (e) {}

  var webview = window.chrome && window.chrome.webview;
  function post(message) {
    if (!webview || typeof webview.postMessage !== "function") return false;
    try {
      webview.postMessage(JSON.stringify(message));
      return true;
    } catch (e) {
      return false;
    }
  }

  // Control UI's native drag hooks look for the WKWebView host bridge.
  // Shim the one message they use so header drags reach our Rust host too.
  try {
    window.webkit = window.webkit || {};
    window.webkit.messageHandlers = window.webkit.messageHandlers || {};
    if (!window.webkit.messageHandlers.openclawWindowDrag) {
      window.webkit.messageHandlers.openclawWindowDrag = {
        postMessage: function (message) {
          if (message && message.type === "window-drag") post({ type: "window-drag" });
        }
      };
    }
  } catch (e) {}

  // ===== Audio-reactive chat position rail (W7-049) =====
  // The host posts {type:"audio-level", level, low, db} at ~30 Hz while the
  // OCE window is focused, or visible and mostly unoccluded. The overlay only
  // multiplies the stock history tick widths (same width property and hover
  // transition the stock rail already uses). Raw audio stays in the host; the
  // page receives one loudness number.
  var audioRail = {
    active: false, reason: "", level: 0, low: 0, db: -90, messages: 0,
    applied: 0, maxGain: 1, minGain: 1, ticks: 0, scaled: 0, on: false,
    sim: false, simTimer: 0, lastAt: 0
  };
  function audioMotionReduced() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
    catch (e) { return false; }
  }
  function ensureAudioRailStyle() {
    if (document.getElementById("oc-audio-rail-style")) return;
    var st = document.createElement("style");
    st.id = "oc-audio-rail-style";
    // Same width property + stock transition the hover state already uses:
    // every tick keeps its stock base width (8px, or 12/16/24/32px near the
    // pointer) and multiplies it by the audio gain, clamped inside the 44px
    // track. No extra element and no transform layers -> identical raster.
    st.textContent =
      "html[data-oc-audio='on'] .chat-position-rail__tick{" +
      "width:min(36px,calc(var(--chat-position-tick-width,8px)*var(--oc-audio-gain,1)));}";
    (document.head || document.documentElement).appendChild(st);
  }
  var audioRailObserver = null;
  var audioReapplyTimer = 0;
  function stopAudioRailObserver() {
    if (audioRailObserver) {
      try { audioRailObserver.disconnect(); } catch (e) {}
      audioRailObserver = null;
    }
    if (audioReapplyTimer) {
      clearTimeout(audioReapplyTimer);
      audioReapplyTimer = 0;
    }
  }
  function startAudioRailObserver() {
    if (audioRailObserver) return;
    try {
      audioRailObserver = new MutationObserver(function () {
        if (!audioRail.on || audioRail.sim || audioReapplyTimer) return;
        // New/reused rail rows come back without inline gains; re-apply the
        // last frame so rebuilt ticks never flash back to their short base.
        audioReapplyTimer = setTimeout(function () {
          audioReapplyTimer = 0;
          if (audioRail.on) applyAudioFrame(audioRail.level, audioRail.low, performance.now());
        }, 24);
      });
      audioRailObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }
  function audioResetRail() {
    stopAudioRailObserver();
    try {
      var ticks = anchorAll("chatRailTick");
      for (var i = 0; i < ticks.length; i++) ticks[i].style.removeProperty("--oc-audio-gain");
    } catch (e) {}
    try { root().removeAttribute("data-oc-audio"); } catch (e2) {}
    audioRail.on = false;
    audioRail.scaled = 0;
  }
  function audioWeight(i, n) {
    var x = Math.imul((i + 1) * 374761393 + n * 668265263, 1274126177) >>> 0;
    x = (x ^ (x >>> 13)) >>> 0;
    return (x % 1000) / 1000;
  }
  function applyAudioFrame(level, low, nowMs) {
    level = +level || 0;
    low = +low || 0;
    audioRail.level = level;
    audioRail.low = low;
    audioRail.lastAt = nowMs;
    if (audioMotionReduced()) { audioResetRail(); return; }
    var ticks = anchorAll("chatRailTick");
    audioRail.ticks = ticks.length;
    if (!ticks.length) return;
    if (level < 0.004 && low < 0.004) {
      if (audioRail.on) audioResetRail();
      return;
    }
    ensureAudioRailStyle();
    if (!audioRail.on) {
      root().setAttribute("data-oc-audio", "on");
      audioRail.on = true;
      startAudioRailObserver();
    }
    var t = nowMs / 1000;
    var n = ticks.length;
    var scaled = 0;
    for (var i = 0; i < n; i++) {
      var tick = ticks[i];
      var weight = 0.35 + 0.65 * audioWeight(i, n);
      var wave = 0.55 + 0.45 * Math.sin(t * 2.35 - i * 0.52);
      var g = 1 + level * (0.55 + 2.9 * weight * wave) +
        low * 1.15 * weight * (0.6 + 0.4 * Math.sin(t * 3.6 - i * 0.31));
      if (g < 1.03) {
        if (tick.style.getPropertyValue("--oc-audio-gain")) tick.style.removeProperty("--oc-audio-gain");
        continue;
      }
      tick.style.setProperty("--oc-audio-gain", g.toFixed(3));
      scaled += 1;
      if (g > audioRail.maxGain) audioRail.maxGain = g;
      if (g < audioRail.minGain) audioRail.minGain = g;
    }
    audioRail.scaled = scaled;
    audioRail.applied += 1;
  }
  function audioSnapshot() {
    var ticks = anchorAll("chatRailTick");
    var scaled = 0, maxW = 0, minW = 0;
    for (var i = 0; i < ticks.length; i++) {
      var tk = ticks[i];
      if (tk.style.getPropertyValue("--oc-audio-gain")) scaled += 1;
      var w = tk.getBoundingClientRect().width;
      if (w > maxW) maxW = w;
      if (w > 0 && (!minW || w < minW)) minW = w;
    }
    return {
      active: audioRail.active, reason: audioRail.reason,
      source: audioRail.sim ? "sim" : "host",
      messages: audioRail.messages, applied: audioRail.applied,
      ticks: ticks.length, scaled: scaled,
      level: Math.round(audioRail.level * 1000) / 1000,
      maxGain: Math.round(audioRail.maxGain * 100) / 100,
      maxWidth: Math.round(maxW * 10) / 10,
      minWidth: Math.round(minW * 10) / 10,
      on: audioRail.on,
      dataAttr: root().getAttribute("data-oc-audio") || ""
    };
  }
  function startAudioSim() {
    if (audioRail.simTimer) return;
    audioRail.sim = true;
    audioRail.simTimer = setInterval(function () {
      var t = performance.now() / 1000;
      var level = 0.34 + 0.30 * Math.abs(Math.sin(t * 1.9)) + 0.16 * Math.abs(Math.sin(t * 4.7));
      var low = 0.30 + 0.48 * Math.abs(Math.sin(t * 1.15));
      audioRail.messages += 1;
      applyAudioFrame(Math.min(1, level), Math.min(1, low), performance.now());
    }, 33);
  }
  function setupAudioRail() {
    ensureAudioRailStyle();
    var sim = "";
    try { sim = new URLSearchParams(location.search).get("ocAudioSim") || ""; } catch (e) {}
    if (sim === "1" || AUDIO_SIM) startAudioSim();
  }

  function onMessage(event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch (e) {
        return;
      }
    }
    if (!data) return;
    if (data.type === "update-result" || data.type === "update-apply-result") {
      try { onUpdateMessage(data); } catch (e) {}
      return;
    }
    if (data.type === "usage-cache") {
      try {
        if (applyUsageCache(data.data)) {
          if (usageState.mounted) usageState.cacheUsedAtMount = true;
          renderUsageCard();
        }
      } catch (e) {}
      return;
    }
    if (data.type === "audio-state") {
      audioRail.active = !!data.active;
      audioRail.reason = String(data.reason || "");
      if (!audioRail.active && !audioRail.sim) audioResetRail();
      return;
    }
    if (data.type === "audio-level") {
      audioRail.messages += 1;
      audioRail.db = +data.db || 0;
      applyAudioFrame(+data.level || 0, +data.low || 0, performance.now());
      return;
    }
    if (data.type === "window-state") {
      state.windowMaximized = !!data.maximized;
      if (typeof data.focused === "boolean") state.windowFocused = data.focused;
      updateMaxButton();
      return;
    }
    if (data.type === "opencode-usage") {
      onOpencodeUsageResult(data);
      return;
    }
    if (data.type === "notify-status") {
      notifyState.hostSetting = typeof data.setting === "number" ? data.setting : null;
      notifyState.hostAumid = String(data.aumid || "");
      state.notify = notifySnapshot();
      syncNotifySetting();
      return;
    }
    if (data.type !== "pong") return;
    state.pong = data;
    if (data.closeMode === "tray" || data.closeMode === "exit") {
      state.closeModeHost = data.closeMode;
      try { syncCloseBehaviorSetting(); } catch (e) {}
    }
    state.bridgeReady = true;
    setTimeout(reportAuthState, 800);
    try {
      root().setAttribute("data-oc-evolution-bridge", "pong");
      root().setAttribute("data-oc-evolution-host-version", String(data.hostVersion || ""));
    } catch (e) {}
  }
  if (webview && typeof webview.addEventListener === "function") {
    webview.addEventListener("message", onMessage);
  }

  function ping() {
    state.pingSent += 1;
    return post({
      type: "ping",
      requestId: "ping-" + state.pingSent,
      pathname: location.pathname,
      title: document.title
    });
  }

  function excerpt() {
    try {
      return (document.body && document.body.innerText ? document.body.innerText : "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 700);
    } catch (e) {
      return "";
    }
  }

  // Offscreen-only check: verify the user-bubble surface rules resolve for both
  // personal themes in light and dark (probe element, then restore root attrs).
  function themeBubbleSelfCheck() {
    if (!HOST_OFFSCREEN) return null;
    var rootEl = document.documentElement;
    var prev = {
      id: rootEl.getAttribute("data-theme-id"),
      mode: rootEl.getAttribute("data-theme-mode"),
      theme: rootEl.getAttribute("data-theme")
    };
    var out = { style: !!document.getElementById("oc-theme-bubbles-style"), cases: {} };
    var probe = document.createElement("div");
    probe.className = "chat-group user";
    probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;";
    var bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    bubble.textContent = "probe";
    probe.appendChild(bubble);
    (document.body || rootEl).appendChild(probe);
    var cases = [
      ["ink-mono-light", "user/ink-mono", "light", "custom-light"],
      ["ink-mono-dark", "user/ink-mono", "dark", "custom"],
      ["claude-clay-light", "user/claude-clay", "light", "custom-light"],
      ["claude-clay-dark", "user/claude-clay", "dark", "custom"],
      ["antigravity-light", "user/antigravity", "light", "custom-light"],
      ["antigravity-dark", "user/antigravity", "dark", "custom"]
    ];
    try {
      for (var i = 0; i < cases.length; i++) {
        rootEl.setAttribute("data-theme-id", cases[i][1]);
        rootEl.setAttribute("data-theme-mode", cases[i][2]);
        rootEl.setAttribute("data-theme", cases[i][3]);
        var cs = window.getComputedStyle(bubble);
        out.cases[cases[i][0]] = {
          surface: cs.getPropertyValue("--chat-participant-surface").trim(),
          bg: cs.backgroundColor,
          radius: cs.borderRadius
        };
      }
    } catch (e) {
      out.error = String(e);
    }
    try { probe.remove(); } catch (e) {}
    if (prev.id !== null) rootEl.setAttribute("data-theme-id", prev.id);
    else rootEl.removeAttribute("data-theme-id");
    if (prev.mode !== null) rootEl.setAttribute("data-theme-mode", prev.mode);
    else rootEl.removeAttribute("data-theme-mode");
    if (prev.theme !== null) rootEl.setAttribute("data-theme", prev.theme);
    else rootEl.removeAttribute("data-theme");
    return out;
  }

  // Offscreen-only: verify theme code-container surfaces + syntax tokens for
  // both personal themes in light and dark (probe element, attrs restored).
  function themeCodeSelfCheck() {
    if (!HOST_OFFSCREEN) return null;
    var rootEl = document.documentElement;
    var prev = {
      id: rootEl.getAttribute("data-theme-id"),
      mode: rootEl.getAttribute("data-theme-mode"),
      theme: rootEl.getAttribute("data-theme")
    };
    var out = { style: !!document.getElementById("oc-theme-code-style"), selectionStyle: !!document.getElementById("oc-theme-selection-style"), cases: {} };
    var probe = document.createElement("div");
    probe.className = "chat-text";
    probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;width:320px;";
    probe.innerHTML = '<p><code class="oc-probe-inline">x</code></p>' +
      '<div class="code-block-wrapper"><div class="code-block-header"><span class="code-block-lang">bash</span></div><div class="code-block-viewport"><pre><code class="hljs language-bash"><span class="hljs-keyword">echo</span> <span class="hljs-string">"hi"</span> <span class="hljs-number">1</span> <span class="hljs-comment"># c</span></code></pre></div></div>' +
      '<div class="code-block-wrapper math-tex-codeblock"><div class="code-block-viewport"><span class="math-tex-display">x</span></div></div>' +
      '<p><span class="math-tex-inline math-tex-inline--display"><span class="katex-display">x</span></span></p>' +
      '<p><a class="oc-probe-url" href="#">url</a> <a class="markdown-session-link" href="#">chip</a></p>';
    (document.body || rootEl).appendChild(probe);
    var cases = [
      ["ink-mono-light", "user/ink-mono", "light", "custom-light"],
      ["ink-mono-dark", "user/ink-mono", "dark", "custom"],
      ["claude-clay-light", "user/claude-clay", "light", "custom-light"],
      ["claude-clay-dark", "user/claude-clay", "dark", "custom"],
      ["antigravity-light", "user/antigravity", "light", "custom-light"],
      ["antigravity-dark", "user/antigravity", "dark", "custom"]
    ];
    try {
      for (var i = 0; i < cases.length; i++) {
        rootEl.setAttribute("data-theme-id", cases[i][1]);
        rootEl.setAttribute("data-theme-mode", cases[i][2]);
        rootEl.setAttribute("data-theme", cases[i][3]);
        var cs = function (sel) { return window.getComputedStyle(probe.querySelector(sel)); };
        out.cases[cases[i][0]] = {
          inlineBg: cs(".oc-probe-inline").backgroundColor,
          blockBg: cs(".code-block-wrapper").backgroundColor,
          blockBorder: cs(".code-block-wrapper").borderTopColor,
          blockText: cs(".code-block-wrapper pre code.hljs").color,
          lang: cs(".code-block-lang").color,
          keyword: cs(".hljs-keyword").color,
          string: cs(".hljs-string").color,
          number: cs(".hljs-number").color,
          comment: cs(".hljs-comment").color,
          url: cs(".oc-probe-url").color,
          chipBg: cs(".markdown-session-link").backgroundColor,
          chipColor: cs(".markdown-session-link").color,
          mathBg: cs(".math-tex-codeblock").backgroundColor,
          mathBorder: cs(".math-tex-codeblock").borderTopColor,
          mathRawBg: cs(".math-tex-inline--display").backgroundColor,
          mathRawBorder: cs(".math-tex-inline--display").borderTopColor,
          mathRawRadius: cs(".math-tex-inline--display").borderTopLeftRadius,
          selectionBg: window.getComputedStyle(rootEl).getPropertyValue("--selection-bg").trim(),
          selectionFg: window.getComputedStyle(rootEl).getPropertyValue("--selection-fg").trim()
        };
      }
    } catch (e) {
      out.error = String(e);
    }
    try { probe.remove(); } catch (e) {}
    if (prev.id !== null) rootEl.setAttribute("data-theme-id", prev.id); else rootEl.removeAttribute("data-theme-id");
    if (prev.mode !== null) rootEl.setAttribute("data-theme-mode", prev.mode); else rootEl.removeAttribute("data-theme-mode");
    if (prev.theme !== null) rootEl.setAttribute("data-theme", prev.theme); else rootEl.removeAttribute("data-theme");
    return out;
  }

  function sendSelftest() {
    var app = anchorEl("appRoot");
    post({
      type: "selftest",
      revision: REVISION,
      title: document.title,
      origin: location.origin,
      pathname: location.pathname,
      hasOpenclawApp: !!app,
      appChildCount: app ? app.childElementCount : 0,
      hasBootShell: !!document.getElementById("openclaw-boot-shell"),
      hasMountFallback: !!document.getElementById("openclaw-mount-fallback"),
      theme: root().getAttribute("data-theme"),
      themeMode: root().getAttribute("data-theme-mode"),
      windowChrome: chromeSnapshot(),
      chromeSelfCheck: state.chromeSelfCheck,
      settingSelfCheck: state.settingSelfCheck,
      previewCheck: state.previewCheck || null,
      themeBubbleSelfCheck: themeBubbleSelfCheck(),
      themeCodeSelfCheck: themeCodeSelfCheck(),
      windowIcon: iconSnapshot(),
      notify: notifySnapshot(),
      notifySelfCheck: notifySelfCheck(),
      evolutionSelfCheck: evolutionSelfCheck(),
      splash: splashSnapshot(),
      usage: usageSnapshot(),
      sockets: ocSocketSnapshot(),
      locale: { tag: localeState.tag, source: localeState.source, html: openclawLang(), saved: savedLocalePref() },
      fisher: fisherSnapshot(),
      fisherAnim: fisherState.animCheck || null,
      tank: tankSnapshot(),
      cook: cookSnapshot(),
      palm: palmSnapshot(),
      pixel: pixelSnapshot(),
      pixelMenuCheck: state.pixelMenuCheck || null,
      pixelPickCheck: state.pixelPickCheck || null,
      pixelTrackCheck: state.pixelTrackCheck || null,
      emojiIconCheck: state.emojiIconCheck || null,
      agentSwitchCheck: state.agentSwitchCheck || null,
      sidebarMenuCheck: state.sidebarMenuCheck || null,
      sidebarMenuPickCheck: state.sidebarMenuPickCheck || null,
      anchors: anchorSelfCheck(),
      perfProbe: state.perfProbe || null,
      navTiming: (function () {
        try {
          var n = performance.getEntriesByType("navigation")[0];
          if (!n) return null;
          return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), responseEnd: Math.round(n.responseEnd), domInteractive: Math.round(n.domInteractive) };
        } catch (e) { return null; }
      })(),
      game: gameSnapshot(),
      audioRail: audioSnapshot(),
      splashPreviewCheck: state.splashPreviewCheck || null,
      bodyText: excerpt(),
      marker: {
        revision: state.revision,
        baseline: state.baseline,
        host: state.host,
        bridge: state.bridge,
        pingSent: state.pingSent,
        bridgeReady: state.bridgeReady,
        pong: state.pong
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio
      }
    });
  }

  function isInteractiveTarget(target) {
    if (!target || !target.closest) return false;
    if (target.id === "oc-window-controls" || target.closest("#oc-window-controls")) return true;
    return !!target.closest(
      "button,a,input,select,textarea,label,summary,[role='button'],[role='tab'],[role='menu'],[role^='menuitem'],[contenteditable]"
    );
  }

  // ---- Window controls: two layouts (Windows / macOS), platform auto + override ----
  var chrome = {
    platform: "other",
    layout: "windows",
    source: "platform",
    revealed: false,
    forcedLayout: "",
    host: null,
    shadow: null,
    blurHost: null,
    hot: null,
    hotSide: null,
    panel: null,
    catch: null,
    hideTimer: null
  };

  var WINDOW_ICONS = {
    min: '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.5h11" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>',
    max: '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.75" y="2.75" width="10.5" height="10.5" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>',
    restore: '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.25 5.25V2.75h8v8h-2.5" fill="none" stroke="currentColor" stroke-width="1.25"/><rect x="2.75" y="5.25" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>',
    close: '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>'
  };

  var CHROME_CSS = [
    ":host{all:initial}",
    ".hot{position:absolute;top:0;height:6px;pointer-events:auto;background:transparent;z-index:2}",
    ".hot--windows{right:0;width:184px}",
    ".hot--mac{left:0;width:104px}",
    ".hot-side{position:absolute;top:0;pointer-events:auto;background:transparent;z-index:2}",
    ".hot-side--windows{right:0;width:6px;height:184px}",
    ".hot-side--mac{left:0;width:6px;height:104px}",
    ".catch{position:absolute;top:0;pointer-events:none;z-index:1;background:transparent}",
    ".catch--windows{right:0;width:200px;height:60px;clip-path:none}",
    ".catch--mac{left:0;width:106px;height:48px;clip-path:none}",
    ".catch.active{pointer-events:auto}",
    ".panel{position:absolute;top:0;display:flex;align-items:center;z-index:3;margin:0;padding:8px 10px;box-sizing:border-box;",
    "background:transparent;border:0;box-shadow:none;visibility:hidden;pointer-events:none;transition:visibility 0s linear .24s}",
    ".panel.revealed{visibility:visible;pointer-events:auto;transition:visibility 0s}",
    ".panel--mac{--oc-dx:-9px;left:0;height:auto;gap:9px;padding:9px 11px}",
    ".panel--windows{right:0;height:auto;gap:4px}",
    ".panel button{position:relative;z-index:1;opacity:0;filter:blur(8px);transform:translate(var(--oc-dx,9px),-7px);transition:opacity .13s ease,filter .19s cubic-bezier(.2,.8,.2,1),transform .19s cubic-bezier(.2,.8,.2,1),background .12s ease,color .12s ease}",
    ".panel.revealed button{opacity:1;filter:blur(0);transform:none}",
    ".panel--windows button{appearance:none;border:0;margin:0;padding:0;width:44px;height:28px;border-radius:6px;display:grid;place-items:center;background:transparent;color:var(--text-strong,var(--text,#e6e6e6));cursor:default;font:inherit}",
    ".panel--windows button:hover{background:color-mix(in srgb,var(--text,#ffffff) 12%,transparent)}",
    ".panel--windows button:active{background:color-mix(in srgb,var(--text,#ffffff) 20%,transparent)}",
    ".panel--windows button.close:hover{background:#c42b1c;color:#fff}",
    ".panel--windows button.close:active{background:#b3261a;color:#fff}",
    ".panel--windows button svg{width:12px;height:12px;display:block;shape-rendering:geometricPrecision}",
    ".panel--mac .mac-dot{appearance:none;border:0;margin:0;padding:0;width:13px;height:13px;border-radius:50%;display:grid;place-items:center;cursor:default;color:rgba(45,12,0,.70);box-shadow:inset 0 0 0 .5px rgba(0,0,0,.26),inset 0 1px 0 rgba(255,255,255,.32),0 .5px 1px rgba(0,0,0,.14);transition:filter .12s ease,transform .1s ease}",
    ".panel--mac .mac-dot .glyph{display:block;width:9px;height:9px;margin:auto;opacity:1;transition:opacity .1s ease}",
    ".panel--mac .mac-close .glyph{transform:translate(var(--oc-mac-glyph-nudge,0px),var(--oc-mac-glyph-nudge,0px))}",
    ".panel--mac .mac-max .glyph{transform:translate(var(--oc-mac-glyph-nudge,0px),0px)}",
    ".panel--mac .mac-close{background:linear-gradient(180deg,#ff7a72 0%,#ff5f57 48%,#e8483f 100%)}",
    ".panel--mac .mac-min{background:linear-gradient(180deg,#ffd45a 0%,#febc2e 48%,#eeaa1c 100%)}",
    ".panel--mac .mac-max{background:linear-gradient(180deg,#3fdd55 0%,#28c840 48%,#1cb131 100%)}",
    ".panel--mac .mac-dot:hover{filter:brightness(1.04) saturate(1.03)}",
    ".panel--mac .mac-dot:active{transform:scale(.94);filter:brightness(.94)}",
    "button:focus-visible{outline:2px solid var(--accent,#3b82f6);outline-offset:2px}"
  ].join("\n");

  function detectPlatform() {
    try {
      if (navigator.userAgentData && navigator.userAgentData.platform) {
        return String(navigator.userAgentData.platform).toLowerCase();
      }
    } catch (e) {}
    var raw = String(navigator.platform || navigator.userAgent || "").toLowerCase();
    if (raw.indexOf("mac") !== -1) return "mac";
    if (raw.indexOf("win") !== -1) return "windows";
    return "other";
  }

  function queryLayoutOverride() {
    try {
      var params = new URLSearchParams(location.search);
      var value = params.get("ocLayout") || params.get("oc-layout");
      if (value === "auto" || value === "windows" || value === "mac") return value;
    } catch (e) {}
    return "";
  }

  function storedLayoutOverride() {
    try {
      var value = localStorage.getItem("oc.windowLayout");
      if (value === "auto" || value === "windows" || value === "mac") return value;
    } catch (e) {}
    return "";
  }

  function resolveWindowLayout() {
    var platform = detectPlatform();
    if (chrome.forcedLayout === "windows" || chrome.forcedLayout === "mac") {
      return { platform: platform, layout: chrome.forcedLayout, source: "manual" };
    }
    var q = queryLayoutOverride();
    if (q === "windows" || q === "mac") return { platform: platform, layout: q, source: "query" };
    if (WINDOW_LAYOUT_DEFAULT === "windows" || WINDOW_LAYOUT_DEFAULT === "mac") {
      return { platform: platform, layout: WINDOW_LAYOUT_DEFAULT, source: "cli" };
    }
    var stored = storedLayoutOverride();
    if (stored === "windows" || stored === "mac") {
      return { platform: platform, layout: stored, source: "localStorage" };
    }
    return { platform: platform, layout: platform === "mac" ? "mac" : "windows", source: "platform" };
  }

  function currentWindowLayoutChoice() {
    if (chrome.forcedLayout === "windows" || chrome.forcedLayout === "mac") return chrome.forcedLayout;
    var q = queryLayoutOverride();
    if (q !== "auto" && q) return q;
    if (WINDOW_LAYOUT_DEFAULT === "windows" || WINDOW_LAYOUT_DEFAULT === "mac") return WINDOW_LAYOUT_DEFAULT;
    var stored = storedLayoutOverride();
    if (stored === "windows" || stored === "mac") return stored;
    return "auto";
  }

  function chromePanelMarkup(layout) {
    if (layout === "mac") {
      return '<div class="panel panel--mac" data-layout="mac" role="group" aria-label="Window controls">' +
        '<button type="button" class="mac-dot mac-close" data-act="close" aria-label="Close" title="' + usageEsc(tr("win.close")) + '"><svg class="glyph" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.75 1.75l4.5 4.5M6.25 1.75l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg></button>' +
        '<button type="button" class="mac-dot mac-min" data-act="min" aria-label="Minimize" title="' + usageEsc(tr("win.min")) + '"><svg class="glyph" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.6 4h4.8" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg></button>' +
        '<button type="button" class="mac-dot mac-max" data-act="max" aria-label="Maximize" title="' + usageEsc(tr("win.max")) + '"><svg class="glyph" viewBox="0 0 8 8" aria-hidden="true"><path d="M4 1.6v4.8M1.6 4h4.8" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg></button>' +
        '</div>';
    }
    return '<div class="panel panel--windows" data-layout="windows" role="group" aria-label="Window controls">' +
      '<button type="button" data-act="min" aria-label="Minimize" title="' + usageEsc(tr("win.min")) + '">' + WINDOW_ICONS.min + '</button>' +
      '<button type="button" data-act="max" aria-label="Maximize" title="' + usageEsc(tr("win.max")) + '">' + WINDOW_ICONS.max + '</button>' +
      '<button type="button" class="close" data-act="close" aria-label="Close" title="' + usageEsc(tr("win.close")) + '">' + WINDOW_ICONS.close + '</button>' +
      '</div>';
  }

  function updateMaxButton() {
    if (!chrome.panel || chrome.layout !== "windows") return;
    var btn = chrome.panel.querySelector('button[data-act="max"]');
    if (!btn) return;
    var isMax = !!state.windowMaximized;
    btn.innerHTML = isMax ? WINDOW_ICONS.restore : WINDOW_ICONS.max;
    btn.setAttribute("aria-label", isMax ? "Restore" : "Maximize");
    btn.setAttribute("title", isMax ? tr("win.restore") : tr("win.max"));
  }

  function chromeRect(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  }

  function chromeSnapshot() {
    return {
      platform: chrome.platform,
      layout: chrome.layout,
      source: chrome.source,
      revealed: chrome.revealed,
      hotZone: chromeRect(chrome.hot),
      hotSide: chromeRect(chrome.hotSide),
      panel: chromeRect(chrome.panel),
      panelVisible: !!(chrome.panel && chrome.revealed)
    };
  }

  function updateChromeState() {
    state.windowChrome = chromeSnapshot();
  }

  function setChromeRevealed(next, reason) {
    if (!chrome.panel) return;
    if (chrome.hideTimer) {
      clearTimeout(chrome.hideTimer);
      chrome.hideTimer = null;
    }
    if (next) {
      if (chrome.revealed) return;
      chrome.revealed = true;
      chrome.panel.classList.add("revealed");
      if (chrome.catch) chrome.catch.classList.add("active");
      if (chrome.blurHost) chrome.blurHost.classList.add("revealed");
      if (chrome.host) chrome.host.setAttribute("data-revealed", "1");
      updateChromeState();
      post({ type: "window-chrome", state: "revealed", layout: chrome.layout, reason: reason || "" });
    } else {
      if (!chrome.revealed) return;
      chrome.revealed = false;
      chrome.panel.classList.remove("revealed");
      if (chrome.catch) chrome.catch.classList.remove("active");
      if (chrome.blurHost) chrome.blurHost.classList.remove("revealed");
      if (chrome.host) chrome.host.setAttribute("data-revealed", "0");
      updateChromeState();
      post({ type: "window-chrome", state: "hidden", layout: chrome.layout });
    }
  }

  function scheduleChromeHide() {
    if (!chrome.revealed) return;
    if (chrome.hideTimer) clearTimeout(chrome.hideTimer);
    chrome.hideTimer = setTimeout(function () {
      chrome.hideTimer = null;
      setChromeRevealed(false, "idle");
    }, 320);
  }

  function ensureWindowBlurHost() {
    if (chrome.blurHost) return;
    var style = document.getElementById("oc-window-blur-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "oc-window-blur-style";
      style.textContent = [
        "#oc-window-blur{position:fixed;top:0;right:0;width:200px;height:60px;pointer-events:none;z-index:2147483645;opacity:0;visibility:hidden;background:transparent;border:0;",
        "-webkit-backdrop-filter:blur(18px) saturate(1.18);backdrop-filter:blur(18px) saturate(1.18);",
        "-webkit-mask-image:linear-gradient(270deg,#000 0%,#000 78%,rgba(0,0,0,.72) 87%,rgba(0,0,0,.30) 95%,transparent 100%),linear-gradient(180deg,#000 0%,#000 62%,rgba(0,0,0,.65) 76%,rgba(0,0,0,.28) 90%,transparent 100%);",
        "-webkit-mask-composite:source-in;",
        "mask-image:linear-gradient(270deg,#000 0%,#000 78%,rgba(0,0,0,.72) 87%,rgba(0,0,0,.30) 95%,transparent 100%),linear-gradient(180deg,#000 0%,#000 62%,rgba(0,0,0,.65) 76%,rgba(0,0,0,.28) 90%,transparent 100%);",
        "mask-composite:intersect;",
        "transition:opacity .18s ease,visibility 0s linear .18s}",
        "#oc-window-blur.revealed{opacity:1;visibility:visible;transition:opacity .18s ease,visibility 0s}",
        "#oc-window-blur[data-layout=mac]{left:0;right:auto;width:106px;height:48px;",
        "-webkit-backdrop-filter:blur(15px) saturate(1.15);backdrop-filter:blur(15px) saturate(1.15);",
        "-webkit-mask-image:linear-gradient(90deg,#000 0%,#000 68%,rgba(0,0,0,.72) 82%,rgba(0,0,0,.30) 94%,transparent 100%),linear-gradient(180deg,#000 0%,#000 45%,rgba(0,0,0,.70) 62%,rgba(0,0,0,.32) 80%,rgba(0,0,0,.08) 94%,transparent 100%);",
        "mask-image:linear-gradient(90deg,#000 0%,#000 68%,rgba(0,0,0,.72) 82%,rgba(0,0,0,.30) 94%,transparent 100%),linear-gradient(180deg,#000 0%,#000 45%,rgba(0,0,0,.70) 62%,rgba(0,0,0,.32) 80%,rgba(0,0,0,.08) 94%,transparent 100%)}"
      ].join("\n");
      (document.head || document.documentElement).appendChild(style);
    }
    var host = document.createElement("div");
    host.id = "oc-window-blur";
    host.setAttribute("aria-hidden", "true");
    host.style.pointerEvents = "none";
    document.documentElement.appendChild(host);
    chrome.blurHost = host;
  }

  function applyWindowLayout(resolved, initial) {
    var layout = resolved.layout === "mac" ? "mac" : "windows";
    chrome.platform = resolved.platform;
    chrome.layout = layout;
    chrome.source = resolved.source;
    if (!chrome.host || !chrome.shadow) return;
    ensureWindowBlurHost();
    if (chrome.blurHost) {
      chrome.blurHost.setAttribute("data-layout", layout);
      chrome.blurHost.classList.toggle("revealed", chrome.revealed);
    }
    var wasRevealed = chrome.revealed;
    chrome.host.setAttribute("data-layout", layout);
    chrome.host.setAttribute("data-source", resolved.source);
    chrome.host.setAttribute("data-platform", resolved.platform);
    chrome.host.setAttribute("data-revealed", wasRevealed ? "1" : "0");
    chrome.shadow.innerHTML = "<style>" + CHROME_CSS + "</style>" +
      '<div class="catch catch--' + layout + '" data-role="catch"></div>' +
      '<div class="hot hot--' + layout + '" data-role="hot"></div>' +
      '<div class="hot-side hot-side--' + layout + '" data-role="hot-side"></div>' +
      chromePanelMarkup(layout);
    chrome.hot = chrome.shadow.querySelector(".hot");
    chrome.hotSide = chrome.shadow.querySelector(".hot-side");
    chrome.panel = chrome.shadow.querySelector(".panel");
    chrome.catch = chrome.shadow.querySelector(".catch");
    chrome.revealed = false;
    updateMaxButton();
    if (wasRevealed && !initial) {
      chrome.revealed = true;
      chrome.panel.classList.add("revealed");
      if (chrome.catch) chrome.catch.classList.add("active");
    }
    updateChromeState();
  }

  // ---- Appearance → Window controls layout (manual override; platform auto default) ----
  var layoutSettingObserver = null;
  var layoutSettingFrame = 0;

  function buildWindowLayoutSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-window";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.win.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.win.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row settings-row--stacked-on-narrow" data-oc-preview="window" data-oc-preview-arg="auto">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.win.layout")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.win.layout.desc")) + '</span></div>' +
      '<div class="settings-row__control"><div role="radiogroup" aria-orientation="horizontal" class="settings-segmented" aria-label="' + usageEsc(tr("set.win.layout")) + '">' +
      '<button type="button" class="settings-segmented__btn" data-oc-layout-choice="auto" data-oc-preview="window" data-oc-preview-arg="auto">' + usageEsc(tr("set.win.auto")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-layout-choice="windows" data-oc-preview="window" data-oc-preview-arg="windows">Windows</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-layout-choice="mac" data-oc-preview="window" data-oc-preview-arg="mac">macOS</button>' +
      '</div></div></div></div>';
    return section;
  }

  // ---- Close button behaviour: quit vs keep running in the tray ----
  function closeModeSaved() {
    try {
      var v = localStorage.getItem("oc.closeMode");
      if (v === "tray" || v === "exit") return v;
    } catch (e) {}
    return "";
  }
  function closeMode() {
    return closeModeSaved() || state.closeModeHost || "exit";
  }
  function setCloseMode(mode) {
    if (mode !== "tray" && mode !== "exit") return;
    try { localStorage.setItem("oc.closeMode", mode); } catch (e) {}
    state.closeModeHost = mode;
    post({ type: "set-close-mode", mode: mode });
    syncCloseBehaviorSetting();
  }
  function buildCloseBehaviorSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-close";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.close.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.close.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row settings-row--stacked-on-narrow">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.close.mode")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.close.mode.desc")) + '</span></div>' +
      '<div class="settings-row__control"><div role="radiogroup" aria-orientation="horizontal" class="settings-segmented" aria-label="' + usageEsc(tr("set.close.mode")) + '">' +
      '<button type="button" class="settings-segmented__btn" data-oc-close-choice="exit">' + usageEsc(tr("set.close.exit")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-close-choice="tray">' + usageEsc(tr("set.close.tray")) + '</button>' +
      '</div></div></div></div>';
    return section;
  }
  function applyCloseBehaviorSection(section) {
    if (!section) return;
    var mode = closeMode();
    var buttons = section.querySelectorAll("[data-oc-close-choice]");
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute("data-oc-close-choice") === mode;
      buttons[i].classList.toggle("settings-segmented__btn--active", active);
      buttons[i].setAttribute("aria-pressed", active ? "true" : "false");
    }
  }
  function syncCloseBehaviorSetting() {
    applyCloseBehaviorSection(document.getElementById("settings-evolution-close"));
  }
  function setupCloseBehaviorSetting() {
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-close-choice]") : null;
      if (!btn) return;
      event.preventDefault();
      setCloseMode(btn.getAttribute("data-oc-close-choice"));
    });
  }
  function applyWindowLayoutSection(section) {
    if (!section) return;
    var choice = currentWindowLayoutChoice();
    var buttons = section.querySelectorAll("[data-oc-layout-choice]");
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute("data-oc-layout-choice") === choice;
      buttons[i].classList.toggle("settings-segmented__btn--active", active);
      buttons[i].setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  function syncWindowLayoutSetting() {
    applyWindowLayoutSection(document.getElementById("settings-evolution-window"));
  }

  function setupWindowLayoutSetting() {
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-layout-choice]") : null;
      if (!btn) return;
      event.preventDefault();
      state.setWindowLayout(btn.getAttribute("data-oc-layout-choice"));
      syncWindowLayoutSetting();
    });
  }

  // ---- Startup splash (avatar + name + one thin progress bar) ----
  var splashState = {
    mounted: false,
    removed: false,
    theme: "",
    name: "",
    avatar: "",
    progress: 0,
    shownAt: 0,
    error: null
  };
  window.__OC_EVOLUTION_SPLASH__ = splashState;
  var SPLASH_MIN_MS = 700;
  var SPLASH_MAX_MS = 5000;
  var SPLASH_CSS = [
    ".oc-splash{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;pointer-events:none;",
    'font-family:"Segoe UI Variable Display","Segoe UI","Microsoft YaHei UI",sans-serif;opacity:1}',
    ".oc-splash--out{opacity:0;transition:opacity .48s cubic-bezier(.4,0,.2,1)}",
    ".oc-splash__card{transition:transform .48s cubic-bezier(.4,0,.2,1)}",
    ".oc-splash--out .oc-splash__card{transform:scale(1.02)}",
    ".oc-splash__bg{position:absolute;inset:0}",
    ".oc-splash[data-theme=dark] .oc-splash__bg{background:linear-gradient(180deg,#18181B,#111113 62%)}",
    ".oc-splash[data-theme=light] .oc-splash__bg{background:linear-gradient(180deg,#FFFFFF,#F4F4F5 62%)}",
    ".oc-splash__card{position:relative;display:flex;flex-direction:column;align-items:center}",
    ".oc-splash__avatar{width:92px;height:92px;border-radius:50%;object-fit:cover;box-sizing:border-box;display:block}",
    ".oc-splash[data-theme=dark] .oc-splash__avatar{border:1px solid #2E2E32;box-shadow:0 20px 44px rgba(0,0,0,.5)}",
    ".oc-splash[data-theme=light] .oc-splash__avatar{border:1px solid #E4E4E7;box-shadow:0 14px 30px rgba(20,20,25,.10),0 2px 6px rgba(20,20,25,.06)}",
    ".oc-splash__avatar--fallback{display:flex;align-items:center;justify-content:center;font-size:38px;line-height:1}",
    ".oc-splash[data-theme=dark] .oc-splash__avatar--fallback{background:#212124;color:#EEEFF1}",
    ".oc-splash[data-theme=light] .oc-splash__avatar--fallback{background:#F0F0F2;color:#1C1C1F}",
    ".oc-splash__name{margin-top:20px;font-size:20px;font-weight:600;letter-spacing:.2px}",
    ".oc-splash[data-theme=dark] .oc-splash__name{color:#EEEFF1}",
    ".oc-splash[data-theme=light] .oc-splash__name{color:#1C1C1F}",
    ".oc-splash__bar{margin-top:34px;width:232px;height:2px;border-radius:99px;overflow:hidden}",
    ".oc-splash[data-theme=dark] .oc-splash__bar{background:#2A2A2E}",
    ".oc-splash[data-theme=light] .oc-splash__bar{background:#E9E9EC}",
    ".oc-splash__fill{height:100%;width:0;border-radius:99px}",
    ".oc-splash[data-theme=dark] .oc-splash__fill{background:linear-gradient(90deg,#8E8E97,#EEEFF1)}",
    ".oc-splash[data-theme=light] .oc-splash__fill{background:linear-gradient(90deg,#6E6E78,#1C1C1F)}"
  ].join("");

  function readSplashPrefs() {
    var prefs = { enabled: true, theme: "auto" };
    try {
      var raw = JSON.parse(localStorage.getItem("oc.splash") || "null");
      if (raw && typeof raw === "object") {
        if (typeof raw.enabled === "boolean") prefs.enabled = raw.enabled;
        if (raw.theme === "dark" || raw.theme === "light" || raw.theme === "auto") prefs.theme = raw.theme;
      }
    } catch (e) {}
    return prefs;
  }

  function writeSplashPrefs(patch) {
    var prefs = readSplashPrefs();
    if (patch && typeof patch === "object") {
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) prefs[k] = patch[k];
      }
    }
    try { localStorage.setItem("oc.splash", JSON.stringify(prefs)); } catch (e) {}
    return prefs;
  }

  function normalizeThemeValue(value) {
    if (!value) return "";
    var v = String(value).trim();
    if (v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') v = v.slice(1, -1);
    v = v.toLowerCase();
    return v === "light" || v === "dark" ? v : "";
  }

  function appThemeMode() {
    // <html data-theme> is the authoritative resolved value the Control UI paints.
    var attr = document.documentElement ? document.documentElement.getAttribute("data-theme") : "";
    var fromAttr = normalizeThemeValue(attr);
    if (fromAttr) return fromAttr;
    var keys = ["ui.themeMode", "openclaw.themeMode", "themeMode"];
    for (var i = 0; i < keys.length; i++) {
      try {
        var stored = normalizeThemeValue(localStorage.getItem(keys[i]));
        if (stored) return stored;
      } catch (e) {}
    }
    return "";
  }

  function resolvedSplashTheme(pref) {
    if (pref === "dark" || pref === "light") return pref;
    // The app's own resolved theme always wins: <html data-theme> / ui.themeMode.
    var app = appThemeMode();
    if (app) return app;
    // Then the host's mirrored value (last known app theme). It can lag a theme
    // switch made in the previous session, so it is only a fallback.
    if (SPLASH_THEME === "dark" || SPLASH_THEME === "light") return SPLASH_THEME;
    try {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    } catch (e) {
      return "dark";
    }
  }

  // Control UI keeps the selected agent in localStorage under
  // openclaw.control.settings.v1:<gatewayUrl> -> sessionsByGateway[gw].selectedAgentId.
  function readStoredAgentId() {
    try {
      var keys = Object.keys(localStorage);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf("openclaw.control.settings.v1:") !== 0) continue;
        var raw = JSON.parse(localStorage.getItem(keys[i]) || "null");
        var byGw = raw && raw.sessionsByGateway;
        if (byGw && typeof byGw === "object") {
          for (var gw in byGw) {
            if (Object.prototype.hasOwnProperty.call(byGw, gw) && byGw[gw] && byGw[gw].selectedAgentId) {
              var id = String(byGw[gw].selectedAgentId).trim();
              if (id) return id;
            }
          }
        }
      }
    } catch (e) {}
    try {
      var row = anchorEl("sidebarActive") || anchorEl("sidebarSessionKey");
      var key = row ? row.getAttribute("data-session-key") : "";
      var m = /^agent:([^:]+):/.exec(key || "");
      if (m) return m[1];
    } catch (e) {}
    return "";
  }

  function readLastAgent() {
    try {
      var raw = JSON.parse(localStorage.getItem("oc.lastAgent") || "null");
      if (raw && typeof raw.name === "string" && raw.name) {
        return {
          name: raw.name,
          avatar: typeof raw.avatar === "string" ? raw.avatar : "",
          id: typeof raw.id === "string" ? raw.id : ""
        };
      }
    } catch (e) {}
    return { name: "", avatar: "", id: "" };
  }

  var reportedAuth = "";
  function looksLikeAuthScreen() {
    try {
      var body = document.body;
      if (!body) return false;
      var text = (body.innerText || "").slice(0, 4000);
      if (!text) return false;
      return text.indexOf("此 Gateway 需要令牌") >= 0 ||
        text.indexOf("配对链接已失效") >= 0 ||
        text.indexOf("Gateway 密钥") >= 0 ||
        text.indexOf("请输入其令牌或密码") >= 0;
    } catch (e) {
      return false;
    }
  }

  function reportAuthState() {
    var lost = looksLikeAuthScreen();
    var stateName = lost ? "auth-lost" : "auth-ok";
    if (reportedAuth === stateName) return;
    reportedAuth = stateName;
    post({ type: stateName });
  }

  var lastReportedAgentId = "";
  function reportAgentId(id) {
    if (!id || id === lastReportedAgentId) return;
    lastReportedAgentId = id;
    post({ type: "agent-changed", id: id });
  }

  function writeLastAgent(name, avatar, id) {
    if (!name && !id) return;
    var prev = readLastAgent();
    var nextName = name || prev.name;
    var nextAvatar = avatar || prev.avatar;
    var nextId = id || prev.id;
    if (prev.name === nextName && prev.avatar === nextAvatar && prev.id === nextId) return;
    try {
      localStorage.setItem("oc.lastAgent", JSON.stringify({
        name: nextName,
        avatar: nextAvatar,
        id: nextId,
        savedAt: Date.now()
      }));
    } catch (e) {}
  }

  // Resolve the sidebar card's agent id by matching its label against the
  // agent-arc faces (the only place the id is exposed to the DOM). The URL
  // ?agent= param goes stale after a switch, so the live DOM wins.
  function agentIdFromSidebarCard() {
    try {
      var card = findAgentCard();
      if (!card) return "";
      var main = anchorEl("sidebarCardMain", card);
      var label = main ? String(main.getAttribute("aria-label") || "") : "";
      label = label.replace(/\s*·\s*切换智能体\s*$/, "").replace(/\s*·\s*Switch agent\s*$/, "").trim();
      if (!label) return "";
      var faces = anchorAll("agentArcFace");
      for (var i = 0; i < faces.length; i++) {
        var fl = (faces[i].getAttribute("aria-label") || "").trim();
        var nm = fl
          .replace(/^智能体:\s*/, "")
          .replace(/^Agent:\s*/, "")
          .replace(/^切换到\s*/, "")
          .replace(/^Switch to\s*/, "")
          .trim();
        if (nm === label) return (faces[i].getAttribute("data-agent-id") || "").trim();
      }
    } catch (e) {}
    return "";
  }

  function currentAgentId() {
    var fromCard = agentIdFromSidebarCard();
    if (fromCard) return fromCard;
    try {
      var cm = /^\/chat\/([^\/?#]+)/.exec(location.pathname || "");
      if (cm && cm[1]) return decodeURIComponent(cm[1]);
    } catch (e) {}
    var stored = readStoredAgentId();
    if (stored) return stored;
    try {
      var sp = new URLSearchParams(location.search || "");
      var fromUrl = (sp.get("agent") || "").trim();
      if (fromUrl && location.pathname === "/new") return fromUrl;
    } catch (e) {}
    return "";
  }

  function rememberLastAgent() {
    var card = findAgentCard();
    var id = currentAgentId();
    if (id) reportAgentId(id);
    if (!card) return false;
    var name = currentAgentName() || "";
    var img = anchorEl("avatar", card);
    if (img && img.complete && img.naturalWidth > 0) {
      var url = drawAvatarPng(img, img.naturalWidth, img.naturalHeight, 96);
      if (url) { writeLastAgent(name, url, id); return true; }
    }
    var emojiEl = anchorEl("avatarEmoji", card);
    var emoji = emojiEl ? String(emojiEl.getAttribute("data-avatar") || emojiEl.textContent || "").trim() : "";
    if (!img && emoji) {
      var emojiUrl = drawEmojiPng(emoji, 96);
      if (emojiUrl) { writeLastAgent(name, emojiUrl, id); return true; }
    }
    if (name || id) { writeLastAgent(name, "", id); return true; }
    return false;
  }

  function setupLastAgentMemo() {
    [700, 1600, 3000, 6000].forEach(function (ms) { setTimeout(rememberLastAgent, ms); });
    document.addEventListener("click", function () {
      setTimeout(rememberLastAgent, 400);
      setTimeout(rememberLastAgent, 1200);
    }, true);
  }

  // On launch, re-select the agent remembered in oc.lastAgent through the
  // sidebar agent menu (Control UI ignores ?agent= for this switcher).
  var lastAgentRestoreAttempted = false;

  function restoreLastAgent() {
    if (lastAgentRestoreAttempted) return;
    var saved = readLastAgent();
    if (!saved.id && !saved.name) return;
    var card = findAgentCard();
    if (!card) return;
    var main = anchorEl("sidebarCardMain", card);
    if (!main) return;
    lastAgentRestoreAttempted = true;
    if (saved.id && saved.id === currentAgentId()) return;
    if (saved.name && saved.name === currentAgentName()) return;
    main.click();
    setTimeout(function () {
      try {
        var items = document.querySelectorAll('[role="menuitem"]');
        for (var i = 0; i < items.length; i++) {
          var txt = String(items[i].textContent || "").replace(/\s+/g, " ").trim();
          if (!txt) continue;
          if (saved.name && (txt === saved.name || txt.indexOf(saved.name) === 0)) {
            items[i].click();
            return;
          }
        }
        try {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } catch (e2) {}
      } catch (e) {}
    }, 450);
  }

  var lastReportedTheme = "";
  function reportAppTheme(theme) {
    if (theme !== "light" && theme !== "dark") return;
    if (theme === lastReportedTheme) return;
    lastReportedTheme = theme;
    post({ type: "theme-changed", theme: theme });
  }

  function ensureSplashStyle() {
    if (document.getElementById("oc-splash-style")) return;
    var st = document.createElement("style");
    st.id = "oc-splash-style";
    st.textContent = SPLASH_CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function appReadyForSplash() {
    var main = document.getElementById("control-ui-main");
    if (!main) return false;
    var rect = main.getBoundingClientRect();
    return rect.height > 200 && (main.childElementCount > 0 || !!anchorEl("chatRowAny", main));
  }

  function beginSplashFade(root) {
    if (splashState.fading) return;
    splashState.fading = true;
    splashState.fadeAt = Date.now();
    if (root && root.parentNode) root.classList.add("oc-splash--out");
  }

  function finishSplash() {
    var root = document.getElementById("oc-splash");
    splashState.removed = true;
    if (!root) { splashState.mounted = false; return; }
    beginSplashFade(root);
  }

  function showSplash(opts) {
    opts = opts || {};
    var prefs = readSplashPrefs();
    if (!opts.force) {
      if (location.protocol === "about:") return false;
      if (HOST_OFFSCREEN && !SPLASH_TEST && !SPLASH_LIVE) return false;
      if (!prefs.enabled && !SPLASH_TEST) return false;
    }
    if (splashState.mounted) return false;
    try {
      var theme = resolvedSplashTheme(prefs.theme);
      ensureSplashStyle();
      var agent = readLastAgent();
      var root = document.createElement("div");
      root.className = "oc-splash";
      root.id = "oc-splash";
      root.setAttribute("data-theme", theme);
      var bg = document.createElement("div");
      bg.className = "oc-splash__bg";
      var cardEl = document.createElement("div");
      cardEl.className = "oc-splash__card";
      var avatar;
      if (agent.avatar) {
        avatar = document.createElement("img");
        avatar.className = "oc-splash__avatar";
        avatar.alt = "";
        avatar.src = agent.avatar;
      } else {
        avatar = document.createElement("div");
        avatar.className = "oc-splash__avatar oc-splash__avatar--fallback";
        avatar.textContent = "\uD83D\uDC11";
      }
      var nameEl = document.createElement("div");
      nameEl.className = "oc-splash__name";
      nameEl.textContent = agent.name || "OpenClaw";
      var bar = document.createElement("div");
      bar.className = "oc-splash__bar";
      var fill = document.createElement("div");
      fill.className = "oc-splash__fill";
      bar.appendChild(fill);
      cardEl.appendChild(avatar);
      cardEl.appendChild(nameEl);
      cardEl.appendChild(bar);
      root.appendChild(bg);
      root.appendChild(cardEl);
      (document.body || document.documentElement).appendChild(root);
      // The app paints its own theme shortly after boot; keep the splash in
      // step with it instead of guessing from the OS preference.
      try {
        var themeObserver = new MutationObserver(function () {
          if (!splashState.mounted) return;
          var attr = document.documentElement.getAttribute("data-theme");
          if (attr !== "light" && attr !== "dark") return;
          if (attr !== root.getAttribute("data-theme")) {
            root.setAttribute("data-theme", attr);
            splashState.theme = attr;
          }
          reportAppTheme(attr);
        });
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      } catch (e) {}
      splashState.mounted = true;
      splashState.removed = false;
      splashState.fading = false;
      splashState.fadeAt = 0;
      splashState.progress = 0;
      splashState.theme = theme;
      splashState.name = nameEl.textContent;
      splashState.avatar = agent.avatar ? "stored" : "fallback";
      splashState.shownAt = Date.now();
      var resolved = !!agent.name;
      var resolveTries = 0;
      var lastResolveAt = 0;
      var resolveSplashAgent = function () {
        var agentCard = findAgentCard();
        if (!agentCard) return false;
        var liveName = currentAgentName() || "";
        if (liveName && liveName !== splashState.name) {
          nameEl.textContent = liveName;
          splashState.name = liveName;
        }
        var setSplashAvatar = function (url, stateName) {
          if (avatar.tagName === "IMG") {
            avatar.src = url;
          } else {
            var liveImg = document.createElement("img");
            liveImg.className = "oc-splash__avatar";
            liveImg.alt = "";
            liveImg.src = url;
            cardEl.replaceChild(liveImg, avatar);
            avatar = liveImg;
          }
          splashState.avatar = stateName;
          if (liveName) {
            try {
              localStorage.setItem("oc.lastAgent", JSON.stringify({
                name: liveName,
                avatar: url,
                id: currentAgentId() || readLastAgent().id || "",
                savedAt: Date.now()
              }));
            } catch (e) {}
          }
        };
        var img = anchorEl("avatar", agentCard);
        if (img && img.complete && img.naturalWidth > 0) {
          var url = drawAvatarPng(img, img.naturalWidth, img.naturalHeight, 96);
          if (url) {
            setSplashAvatar(url, "live");
            return true;
          }
        }
        if (!img) {
          var liveEmojiEl = anchorEl("avatarEmoji", agentCard);
          var liveEmoji = liveEmojiEl ? String(liveEmojiEl.getAttribute("data-avatar") || liveEmojiEl.textContent || "").trim() : "";
          if (liveEmoji) {
            var emojiUrl = drawEmojiPng(liveEmoji, 96);
            if (emojiUrl) {
              setSplashAvatar(emojiUrl, "live-emoji");
              return true;
            }
          }
        }
        return false;
      };
      var holdUntil = 0;
      if (SPLASH_TEST) holdUntil = 0;
      else if (opts.holdMs) holdUntil = Date.now() + opts.holdMs;
      var progress = 0;
      var tick = function () {
        if (!splashState.mounted) return;
        var now = Date.now();
        var target;
        if (SPLASH_TEST) target = 0.62;
        else if (holdUntil) target = now < holdUntil ? 0.92 : 1;
        else target = appReadyForSplash() ? 1 : 0.9;
        var step = SPLASH_TEST ? 0 : (target >= 1 ? 0.14 : 0.013);
        if (SPLASH_TEST) progress = 0.62;
        if (!resolved && resolveTries < 200 && now - lastResolveAt > 120) {
          lastResolveAt = now;
          resolveTries += 1;
          resolved = resolveSplashAgent();
        }
        progress = Math.min(target, progress + step);
        fill.style.width = (progress * 100).toFixed(2) + "%";
        splashState.progress = progress;
        if (!SPLASH_TEST) {
          var elapsed = now - splashState.shownAt;
          // The page fades out WHILE the bar finishes: start the fade as soon as
          // the bar is near full, and let the last stretch of the bar fill
          // complete inside the fade window.
          if (!splashState.fading && elapsed >= SPLASH_MIN_MS &&
              (progress >= 0.86 || elapsed >= SPLASH_MAX_MS)) {
            beginSplashFade(root);
          }
          if (splashState.fading) {
            if (progress < 1) {
              progress = Math.min(1, progress + 0.05);
              fill.style.width = (progress * 100).toFixed(2) + "%";
              splashState.progress = progress;
            }
            if (now - splashState.fadeAt >= 520) {
              if (root.parentNode) root.parentNode.removeChild(root);
              splashState.mounted = false;
              splashState.removed = true;
              return;
            }
          }
        }
        requestAnimationFrame(tick);
      };
      var themePoll = 0;
      var themePoller = setInterval(function () {
        if (!splashState.mounted) { clearInterval(themePoller); return; }
        var live = appThemeMode();
        if (live && live !== root.getAttribute("data-theme")) {
          root.setAttribute("data-theme", live);
          splashState.theme = live;
        }
        if (++themePoll > 20) clearInterval(themePoller);
      }, 100);
      try {
        var globalThemeObserver = new MutationObserver(function () {
          var attr = document.documentElement.getAttribute("data-theme");
          var live = normalizeThemeValue(attr);
          if (!live) return;
          reportAppTheme(live);
          if (splashState.mounted && live !== root.getAttribute("data-theme")) {
            root.setAttribute("data-theme", live);
            splashState.theme = live;
          }
        });
        globalThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      } catch (e) {}
      requestAnimationFrame(tick);
      return true;
    } catch (e) {
      splashState.error = String((e && e.message) || e);
      splashState.mounted = false;
      return false;
    }
  }

  function splashSnapshot() {
    var prefs = readSplashPrefs();
    return {
      mounted: splashState.mounted,
      removed: splashState.removed,
      theme: splashState.theme,
      name: splashState.name,
      avatar: splashState.avatar,
      progress: Math.round(splashState.progress * 1000) / 1000,
      fading: !!splashState.fading,
      showedForMs: splashState.shownAt ? Date.now() - splashState.shownAt : 0,
      enabled: prefs.enabled,
      prefTheme: prefs.theme,
      lastAgent: readLastAgent().name || "",
      lastAgentId: readLastAgent().id || "",
      storedAgentId: currentAgentId(),
      hasStoredAvatar: !!readLastAgent().avatar,
      error: splashState.error
    };
  }

  function buildSplashSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-splash";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.splash.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.splash.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row settings-row--toggle" data-oc-preview="splash" data-oc-preview-arg="auto">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.splash.show")) + '</span>' +
      '<span class="settings-row__desc" data-oc-splash-info>' + usageEsc(tr("set.splash.info.loading")) + '</span></div>' +
      '<div class="settings-row__control"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" role="switch" aria-label="' + usageEsc(tr("set.splash.show")) + '" data-oc-splash-toggle><span class="settings-toggle__control" aria-hidden="true"></span></label></div>' +
      '</div><div class="settings-row settings-row--stacked-on-narrow" data-oc-preview="splash" data-oc-preview-arg="auto">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.splash.color")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.splash.color.desc")) + '</span></div>' +
      '<div class="settings-row__control"><div role="radiogroup" aria-orientation="horizontal" class="settings-segmented" aria-label="' + usageEsc(tr("set.splash.color")) + '">' +
      '<button type="button" class="settings-segmented__btn" data-oc-splash-theme="auto" data-oc-preview="splash" data-oc-preview-arg="auto">' + usageEsc(tr("set.splash.auto")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-splash-theme="dark" data-oc-preview="splash" data-oc-preview-arg="dark">' + usageEsc(tr("set.splash.dark")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-splash-theme="light" data-oc-preview="splash" data-oc-preview-arg="light">' + usageEsc(tr("set.splash.light")) + '</button>' +
      '</div></div></div><div class="settings-row" data-oc-preview="splash" data-oc-preview-arg="auto">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.splash.preview")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.splash.preview.desc")) + '</span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-splash-preview>' + usageEsc(tr("set.splash.preview.btn")) + '</button></div>' +
      '</div></div>';
    return section;
  }

  function applySplashSection(section) {
    if (!section) return;
    var prefs = readSplashPrefs();
    var input = section.querySelector("input[data-oc-splash-toggle]");
    if (input) input.checked = !!prefs.enabled;
    var buttons = section.querySelectorAll("[data-oc-splash-theme]");
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute("data-oc-splash-theme") === prefs.theme;
      buttons[i].classList.toggle("settings-segmented__btn--active", active);
      buttons[i].setAttribute("aria-pressed", active ? "true" : "false");
    }
    var info = section.querySelector("[data-oc-splash-info]");
    if (info) {
      var agent = readLastAgent();
      info.textContent = agent.name
        ? tr("set.splash.info.named", { name: agent.name }) + (agent.avatar ? "" : tr("set.splash.info.noavatar"))
        : tr("set.splash.info.none");
    }
  }

  function syncSplashSection() {
    applySplashSection(document.getElementById("settings-evolution-splash"));
  }

  function splashPreviewProbe(tries) {
    tries = tries || 0;
    var btn = document.querySelector("[data-oc-splash-preview]");
    if (!btn) {
      if (tries < 40) {
        setTimeout(function () { splashPreviewProbe(tries + 1); }, 300);
      } else {
        state.splashPreviewCheck = { found: false, tries: tries };
      }
      return;
    }
    btn.click();
    state.splashPreviewCheck = { found: true, clickedAt: Date.now(), mountedNow: splashState.mounted };
    setTimeout(function () {
      state.splashPreviewCheck.after900 = {
        mounted: splashState.mounted,
        progress: Math.round(splashState.progress * 100) / 100,
        theme: splashState.theme,
        name: splashState.name,
        avatar: splashState.avatar
      };
    }, 900);
  }

  function setupSplashSetting() {
    document.addEventListener("change", function (event) {
      var input = event.target && event.target.closest ? event.target.closest("input[data-oc-splash-toggle]") : null;
      if (!input) return;
      writeSplashPrefs({ enabled: !!input.checked });
      syncSplashSection();
    });
    document.addEventListener("click", function (event) {
      var t = event.target;
      if (!t || !t.closest) return;
      var themeBtn = t.closest("[data-oc-splash-theme]");
      if (themeBtn) {
        event.preventDefault();
        writeSplashPrefs({ theme: themeBtn.getAttribute("data-oc-splash-theme") });
        syncSplashSection();
        return;
      }
      var preview = t.closest("[data-oc-splash-preview]");
      if (preview) {
        event.preventDefault();
        if (splashState.mounted) finishSplash();
        setTimeout(function () { showSplash({ force: true, holdMs: 2400 }); }, 520);
      }
    });
  }

  // ---- App icon follows the active agent's avatar (sidebar agent card) ----
  var iconState = {
    observer: null,
    target: null,
    timer: null,
    lastSignature: "",
    sent: 0,
    lastSentAt: 0,
    lastLabel: "",
    lastSource: "",
    lastError: null
  };

  function iconBytesFromDataUrl(dataUrl) {
    var idx = dataUrl.indexOf(",");
    var b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToBase64(bytes) {
    var chunks = [];
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + step)));
    }
    return btoa(chunks.join(""));
  }

  function drawAvatarPng(source, sw, sh, size) {
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    try {
      var side = Math.min(sw, sh);
      var sx = (sw - side) / 2;
      var sy = (sh - side) / 2;
      ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
    } catch (e) {
      return "";
    }
    return canvas.toDataURL("image/png");
  }

  // Emoji-only agents (no avatar image) get a deterministic solid background
  // with the emoji centered, matching the in-UI fallback avatar.
  var EMOJI_BG = ["#4b74d6", "#7a5fd0", "#cf5f8e", "#cc7a34", "#2f9a76", "#2f93a8", "#a05cc2", "#c65353"];

  function emojiBackground(emoji) {
    var h = 0;
    for (var i = 0; i < emoji.length; i++) h = (h * 31 + emoji.charCodeAt(i)) >>> 0;
    return EMOJI_BG[h % EMOJI_BG.length];
  }

  function drawEmojiPng(emoji, size) {
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = emojiBackground(emoji);
    var r = Math.max(2, Math.round(size * 0.22));
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(0, 0, size, size, r);
    } else {
      ctx.moveTo(r, 0);
      ctx.arcTo(size, 0, size, size, r);
      ctx.arcTo(size, size, 0, size, r);
      ctx.arcTo(0, size, 0, 0, r);
      ctx.arcTo(0, 0, size, 0, r);
      ctx.closePath();
    }
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    ctx.font = Math.round(size * 0.6) + 'px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    ctx.fillText(emoji, size / 2, size * 0.53);
    return canvas.toDataURL("image/png");
  }

  function buildIcoFromFrames(frames) {
    var headerLen = 6 + 16 * frames.length;
    var total = headerLen;
    for (var i = 0; i < frames.length; i++) total += frames[i].bytes.length;
    var out = new Uint8Array(total);
    var dv = new DataView(out.buffer);
    dv.setUint16(0, 0, true);
    dv.setUint16(2, 1, true);
    dv.setUint16(4, frames.length, true);
    var offset = headerLen;
    for (var j = 0; j < frames.length; j++) {
      var f = frames[j];
      var e = 6 + j * 16;
      out[e] = f.size >= 256 ? 0 : f.size;
      out[e + 1] = f.size >= 256 ? 0 : f.size;
      out[e + 2] = 0;
      out[e + 3] = 0;
      dv.setUint16(e + 4, 1, true);
      dv.setUint16(e + 6, 32, true);
      dv.setUint32(e + 8, f.bytes.length, true);
      dv.setUint32(e + 12, offset, true);
      out.set(f.bytes, offset);
      offset += f.bytes.length;
    }
    return out;
  }

  function findAgentCard() {
    return anchorEl("sidebarCard");
  }

  function agentIconSignature(card) {
    if (!card) return "";
    var main = anchorEl("sidebarCardMain", card);
    var label = main ? (main.getAttribute("aria-label") || "") : "";
    if (!label) {
      var nameEl = anchorEl("sidebarCardName", card);
      if (nameEl) label = nameEl.textContent || "";
    }
    var img = anchorEl("avatar", card);
    var src = img ? (img.getAttribute("src") || "") : "";
    var stateEl = anchorEl("avatarAgent", card);
    var avatarState = stateEl ? (stateEl.getAttribute("data-avatar-state") || "") : "";
    var fallback = anchorEl("avatarFallback", card);
    var fbKey = "";
    if (fallback) {
      var xml = fallback.outerHTML;
      var h = 0;
      for (var i = 0; i < xml.length; i++) h = (h * 31 + xml.charCodeAt(i)) | 0;
      fbKey = "fb:" + h;
    }
    var emojiEl = anchorEl("avatarEmoji", card);
    var emoji = emojiEl ? String(emojiEl.getAttribute("data-avatar") || emojiEl.textContent || "").trim() : "";
    return [label.trim(), avatarState, src, fbKey, emoji].join("|");
  }

  function iconSnapshot() {
    return {
      signature: iconState.lastSignature,
      label: iconState.lastLabel,
      source: iconState.lastSource,
      sent: iconState.sent,
      lastSentAt: iconState.lastSentAt,
      error: iconState.lastError
    };
  }

  function sendAgentIcon(card) {
    if (!card) return;
    var img = anchorEl("avatar", card);
    var main = anchorEl("sidebarCardMain", card);
    var label = main ? (main.getAttribute("aria-label") || "") : "";
    var iconSizes = [16, 24, 32, 48, 64, 128, 256];
    function emitIcon(frames, sourceKind) {
      var ico = buildIcoFromFrames(frames);
      var sent = post({
        type: "window-icon-set",
        label: label,
        source: sourceKind,
        ico: "data:image/x-icon;base64," + bytesToBase64(ico)
      });
      if (!sent) { iconState.lastError = "postMessage unavailable"; return; }
      iconState.sent += 1;
      iconState.lastSentAt = Date.now();
      iconState.lastLabel = label;
      iconState.lastSource = sourceKind;
      iconState.lastError = null;
      state.windowIcon = iconSnapshot();
    }
    function finish(sourceEl, sw, sh, sourceKind) {
      var frames = [];
      for (var i = 0; i < iconSizes.length; i++) {
        var url = drawAvatarPng(sourceEl, sw, sh, iconSizes[i]);
        if (!url) { iconState.lastError = "canvas export failed"; return; }
        frames.push({ size: iconSizes[i], bytes: iconBytesFromDataUrl(url) });
      }
      emitIcon(frames, sourceKind);
    }
    function finishEmoji(emoji) {
      var frames = [];
      for (var i = 0; i < iconSizes.length; i++) {
        var url = drawEmojiPng(emoji, iconSizes[i]);
        if (!url) { iconState.lastError = "emoji canvas export failed"; return; }
        frames.push({ size: iconSizes[i], bytes: iconBytesFromDataUrl(url) });
      }
      emitIcon(frames, "emoji-fallback");
    }
    if (img) {
      if (img.complete && img.naturalWidth > 0) {
        finish(img, img.naturalWidth, img.naturalHeight, "image");
        return;
      }
      var retry = function () {
        iconState.lastSignature = "";
        scheduleAgentIconSync();
      };
      img.addEventListener("load", retry, { once: true });
      img.addEventListener("error", retry, { once: true });
      return;
    }
    var emojiEl = anchorEl("avatarEmoji", card);
    var emoji = emojiEl ? String(emojiEl.getAttribute("data-avatar") || emojiEl.textContent || "").trim() : "";
    if (emoji) {
      finishEmoji(emoji);
      return;
    }
    var svg = anchorEl("avatarFallback", card);
    if (svg) {
      var xml = new XMLSerializer().serializeToString(svg);
      var image = new Image();
      image.onload = function () {
        finish(image, image.naturalWidth || 32, image.naturalHeight || 32, "fallback-svg");
      };
      image.onerror = function () { iconState.lastError = "fallback svg load failed"; };
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    }
  }

  function ensureAgentIconObserver(card) {
    if (iconState.target === card && iconState.observer) return;
    if (iconState.observer) iconState.observer.disconnect();
    iconState.target = card;
    iconState.observer = new MutationObserver(function () { scheduleAgentIconSync(); });
    iconState.observer.observe(card, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["src", "aria-label", "data-avatar-state", "class"]
    });
  }

  function syncAgentIcon() {
    iconState.timer = null;
    var card = findAgentCard();
    if (!card) return;
    ensureAgentIconObserver(card);
    var sig = agentIconSignature(card);
    if (!sig || sig === iconState.lastSignature) return;
    iconState.lastSignature = sig;
    sendAgentIcon(card);
  }

  function scheduleAgentIconSync() {
    if (iconState.timer) clearTimeout(iconState.timer);
    iconState.timer = setTimeout(syncAgentIcon, 140);
  }

  function setupWindowIconFollower() {
    scheduleAgentIconSync();
    // The sidebar agent card is rendered asynchronously after gateway data
    // arrives; retry a few times until it exists (bounded, no polling loop).
    [350, 900, 1800, 3200].forEach(function (ms) {
      setTimeout(scheduleAgentIconSync, ms);
    });
    // Agent switching happens through clicks in the sidebar/menu; the sidebar
    // card can be re-rendered, so re-resolve the target after click bursts.
    document.addEventListener("click", function () {
      [200, 700, 1500, 2600].forEach(function (ms) {
        setTimeout(scheduleAgentIconSync, ms);
      });
    }, true);
    window.addEventListener("popstate", function () { setTimeout(scheduleAgentIconSync, 200); });
  }

  // User (viewer) message bubble surfaces, matched to each personal theme.
  // Control UI derives bubble color from the theme accent (OKLCH); these two
  // themes get explicit surfaces instead so the bubble follows the reference
  // product: Codex = neutral grey, Claude = warm oat.
  function ensureThemeBubbleStyle() {
    if (document.getElementById("oc-theme-bubbles-style")) return;
    var style = document.createElement("style");
    style.id = "oc-theme-bubbles-style";
    style.textContent = [
      "html[data-theme-id=\"user/ink-mono\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #F2F2F2 !important; }",
      "html[data-theme-id=\"user/ink-mono\"][data-theme-mode=\"dark\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #262626 !important; }",
      "html[data-theme-id=\"user/claude-clay\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #F0EEE6 !important; }",
      "html[data-theme-id=\"user/claude-clay\"][data-theme-mode=\"dark\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #262624 !important; }",
      "html[data-theme-id=\"user/antigravity\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #EAF2FF !important; }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] .chat-group.user:not(.chat-group--peer) .chat-bubble { --chat-participant-surface: #17223C !important; }"
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  // Code-ish containers per personal theme: fenced code blocks (bash...),
  // inline code / link chips (url), display math blocks; plus hljs syntax
  // tokens so they follow the theme instead of the stock GitHub palette.
  function ensureThemeCodeStyle() {
    if (document.getElementById("oc-theme-code-style")) return;
    var style = document.createElement("style");
    style.id = "oc-theme-code-style";
    style.textContent = [
      "/* Codex ink-mono: neutral grey surfaces, greyscale syntax, semantic diff only */",
      "html[data-theme-id=\"user/ink-mono\"] { --inline-code-bg: #F2F2F2; --inline-code-border: #E3E3E3; --user-code-bg: #E9E9E9; --hljs-comment: #6E6E6E; --hljs-link: #111111; --hljs-keyword: #111111; --hljs-number: #3D3D3D; --hljs-string: #555555; --hljs-title: #1A1A1A; --hljs-type: #2B2B2B; --hljs-attribute: #474747; --hljs-meta: #666666; --hljs-deletion: #B42318; --hljs-addition: #1A7F37; --link: #111111 !important; --link-on-tint: #111111 !important; }",
      "html[data-theme-id=\"user/ink-mono\"][data-theme-mode=\"dark\"] { --inline-code-bg: #171719; --inline-code-border: #2A2A2E; --user-code-bg: #202022; --hljs-comment: #85858A; --hljs-link: #F2F2F2; --hljs-keyword: #F2F2F2; --hljs-number: #D4D4D4; --hljs-string: #A8A8A8; --hljs-title: #FFFFFF; --hljs-type: #DADADA; --hljs-attribute: #BEBEBE; --hljs-meta: #9A9A9E; --hljs-deletion: #FF7B72; --hljs-addition: #3FB950; --link: #F2F2F2 !important; --link-on-tint: #F2F2F2 !important; }",
      "html[data-theme-id=\"user/ink-mono\"] .code-block-wrapper.math-tex-codeblock { background: #F2F2F2 !important; border-color: #E3E3E3 !important; }",
      "html[data-theme-id=\"user/ink-mono\"][data-theme-mode=\"dark\"] .code-block-wrapper.math-tex-codeblock { background: #171719 !important; border-color: #2A2A2E !important; }",
      "/* Claude claude-clay: warm paper code surface, muted clay/cactus/plum syntax, heather-tinted math */",
      "html[data-theme-id=\"user/claude-clay\"] { --inline-code-bg: #F0EEE6; --inline-code-border: #DEDCD1; --user-code-bg: #E8E6DC; --hljs-comment: #6E6A60; --hljs-link: #A6492A; --hljs-keyword: #A64B2A; --hljs-number: #8A5A1F; --hljs-string: #3E7563; --hljs-title: #635AA0; --hljs-type: #8C5A2E; --hljs-attribute: #3E7563; --hljs-meta: #6E6A60; --hljs-deletion: #B42318; --hljs-addition: #2B7352; --link: #A6492A !important; --link-on-tint: #9C4020 !important; }",
      "html[data-theme-id=\"user/claude-clay\"][data-theme-mode=\"dark\"] { --inline-code-bg: #1F1E1D; --inline-code-border: #34332F; --user-code-bg: #2A2926; --hljs-comment: #8F8B82; --hljs-link: #D97757; --hljs-keyword: #D97757; --hljs-number: #E0B080; --hljs-string: #8FBCAA; --hljs-title: #B9B0E3; --hljs-type: #D9A27F; --hljs-attribute: #8FBCAA; --hljs-meta: #A39E92; --hljs-deletion: #E85B60; --hljs-addition: #4CAF7D; --link: #D97757 !important; --link-on-tint: #E08A6B !important; }",
      "html[data-theme-id=\"user/claude-clay\"] .code-block-wrapper.math-tex-codeblock { background: #F3F1F8 !important; border-color: #DFDCE8 !important; }",
      "html[data-theme-id=\"user/claude-clay\"][data-theme-mode=\"dark\"] .code-block-wrapper.math-tex-codeblock { background: #211F29 !important; border-color: #35323F !important; }",
      "/* Raw $$...$$ display math renders as span.math-tex-inline--display (no wrapper); give it the same card */",
      "html[data-theme-id=\"user/ink-mono\"] .chat-text .math-tex-inline--display { background: #F2F2F2; border: 1px solid #E3E3E3; border-radius: var(--radius-md); }",
      "html[data-theme-id=\"user/ink-mono\"][data-theme-mode=\"dark\"] .chat-text .math-tex-inline--display { background: #171719; border-color: #2A2A2E; }",
      "html[data-theme-id=\"user/claude-clay\"] .chat-text .math-tex-inline--display { background: #F3F1F8; border: 1px solid #DFDCE8; border-radius: var(--radius-md); }",
      "html[data-theme-id=\"user/claude-clay\"][data-theme-mode=\"dark\"] .chat-text .math-tex-inline--display { background: #211F29; border-color: #35323F; }",
      "/* Antigravity: zenith-blue accents, deep-space navy code cards, haze-blue math cards */",
      "html[data-theme-id=\"user/antigravity\"] { --inline-code-bg: #ECF2FC; --inline-code-border: #D5E0F2; --user-code-bg: #D9E7FF; --link: #2867C8 !important; --link-on-tint: #1F55AE !important; --hljs-comment: #6A7280; --hljs-link: #2867C8; --hljs-keyword: #1E63CC; --hljs-number: #A5550A; --hljs-string: #0C7A63; --hljs-title: #6A40C0; --hljs-type: #A03B2A; --hljs-attribute: #0C7A63; --hljs-meta: #5B6472; --hljs-deletion: #C5221F; --hljs-addition: #0E7A3C; }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] { --inline-code-bg: #222733; --inline-code-border: #333A4B; --user-code-bg: #1E3158; --link: #5CC6FC !important; --link-on-tint: #8AD9FF !important; }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper:not(.math-tex-codeblock) { background: #0F173A; border-color: #243057; color: #E4EBF9; --hljs-comment: #7E8BA3; --hljs-link: #5CC6FC; --hljs-keyword: #5CC6FC; --hljs-number: #FDD663; --hljs-string: #BBE2FF; --hljs-title: #81C995; --hljs-type: #F28B82; --hljs-attribute: #81C995; --hljs-meta: #9AA0A6; --hljs-deletion: #F28B82; --hljs-addition: #81C995; }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] .code-block-wrapper:not(.math-tex-codeblock) { border-color: #2A355F; }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper:not(.math-tex-codeblock) pre code.hljs { color: #E4EBF9; }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper:not(.math-tex-codeblock) .code-block-lang { color: #9FB0D0; }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper:not(.math-tex-codeblock) .code-block-copy { color: #9FB0D0; }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper:not(.math-tex-codeblock) .code-block-copy:hover { color: #FFFFFF; }",
      "html[data-theme-id=\"user/antigravity\"] .chat-group.user .chat-text :where(:not(pre, a.markdown-file-link) > code) { background: var(--user-code-bg); }",
      "html[data-theme-id=\"user/antigravity\"] .code-block-wrapper.math-tex-codeblock { background: #F1F6FF !important; border-color: #CFE0FA !important; }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] .code-block-wrapper.math-tex-codeblock { background: #101A33 !important; border-color: #263351 !important; }",
      "html[data-theme-id=\"user/antigravity\"] .chat-text .math-tex-inline--display { background: #F1F6FF; border: 1px solid #CFE0FA; border-radius: var(--radius-md); }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] .chat-text .math-tex-inline--display { background: #101A33; border-color: #263351; }"
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  // Text selection (left-drag highlight) per personal theme. Control UI's
  // default --selection-bg is slate blue (#5a7593) with white text, which
  // clashes with both the ink-black and the warm-paper palettes.
  function ensureThemeSelectionStyle() {
    if (document.getElementById("oc-theme-selection-style")) return;
    var style = document.createElement("style");
    style.id = "oc-theme-selection-style";
    style.textContent = [
      "html[data-theme-id=\"user/ink-mono\"] { --selection-bg: #D6D6D6; --selection-fg: #111111; }",
      "html[data-theme-id=\"user/ink-mono\"][data-theme-mode=\"dark\"] { --selection-bg: #4A4A4E; --selection-fg: #FFFFFF; }",
      "html[data-theme-id=\"user/claude-clay\"] { --selection-bg: #F2C9B6; --selection-fg: #141413; }",
      "html[data-theme-id=\"user/claude-clay\"][data-theme-mode=\"dark\"] { --selection-bg: #A9553A; --selection-fg: #FFF7F1; }",
      "html[data-theme-id=\"user/antigravity\"] { --selection-bg: #CFE3FF; --selection-fg: #0B1533; }",
      "html[data-theme-id=\"user/antigravity\"][data-theme-mode=\"dark\"] { --selection-bg: #2E6BE6; --selection-fg: #FFFFFF; }"
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureResizeCursorStyle() {
    if (document.getElementById("oc-window-chrome-style")) return;
    var style = document.createElement("style");
    style.id = "oc-window-chrome-style";
    style.textContent = [
      "html.oc-resize-left, html.oc-resize-left * { cursor: ew-resize !important; }",
      "html.oc-resize-right, html.oc-resize-right * { cursor: ew-resize !important; }",
      "html.oc-resize-top, html.oc-resize-top * { cursor: ns-resize !important; }",
      "html.oc-resize-bottom, html.oc-resize-bottom * { cursor: ns-resize !important; }",
      "html.oc-resize-top-left, html.oc-resize-top-left * { cursor: nwse-resize !important; }",
      "html.oc-resize-bottom-right, html.oc-resize-bottom-right * { cursor: nwse-resize !important; }",
      "html.oc-resize-top-right, html.oc-resize-top-right * { cursor: nesw-resize !important; }",
      "html.oc-resize-bottom-left, html.oc-resize-bottom-left * { cursor: nesw-resize !important; }",
      "html.oc-resize-left *, html.oc-resize-right *, html.oc-resize-top *, html.oc-resize-bottom *, html.oc-resize-top-left *, html.oc-resize-top-right *, html.oc-resize-bottom-left *, html.oc-resize-bottom-right * { user-select: none !important; }"
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  function syncMacGlyphNudge() {
    // At fractional DPI scales (e.g. 125% => 16.25px dot, 11.25px glyph) the
    // centered SVG lands on a half-pixel boundary and paints ~0.5 physical px
    // toward the top-left. Nudge close/max glyphs by half a physical pixel.
    var dpr = window.devicePixelRatio || 1;
    var marginPhysical = ((13 - 9) / 2) * dpr;
    var frac = marginPhysical - Math.floor(marginPhysical);
    var nudge = frac > 0.05 && frac < 0.95 ? 0.5 / dpr : 0;
    document.documentElement.style.setProperty("--oc-mac-glyph-nudge", nudge.toFixed(3) + "px");
  }

  function setupWindowChrome() {
    if (document.getElementById("oc-window-controls")) return;
    ensureResizeCursorStyle();
    syncMacGlyphNudge();
    window.addEventListener("resize", syncMacGlyphNudge);
    var host = document.createElement("div");
    host.id = "oc-window-controls";
    host.setAttribute("data-oc-window-controls", "1");
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
    var shadow = host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);
    chrome.host = host;
    chrome.shadow = shadow;

    shadow.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("button[data-act]") : null;
      if (!btn) return;
      event.preventDefault();
      var act = btn.getAttribute("data-act");
      if (act === "min") post({ type: "window-minimize" });
      else if (act === "max") post({ type: "window-toggle-maximize" });
      else if (act === "close") post({ type: "window-close" });
    });

    // Top-edge hot zone + panel share one delegated pointerover/out pair so the
    // panel stays open while the pointer travels from the hot edge into it.
    shadow.addEventListener("pointerover", function (event) {
      var target = event.target;
      if (chrome.hot && chrome.hot.contains(target)) setChromeRevealed(true, "hot");
      else if (chrome.hotSide && chrome.hotSide.contains(target)) setChromeRevealed(true, "hot-side");
      else if (chrome.panel && chrome.panel.contains(target)) setChromeRevealed(true, "panel");
      else if (chrome.catch && chrome.catch.contains(target)) setChromeRevealed(true, "catch");
    });
    shadow.addEventListener("pointerout", function (event) {
      var to = event.relatedTarget;
      if (to && ((chrome.hot && chrome.hot.contains(to)) || (chrome.hotSide && chrome.hotSide.contains(to)) || (chrome.panel && chrome.panel.contains(to)) || (chrome.catch && chrome.catch.contains(to)))) return;
      scheduleChromeHide();
    });

    applyWindowLayout(resolveWindowLayout(), true);
    if (CHROME_REVEAL) {
      // Offscreen verification: exercise the real pointerover/out path, let the
      // auto-hide timer fire, then re-reveal so the capture shows the panel.
      setTimeout(function () {
        var check = { hover: false, autoHide: false, rehover: false };
        try {
          var pw = window.innerWidth, ph = window.innerHeight;
          var sideHit = chrome.layout === "mac"
            ? document.elementFromPoint(3, 100)
            : document.elementFromPoint(pw - 3, 100);
          var sideOut = chrome.layout === "mac"
            ? document.elementFromPoint(20, 100)
            : document.elementFromPoint(pw - 20, 100);
          check.sideIn = !!(sideHit && sideHit.id === "oc-window-controls");
          check.sideOut = !(sideOut && sideOut.id === "oc-window-controls");
          chrome.hot.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
          check.hover = chrome.revealed === true;
          chrome.hot.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, composed: true, relatedTarget: null }));
          setTimeout(function () {
            check.autoHide = chrome.revealed === false;
            chrome.hot.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
            check.rehover = chrome.revealed === true;
            try {
              var w = window.innerWidth, h = window.innerHeight;
              document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 1, clientY: h >> 1 }));
              var leftEl = document.elementFromPoint(1, h >> 1);
              check.cursorLeft = leftEl ? getComputedStyle(leftEl).cursor : "";
              document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: w - 2, clientY: h >> 1 }));
              var rightEl = document.elementFromPoint(w - 2, h >> 1);
              check.cursorRight = rightEl ? getComputedStyle(rightEl).cursor : "";
              document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: w >> 1, clientY: h - 2 }));
              var bottomEl = document.elementFromPoint(w >> 1, h - 2);
              check.cursorBottom = bottomEl ? getComputedStyle(bottomEl).cursor : "";
              document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: w >> 1, clientY: 100 }));
              var insideEl = chrome.layout === "mac"
                ? document.elementFromPoint(90, 40)
                : document.elementFromPoint(w - 180, 8);
              var outsideEl = chrome.layout === "mac"
                ? document.elementFromPoint(130, 30)
                : document.elementFromPoint(w - 180, 80);
              check.hotInside = !!(insideEl && insideEl.id === "oc-window-controls");
              check.hotOutside = !(outsideEl && outsideEl.id === "oc-window-controls");
              try {
                var bs = window.getComputedStyle(document.getElementById("oc-window-blur"));
                var mi = bs.maskImage || bs.webkitMaskImage || "none";
                check.blurMaskLayers = mi.split("linear-gradient").length - 1;
                check.blurMaskComposite = bs.maskComposite || bs.webkitMaskComposite || "";
              } catch (e) { check.blurMaskError = String(e); }
            } catch (e) { check.cursorError = String(e); }
            chrome.hot.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, composed: true, relatedTarget: chrome.panel }));
            setTimeout(function () {
              check.panelHold = chrome.revealed === true;
              state.chromeSelfCheck = check;
              setTimeout(function () {
                var macBtn = document.querySelector('[data-oc-layout-choice="mac"]');
                var autoBtn = document.querySelector('[data-oc-layout-choice="auto"]');
                if (!macBtn || !autoBtn) return;
                var sc = { macClick: false, macStored: "", autoClick: false, autoCleared: false };
                try {
                  macBtn.click();
                  sc.macClick = chrome.layout === "mac" && chrome.source === "manual";
                  sc.macStored = localStorage.getItem("oc.windowLayout") || "";
                  autoBtn.click();
                  sc.autoClick = chrome.layout === "windows" && chrome.source === "platform";
                  sc.autoCleared = !localStorage.getItem("oc.windowLayout");
                } catch (e) {
                  sc.error = String(e);
                }
                state.settingSelfCheck = sc;
              }, 120);
            }, 380);
          }, 380);
        } catch (e) {
          state.chromeSelfCheck = { error: String(e) };
        }
      }, 450);
    }
  }

  function resizeEdgeFromEvent(event) {
    var x = event.clientX;
    var y = event.clientY;
    var horiz = x <= 6 ? "left" : x >= window.innerWidth - 6 ? "right" : "";
    var vert = y <= 6 ? "top" : y >= window.innerHeight - 6 ? "bottom" : "";
    if (!horiz && !vert) return "";
    return horiz && vert ? vert + "-" + horiz : horiz || vert;
  }

  var RESIZE_CLASSES = [
    "oc-resize-left",
    "oc-resize-right",
    "oc-resize-top",
    "oc-resize-bottom",
    "oc-resize-top-left",
    "oc-resize-top-right",
    "oc-resize-bottom-left",
    "oc-resize-bottom-right"
  ];
  function setResizeCursor(edge) {
    var rootClass = document.documentElement.classList;
    for (var i = 0; i < RESIZE_CLASSES.length; i++) rootClass.remove(RESIZE_CLASSES[i]);
    if (edge) rootClass.add("oc-resize-" + edge);
  }

  // Edge resize for the frameless window. Capture phase wins over page targets
  // only within the 6px edge band.
  window.addEventListener(
    "pointerdown",
    function (event) {
      if (event.button !== 0) return;
      var edge = resizeEdgeFromEvent(event);
      if (!edge) return;
      event.preventDefault();
      event.stopPropagation();
      post({ type: "window-resize", edge: edge });
    },
    true
  );
  window.addEventListener(
    "pointermove",
    function (event) {
      setResizeCursor(resizeEdgeFromEvent(event));
    },
    true
  );
  window.addEventListener(
    "pointerleave",
    function () {
      setResizeCursor("");
    },
    true
  );

  // Blank areas in the top header row act as the titlebar drag zone. Header
  // components already handle their own interactive controls; we only catch
  // presses on non-interactive space.
  document.addEventListener(
    "mousedown",
    function (event) {
      if (event.button !== 0 || event.defaultPrevented) return;
      if (event.clientY > 48) return;
      if (isInteractiveTarget(event.target)) return;
      event.preventDefault();
      post({ type: "window-drag" });
    },
    false
  );
  document.addEventListener(
    "dblclick",
    function (event) {
      if (event.clientY > 48 || event.defaultPrevented) return;
      if (isInteractiveTarget(event.target)) return;
      event.preventDefault();
      post({ type: "window-toggle-maximize" });
    },
    false
  );

  // ---- Desktop notifications: toast on agent reply completion (WeChat-like) ----
  var notifyState = {
    enabled: true,
    observer: null,
    timer: null,
    wasWorking: false,
    armedKeys: {},
    notifiedKeys: {},
    sent: 0,
    skipped: 0,
    lastEvent: null,
    lastTitle: "",
    lastBody: "",
    hostSetting: null,
    hostAumid: "",
    settingObserver: null,
    settingFrame: 0,
    selfCheck: null,
    pulseTimer: null,
    lastWorkingSeen: false
  };

  // Rolling in-memory + localStorage diagnostic ring (W7-049 notify triage).
  // Local-only; helps find where a missed toast stopped when the UI is buried.
  function notifyDebug(ev, extra) {
    try {
      var ring = [];
      try { ring = JSON.parse(localStorage.getItem("oc.notifyDebug") || "[]") || []; } catch (e0) { ring = []; }
      var rec = { t: Date.now(), ev: ev };
      if (extra) {
        for (var k in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, k)) rec[k] = extra[k];
        }
      }
      ring.push(rec);
      if (ring.length > 28) ring = ring.slice(ring.length - 28);
      localStorage.setItem("oc.notifyDebug", JSON.stringify(ring));
    } catch (e) {}
  }

  try {
    if (localStorage.getItem("oc.desktopNotify") === "0") notifyState.enabled = false;
  } catch (e) {}

  function notifySnapshot() {
    return {
      enabled: notifyState.enabled,
      sent: notifyState.sent,
      skipped: notifyState.skipped,
      lastEvent: notifyState.lastEvent,
      lastTitle: notifyState.lastTitle,
      lastBodyBytes: notifyState.lastBody.length,
      hostSetting: notifyState.hostSetting,
      hostAumid: notifyState.hostAumid
    };
  }

  function collapseText(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function truncateText(value, limit) {
    var text = collapseText(value);
    if (text.length <= limit) return text;
    return text.slice(0, limit - 1).replace(/\s+$/, "") + "…";
  }

  function buildNotifyTitle(agentName, sessionTitle) {
    var parts = [];
    if (agentName) parts.push(collapseText(agentName));
    if (sessionTitle) parts.push(collapseText(sessionTitle));
    return parts.join(" · ") || "OpenClaw";
  }

  function buildNotifyBody(text) {
    var body = truncateText(text, 140);
    return body || tr("notify.body.done");
  }

  function currentChatSessionKey() {
    var el = anchorEl("chatRoot");
    return el ? (el.getAttribute("data-chat-session-key") || "") : "";
  }

  function currentSessionTitle() {
    var t = anchorEl("chatTitle");
    if (t && collapseText(t.textContent)) return collapseText(t.textContent);
    var active = anchorEl("sidebarActiveText");
    if (active && collapseText(active.textContent)) return collapseText(active.textContent);
    return "";
  }

  function currentAgentName() {
    var nameEl = anchorEl("sidebarNameText");
    var label = nameEl ? collapseText(nameEl.textContent) : "";
    if (!label) {
      var main = anchorEl("sidebarCardMain");
      label = main ? collapseText(main.getAttribute("aria-label")) : "";
    }
    // The card aria-label is like "简 (Jane) · 切换智能体"; keep only the name.
    label = label.split(" · ")[0].replace(/\s*切换智能体\s*$/, "").trim();
    return label;
  }

  function assistantExcerpt(row) {
    if (!row) return "";
    var nodes = anchorAll("chatBubbleText", row);
    for (var i = nodes.length - 1; i >= 0; i--) {
      var text = collapseText(nodes[i].innerText || nodes[i].textContent);
      if (text) return text;
    }
    return "";
  }

  function notifyIsWorking() {
    return !!anchorEl("chatStreaming");
  }

  function notifyLatestAssistantRow() {
    var rows = anchorAll("chatRowAssistant");
    return rows.length ? rows[rows.length - 1] : null;
  }

  function notifyShouldSkip(sessionKey) {
    try {
      // Prefer the host's OS-level foreground flag (window-state.focused);
      // fall back to the DOM signal when the host has not reported yet.
      var focused = typeof state.windowFocused === "boolean"
        ? state.windowFocused
        : (document.visibilityState === "visible" && document.hasFocus());
      if (focused) {
        var current = currentChatSessionKey();
        if (current && sessionKey && current === sessionKey) return true;
      }
    } catch (e) {}
    return false;
  }

  function sendDesktopNotify(payload) {
    var title = String((payload && payload.title) || "OpenClaw");
    var body = String((payload && payload.body) || "");
    var silent = !!(payload && payload.silent);
    var event = String((payload && payload.event) || "");
    var ok = post({ type: "notify", title: title, body: body, silent: silent, event: event });
    notifyDebug("post", { ok: ok, event: event, titleBytes: title.length, bodyBytes: body.length });
    notifyState.lastEvent = { ok: ok, event: event, at: Date.now(), titleBytes: title.length, bodyBytes: body.length };
    notifyState.lastTitle = title;
    notifyState.lastBody = body;
    if (ok) notifyState.sent += 1;
    else notifyState.skipped += 1;
    state.notify = notifySnapshot();
    return ok;
  }

  function notifyRunFinished(row, key, force) {
    if (!notifyState.enabled) {
      notifyDebug("skip-disabled");
      notifyState.skipped += 1;
      return;
    }
    var sessionKey = currentChatSessionKey();
    if (!force && notifyShouldSkip(sessionKey)) {
      notifyDebug("skip-focused", {
        hostFocused: state.windowFocused, vis: document.visibilityState,
        hf: document.hasFocus(), cur: !!sessionKey, target: !!key
      });
      notifyState.skipped += 1;
      return;
    }
    var title = buildNotifyTitle(currentAgentName(), currentSessionTitle());
    var body = buildNotifyBody(assistantExcerpt(row));
    sendDesktopNotify({ event: "agent-finished", title: title, body: body, silent: false });
  }

  function checkNotifyRuns(force) {
    notifyState.timer = null;
    var streaming = anchorAll("agentRunStreaming");
    for (var i = 0; i < streaming.length; i++) {
      var k = streaming[i].getAttribute("data-chat-row-key");
      if (k) notifyState.armedKeys[k] = true;
    }
    var working = notifyIsWorking();
    if (working !== notifyState.lastWorkingSeen) {
      notifyState.lastWorkingSeen = working;
      notifyDebug("working", {
        w: working ? 1 : 0, was: notifyState.wasWorking ? 1 : 0,
        chat: !!anchorEl("chatRoot"),
        vis: document.visibilityState, hf: document.hasFocus(), hostFocused: state.windowFocused
      });
    }
    if (working) {
      notifyState.wasWorking = true;
      return;
    }
    if (!notifyState.wasWorking) return;
    notifyState.wasWorking = false;
    // Only treat as completion when the chat view is actually mounted.
    if (!anchorEl("chatRoot")) {
      notifyDebug("abort-nochat");
      return;
    }
    var row = notifyLatestAssistantRow();
    var key = row ? (row.getAttribute("data-chat-row-key") || "") : "";
    if (!key) {
      var keys = Object.keys(notifyState.armedKeys);
      key = keys.length ? keys[keys.length - 1] : "";
    }
    if (!key) {
      notifyDebug("abort-nokey");
      return;
    }
    if (notifyState.notifiedKeys[key]) {
      notifyDebug("skip-dup");
      return;
    }
    notifyState.notifiedKeys[key] = true;
    notifyRunFinished(row, key, force === true);
  }

  function scheduleNotifyCheck() {
    if (notifyState.timer) clearTimeout(notifyState.timer);
    notifyState.timer = setTimeout(checkNotifyRuns, 220);
  }

  function buildNotifySection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-notifications";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.notify.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.notify.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row settings-row--toggle">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.notify.session")) + '</span>' +
      '<span class="settings-row__desc" data-oc-notify-status>' + usageEsc(tr("set.notify.status.checking")) + '</span></div>' +
      '<div class="settings-row__control"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" role="switch" aria-label="' + usageEsc(tr("set.notify.session")) + '" data-oc-notify-toggle><span class="settings-toggle__control" aria-hidden="true"></span></label></div>' +
      '</div><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.notify.test")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.notify.test.desc")) + '</span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-notify-test>' + usageEsc(tr("set.notify.test.btn")) + '</button></div>' +
      '</div></div>';
    return section;
  }

  function notifySettingLabel() {
    var setting = notifyState.hostSetting;
    if (setting === null) return tr("set.notify.status.checking");
    if (setting === 0) return tr("set.notify.status.on");
    if (setting === 1) return tr("set.notify.status.off");
    if (setting === 2) return tr("set.notify.status.global");
    if (setting === 3 || setting === 4) return tr("set.notify.status.policy");
    return tr("set.notify.status.unknown", { n: setting });
  }

  function syncNotifySetting() {
    var section = document.getElementById("settings-evolution-notifications");
    if (!section) return;
    var toggle = section.querySelector("[data-oc-notify-toggle]");
    if (toggle) {
      toggle.checked = notifyState.enabled;
      toggle.setAttribute("aria-checked", notifyState.enabled ? "true" : "false");
    }
    var status = section.querySelector("[data-oc-notify-status]");
    if (status) {
      var label = notifySettingLabel();
      if (status.textContent !== label) status.textContent = label;
    }
  }

  function scheduleNotifySetting() {
    if (notifyState.settingFrame) return;
    notifyState.settingFrame = requestAnimationFrame(function () {
      notifyState.settingFrame = 0;
      syncNotifySetting();
    });
  }

  function setupDesktopNotify() {
    document.addEventListener("change", function (event) {
      var target = event.target;
      if (!target || !target.matches || !target.matches("[data-oc-notify-toggle]")) return;
      notifyState.enabled = !!target.checked;
      try {
        if (notifyState.enabled) localStorage.removeItem("oc.desktopNotify");
        else localStorage.setItem("oc.desktopNotify", "0");
      } catch (e) {}
      state.notify = notifySnapshot();
      syncNotifySetting();
    });
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-notify-test]") : null;
      if (!btn) return;
      event.preventDefault();
      sendDesktopNotify({
        event: "test",
        title: buildNotifyTitle(currentAgentName(), tr("notify.test.title")),
        body: tr("notify.test.body"),
        silent: false
      });
    });
    if (!notifyState.observer) {
      notifyState.observer = new MutationObserver(scheduleNotifyCheck);
      notifyState.observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-chat-streaming", "data-chat-row-key"]
      });
    }
    if (!notifyState.pulseTimer) {
      // Fallback pulse: DOM mutations can arrive faster than the 220 ms
      // debounce during streaming, which would starve the working-state arm.
      notifyState.pulseTimer = setInterval(function () {
        if (!anchorEl("chatRoot")) return;
        if (!notifyState.wasWorking && !notifyIsWorking()) return;
        checkNotifyRuns(false);
      }, 1200);
    }
    notifyDebug("setup", {
      enabled: notifyState.enabled, hostFocused: state.windowFocused,
      vis: document.visibilityState, hf: document.hasFocus()
    });
    scheduleNotifyCheck();
    post({ type: "notify-status" });
    state.notify = notifySnapshot();
  }

  function notifySelfCheck() {
    if (!HOST_OFFSCREEN) return null;
    var out = { builder: {}, title: "", truncate: "", sampleTitle: "", sectionId: "settings-evolution-notifications" };
    try {
      out.builder = {
        title: buildNotifyTitle("简 Jane", "Main session"),
        body: buildNotifyBody("第一行\n\n第二行   第三行"),
        emptyBody: buildNotifyBody("   ")
      };
      var longText = "";
      for (var i = 0; i < 200; i++) longText += "字";
      out.truncate = truncateText(longText, 140);
      out.sampleTitle = buildNotifyTitle("", "");
      out.agentName = currentAgentName();
      out.sessionTitle = currentSessionTitle();
      out.liveTitle = buildNotifyTitle(out.agentName, out.sessionTitle);
      out.autoTitle = tr("notify.body.done");
      out.detectWhileFocusedSkips = notifyShouldSkip(currentChatSessionKey());
    } catch (e) {
      out.error = String(e);
    }
    if (NOTIFY_TEST) {
      out.testSent = sendDesktopNotify({
        event: "selftest",
        title: buildNotifyTitle(currentAgentName(), tr("notify.selftest.title")),
        body: tr("notify.test.body"),
        silent: false
      });
      out.lastEvent = notifyState.lastEvent;
      // Simulate the completion transition on a detached probe row so the
      // working -> finished detector is exercised end-to-end.
      var probe = document.createElement("div");
      probe.className = "chat";
      probe.setAttribute("data-chat-session-key", "oc-notify-probe");
      probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;";
      probe.innerHTML = '<div class="chat-group assistant chat-group--working" data-chat-row-key="agent-run:probe" data-chat-streaming="true"><div class="chat-group-messages"><div class="chat-bubble"><div class="chat-text">' + usageEsc(tr("notify.selftest.sample")) + '</div></div></div></div>';
      document.body.appendChild(probe);
      var row = anchorEl("chatRowAssistant", probe);
      try {
        var saved = {
          wasWorking: notifyState.wasWorking,
          armed: notifyState.armedKeys,
          notified: notifyState.notifiedKeys,
          sentBefore: notifyState.sent
        };
        notifyState.wasWorking = false;
        notifyState.armedKeys = {};
        notifyState.notifiedKeys = {};
        // Force the detector to look at the probe row.
        var latest = anchorAll("chatRowAssistant");
        var original = notifyLatestAssistantRow;
        notifyLatestAssistantRow = function () { return row; };
        checkNotifyRuns(true);
        row.classList.remove("chat-group--working");
        row.removeAttribute("data-chat-streaming");
        var sentAfterArm = notifyState.sent;
        checkNotifyRuns(true);
        out.simulated = {
          armed: Object.keys(notifyState.armedKeys).length,
          sentAfterArm: sentAfterArm,
          sentAfterFinish: notifyState.sent - saved.sentBefore,
          lastEvent: notifyState.lastEvent,
          skipIfFocused: notifyShouldSkip(currentChatSessionKey()),
          focused: document.hasFocus(),
          visibility: document.visibilityState
        };
        notifyLatestAssistantRow = original;
        notifyState.wasWorking = saved.wasWorking;
        notifyState.armedKeys = saved.armed;
        notifyState.notifiedKeys = saved.notified;
      } catch (e) {
        out.simulateError = String(e);
      }
      try { probe.remove(); } catch (e) {}
    }
    notifyState.selfCheck = out;
    state.notify = notifySnapshot();
    return out;
  }

  // ---- OpenClawEvolution settings page (single home for all custom features) ----
  var EVOLUTION_PATH = "/settings/openclaw-evolution";
  var evolutionState = { active: false, syncing: false, observer: null, timer: 0 };

  function isEvolutionPath() {
    return location.pathname === EVOLUTION_PATH ||
      location.pathname.indexOf(EVOLUTION_PATH + "/") === 0;
  }

  var OC_THEMES = {"codex": {"title": "墨白 Ink · 极简黑白", "desc": "Codex 风极简黑白：纸白底、墨黑主色与唯一强调、发丝级灰边框；只改配色与发光层级，排版与字体保持原样。", "light": {"background": "#FAFAFA", "foreground": "#111111", "card": "#FFFFFF", "card-foreground": "#111111", "popover": "#FFFFFF", "popover-foreground": "#111111", "primary": "#111111", "primary-foreground": "#FFFFFF", "secondary": "#F2F2F2", "secondary-foreground": "#262626", "muted": "#EFEFEF", "muted-foreground": "#6B6B6B", "accent": "#111111", "accent-foreground": "#FFFFFF", "destructive": "#D92D20", "destructive-foreground": "#FFFFFF", "border": "#EAEAEA", "input": "#E3E3E3", "ring": "#111111", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}, "dark": {"background": "#0B0B0C", "foreground": "#EDEDED", "card": "#121214", "card-foreground": "#EDEDED", "popover": "#171719", "popover-foreground": "#F2F2F2", "primary": "#F2F2F2", "primary-foreground": "#0B0B0C", "secondary": "#1C1C1F", "secondary-foreground": "#E5E5E5", "muted": "#17171A", "muted-foreground": "#9A9A9F", "accent": "#F2F2F2", "accent-foreground": "#0B0B0C", "destructive": "#E03A3E", "destructive-foreground": "#FFFFFF", "border": "#232326", "input": "#2A2A2E", "ring": "#F2F2F2", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}}, "claude": {"title": "暖纸陶土 · Clay", "desc": "Claude 风暖纸陶土橙（方案 A）：象牙纸底、墨字、陶土橙主按钮与暖灰阶；只改配色，不改排版与字体。", "light": {"background": "#FAF9F5", "foreground": "#141413", "card": "#FFFFFF", "card-foreground": "#141413", "popover": "#FFFFFF", "popover-foreground": "#141413", "primary": "#C6613F", "primary-foreground": "#FFFFFF", "secondary": "#F5F4ED", "secondary-foreground": "#30302E", "muted": "#F0EEE6", "muted-foreground": "#5E5D59", "accent": "#D97757", "accent-foreground": "#141413", "destructive": "#C0392B", "destructive-foreground": "#FFFFFF", "border": "#DEDCD1", "input": "#E8E6DC", "ring": "#C46849", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}, "dark": {"background": "#141413", "foreground": "#FAF9F5", "card": "#1A1918", "card-foreground": "#FAF9F5", "popover": "#1F1E1D", "popover-foreground": "#FAF9F5", "primary": "#D97757", "primary-foreground": "#141413", "secondary": "#30302E", "secondary-foreground": "#FAF9F5", "muted": "#262624", "muted-foreground": "#B0AEA5", "accent": "#D97757", "accent-foreground": "#141413", "destructive": "#E5484D", "destructive-foreground": "#141413", "border": "#30302E", "input": "#3D3D3A", "ring": "#D97757", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}}, "antigravity": {"title": "天穹蓝 · Antigravity", "desc": "Google Antigravity 风电光蓝：浅蓝灰纸/深空蓝黑、天穹蓝 #3186FF 强调、深空海军蓝代码卡；只改配色，不改排版与字体。", "light": {"background": "#F8F9FC", "foreground": "#121317", "card": "#FFFFFF", "card-foreground": "#121317", "popover": "#FFFFFF", "popover-foreground": "#121317", "primary": "#121317", "primary-foreground": "#FFFFFF", "secondary": "#F1F4F9", "secondary-foreground": "#1A1D23", "muted": "#E9EDF4", "muted-foreground": "#45474D", "accent": "#3186FF", "accent-foreground": "#0B1533", "destructive": "#D93025", "destructive-foreground": "#FFFFFF", "border": "#DFE4EC", "input": "#D3DAE6", "ring": "#3186FF", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}, "dark": {"background": "#121317", "foreground": "#E8EAED", "card": "#1B1C20", "card-foreground": "#E8EAED", "popover": "#24262B", "popover-foreground": "#E8EAED", "primary": "#E8EAED", "primary-foreground": "#121317", "secondary": "#24262B", "secondary-foreground": "#E8EAED", "muted": "#202227", "muted-foreground": "#B2BBC5", "accent": "#5CC6FC", "accent-foreground": "#081226", "destructive": "#EA4335", "destructive-foreground": "#121317", "border": "#2C2F36", "input": "#383C45", "ring": "#5CC6FC", "font-sans": "\"Instrument Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif", "font-mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, \"SF Mono\", Menlo, Monaco, Consolas, monospace"}}};
  // ===== OCE built-in themes: codex / claude / antigravity (no gateway theme files needed) =====
  function ocThemeSaved() {
    try {
      var v = localStorage.getItem("oc.theme");
      if (v === "codex" || v === "claude" || v === "antigravity") return v;
    } catch (e) {}
    return "";
  }
  function ocTheme() { return ocThemeSaved() || "auto"; }
  function ocThemeVarMap(mode, t) {
    var light = mode === "light", ink = light ? "black" : "white";
    return [
      ["bg", t.background],
      ["bg-accent", "color-mix(in srgb, var(--bg) 88%, var(--card) 12%)"],
      ["bg-elevated", t.card],
      ["bg-hover", "color-mix(in srgb, var(--muted) 68%, var(--bg) 32%)"],
      ["bg-muted", t.muted],
      ["bg-content", "color-mix(in srgb, var(--bg) 92%, var(--card) 8%)"],
      ["card", t.card],
      ["card-foreground", t["card-foreground"]],
      ["card-highlight", "color-mix(in srgb, var(--text) " + (light ? 3 : 5) + "%, transparent)"],
      ["popover", t.popover],
      ["popover-foreground", t["popover-foreground"]],
      ["panel", t.background],
      ["panel-strong", t.card],
      ["panel-hover", "color-mix(in srgb, var(--card) 76%, var(--muted) 24%)"],
      ["chrome", "color-mix(in srgb, var(--bg) 96%, transparent)"],
      ["chrome-strong", "color-mix(in srgb, var(--bg) 98%, transparent)"],
      ["text", t.foreground],
      ["text-strong", t.foreground],
      ["chat-text", t.foreground],
      ["muted", t["muted-foreground"]],
      ["muted-strong", "color-mix(in srgb, var(--muted) 84%, var(--text) 16%)"],
      ["muted-foreground", t["muted-foreground"]],
      ["border", t.border],
      ["border-strong", "color-mix(in srgb, var(--border) 72%, var(--text) 28%)"],
      ["border-hover", "color-mix(in srgb, var(--border) 55%, var(--text) 45%)"],
      ["input", t.input],
      ["ring", t.ring],
      ["accent", t.accent],
      ["accent-hover", "color-mix(in srgb, var(--accent) 82%, " + ink + " 18%)"],
      ["accent-muted", t.accent],
      ["accent-subtle", "color-mix(in srgb, var(--accent) " + (light ? 10 : 16) + "%, transparent)"],
      ["accent-foreground", t["accent-foreground"]],
      ["accent-glow", "color-mix(in srgb, var(--accent) " + (light ? 18 : 30) + "%, transparent)"],
      ["primary", t.primary],
      ["primary-foreground", t["primary-foreground"]],
      ["secondary", t.secondary],
      ["secondary-foreground", t["secondary-foreground"]],
      ["accent-2", t.primary],
      ["accent-2-muted", "color-mix(in srgb, var(--accent-2) 72%, transparent)"],
      ["accent-2-subtle", "color-mix(in srgb, var(--accent-2) " + (light ? 8 : 12) + "%, transparent)"],
      ["destructive", t.destructive],
      ["destructive-foreground", t["destructive-foreground"]],
      ["danger", t.destructive],
      ["danger-muted", "color-mix(in srgb, var(--danger) 75%, transparent)"],
      ["danger-subtle", "color-mix(in srgb, var(--danger) " + (light ? 8 : 12) + "%, transparent)"],
      ["focus", "color-mix(in srgb, var(--ring) " + (light ? 14 : 22) + "%, transparent)"],
      ["focus-ring", "0 0 0 2px var(--bg), 0 0 0 3px color-mix(in srgb, var(--ring) " + (light ? 70 : 80) + "%, transparent)"],
      ["focus-glow", "0 0 0 2px var(--bg), 0 0 0 3px var(--ring), 0 0 16px var(--accent-glow)"],
      ["font-body", t["font-sans"]],
      ["font-display", t["font-sans"]],
      ["mono", t["font-mono"]],
      ["grid-line", "color-mix(in srgb, var(--text) " + (light ? 4 : 3) + "%, transparent)"]
    ];
  }
  function ensureOcThemeStyle() {
    if (document.getElementById("oc-theme-custom")) return;
    var css = [];
    Object.keys(OC_THEMES).forEach(function (name) {
      var th = OC_THEMES[name];
      ["light", "dark"].forEach(function (mode) {
        var sel = 'html[data-oc-theme="' + name + '"]' + (mode === "dark" ? '[data-theme-mode="dark"]' : ':not([data-theme-mode="dark"])');
        var decls = ocThemeVarMap(mode, th[mode]).map(function (kv) { return "--" + kv[0] + ":" + kv[1] + " !important"; }).join(";");
        css.push(sel + "{" + decls + "}");
      });
    });
    var st = document.createElement("style");
    st.id = "oc-theme-custom";
    st.textContent = css.join("\n");
    (document.head || document.documentElement).appendChild(st);
  }
  function ensureOcThemeExtras() {
    if (document.getElementById("oc-theme-custom-extras")) return;
    var src = "";
    ["oc-theme-bubbles-style", "oc-theme-code-style", "oc-theme-selection-style"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.textContent) src += "\n" + el.textContent;
    });
    if (!src) return;
    src = src.replace(/html\[data-theme-id="user\/ink-mono"\]/g, 'html[data-oc-theme="codex"]')
      .replace(/html\[data-theme-id="user\/claude-clay"\]/g, 'html[data-oc-theme="claude"]')
      .replace(/html\[data-theme-id="user\/antigravity"\]/g, 'html[data-oc-theme="antigravity"]');
    var st = document.createElement("style");
    st.id = "oc-theme-custom-extras";
    st.textContent = src;
    (document.head || document.documentElement).appendChild(st);
  }
  function applyOcTheme() {
    var name = ocThemeSaved();
    var rootEl = document.documentElement;
    if (!name) {
      rootEl.removeAttribute("data-oc-theme");
      var old = document.getElementById("oc-theme-custom");
      if (old) old.remove();
      return;
    }
    ensureThemeBubbleStyle();
    ensureThemeCodeStyle();
    ensureThemeSelectionStyle();
    ensureOcThemeStyle();
    ensureOcThemeExtras();
    rootEl.setAttribute("data-oc-theme", name);
  }
  function setOcTheme(name) {
    if (name !== "codex" && name !== "claude" && name !== "antigravity") name = "";
    try {
      if (name) localStorage.setItem("oc.theme", name); else localStorage.removeItem("oc.theme");
    } catch (e) {}
    applyOcTheme();
    syncThemeChoiceSection();
  }
  function syncThemeChoiceSection() {
    var sec = document.getElementById("settings-evolution-themes");
    if (!sec) return;
    var cur = ocTheme();
    var btns = sec.querySelectorAll("[data-oc-theme-choice]");
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute("data-oc-theme-choice") === cur;
      btns[i].classList.toggle("settings-segmented__btn--active", on);
      btns[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
  }
  function setupOcThemeSetting() {
    try {
      var q = new URLSearchParams(location.search).get("ocTheme");
      if (HOST_OFFSCREEN && (q === "codex" || q === "claude" || q === "antigravity")) setOcTheme(q);
    } catch (e) {}
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-theme-choice]") : null;
      if (!btn) return;
      event.preventDefault();
      setOcTheme(btn.getAttribute("data-oc-theme-choice"));
    });
  }
  function ocThemeSelfCheck() {
    if (!HOST_OFFSCREEN) return null;
    var out = { cases: {} };
    var prevSaved = "";
    try { prevSaved = localStorage.getItem("oc.theme") || ""; } catch (e) {}
    var rootEl = document.documentElement;
    try {
      ["codex", "claude", "antigravity", ""].forEach(function (name) {
        setOcTheme(name || "");
        var key = name || "auto";
        out.cases[key] = {
          attr: rootEl.getAttribute("data-oc-theme"),
          bg: getComputedStyle(rootEl).getPropertyValue("--bg").trim(),
          accent: getComputedStyle(rootEl).getPropertyValue("--accent").trim(),
          style: !!document.getElementById("oc-theme-custom"),
          extras: !!document.getElementById("oc-theme-custom-extras")
        };
      });
    } catch (e) { out.error = String(e); }
    try { if (prevSaved) localStorage.setItem("oc.theme", prevSaved); else localStorage.removeItem("oc.theme"); } catch (e) {}
    applyOcTheme();
    syncThemeChoiceSection();
    return out;
  }
  function buildThemeSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-themes";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.theme.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.theme.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.theme.appearance")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.theme.current", { name: document.documentElement.getAttribute("data-theme-id") || "Claw" })) + '</span></div>' +
      '<div class="settings-row__control"><a class="btn btn--sm" href="/settings/appearance" data-oc-evolution-native-link>' + usageEsc(tr("set.theme.open")) + '</a></div>' +
      '</div></div>' +
      '<div class="settings-group"><div class="settings-row settings-row--stacked-on-narrow" data-oc-preview="theme" data-oc-preview-arg="auto">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.theme.oc")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.theme.oc.desc")) + '</span></div>' +
      '<div class="settings-row__control"><div role="radiogroup" aria-orientation="horizontal" class="settings-segmented" aria-label="' + usageEsc(tr("set.theme.oc")) + '">' +
      '<button type="button" class="settings-segmented__btn" data-oc-theme-choice="auto" data-oc-preview="theme" data-oc-preview-arg="auto">' + usageEsc(tr("set.theme.auto")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-theme-choice="codex" data-oc-preview="theme" data-oc-preview-arg="codex">codex</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-theme-choice="claude" data-oc-preview="theme" data-oc-preview-arg="claude">claude</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-theme-choice="antigravity" data-oc-preview="theme" data-oc-preview-arg="antigravity">antigravity</button>' +
      '</div></div></div></div>';
    syncThemeChoiceSection();
    return section;
  }

  // ===== In-app updates (W7-079): check release, apply data pack / new client =====
  function updateCurrentText() {
    var u = state.update || {};
    var cur = u.current || {};
    var app = cur.app || state.revision || "";
    var data = cur.data || "";
    return app + (data ? (" · data " + data) : "");
  }
  function updateStatusText() {
    var u = state.update || {};
    if (u.applying === "data") return tr("set.update.applying");
    if (u.applying === "app") return tr("set.update.applying");
    if (u.checking) return tr("set.update.checking");
    if (u.message) return u.message;
    var r = u.result;
    if (!r) return "";
    if (!r.ok) return tr("set.update.failed", { err: r.error || "unknown" });
    if (!r.hasApp && !r.hasData) return tr("set.update.upToDate");
    var parts = [];
    if (r.hasData) parts.push("data " + ((r.latest || {}).data || ""));
    if (r.hasApp) parts.push("app " + ((r.latest || {}).app || ""));
    return tr("set.update.available") + "：" + parts.join(" / ");
  }
  function syncUpdateSection() {
    var sec = document.getElementById("settings-evolution-updates");
    if (!sec) return;
    var cur = sec.querySelector("[data-oc-update-current]");
    if (cur) cur.textContent = updateCurrentText();
    var st = sec.querySelector("[data-oc-update-status]");
    if (st) st.textContent = updateStatusText();
    var r = (state.update || {}).result;
    var hasData = !!(r && r.ok && r.hasData);
    var hasApp = !!(r && r.ok && r.hasApp);
    var db = sec.querySelector("[data-oc-update-apply-data]");
    var ab = sec.querySelector("[data-oc-update-apply-app]");
    if (db) db.disabled = !hasData || !!state.update.applying;
    if (ab) ab.disabled = !hasApp || !!state.update.applying;
  }
  function buildUpdateSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-updates";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.update.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.update.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.update.current")) + '</span>' +
      '<span class="settings-row__desc" data-oc-update-current></span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-update-check>' + usageEsc(tr("set.update.check")) + '</button></div>' +
      '</div><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.update.available")) + '</span>' +
      '<span class="settings-row__desc" data-oc-update-status></span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-update-apply-data disabled>' + usageEsc(tr("set.update.data.btn")) + '</button>' +
      '<button type="button" class="btn btn--sm" data-oc-update-apply-app disabled>' + usageEsc(tr("set.update.app.btn")) + '</button></div>' +
      '</div></div>' +
      '<div class="settings-group"><div class="settings-row settings-row--stacked-on-narrow">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.update.token")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.update.token.desc")) + '</span></div>' +
      '<div class="settings-row__control"><input type="password" class="settings-input" style="width:190px" autocomplete="off" spellcheck="false" placeholder="' + usageEsc(tr("set.update.token.ph")) + '" data-oc-update-token>' +
      '<button type="button" class="btn btn--sm" data-oc-update-token-save>' + usageEsc(tr("set.update.token.save")) + '</button></div>' +
      '</div></div>';
    syncUpdateSection();
    return section;
  }
  function checkUpdate() {
    if (HOST_OFFSCREEN && location.search.indexOf("ocUpdateCheck=1") < 0 && location.search.indexOf("ocNoAutoUpdate=1") >= 0) return;
    state.update = state.update || { result: null, applying: "", message: "", checking: false };
    if (state.update.checking) return;
    state.update.checking = true;
    state.update.message = "";
    syncUpdateSection();
    post({ type: "update-check" });
    setTimeout(function () {
      if (state.update && state.update.checking) {
        state.update.checking = false;
        state.update.message = tr("set.update.failed", { err: "timeout" });
        syncUpdateSection();
      }
    }, 45000);
  }
  function applyUpdate(target) {
    state.update = state.update || { result: null, applying: "", message: "", checking: false };
    state.update.applying = target;
    state.update.message = "";
    syncUpdateSection();
    post({ type: "update-apply", target: target });
    setTimeout(function () {
      if (state.update && state.update.applying === target) {
        state.update.applying = "";
        state.update.message = tr("set.update.failed", { err: "timeout" });
        syncUpdateSection();
      }
    }, 900000);
  }
  function saveUpdateToken(token) {
    post({ type: "update-set-token", token: token || "" });
    state.update = state.update || { result: null, applying: "", message: "", checking: false };
    state.update.message = tr("set.update.token.saved");
    syncUpdateSection();
  }
  function onUpdateMessage(data) {
    state.update = state.update || { result: null, applying: "", message: "", checking: false };
    if (data.type === "update-result") {
      state.update.checking = false;
      state.update.result = data;
      syncUpdateSection();
      return;
    }
    if (data.type === "update-apply-result") {
      state.update.applying = "";
      if (data.ok) {
        if (data.target === "data") {
          state.update.message = tr("set.update.done.data");
        } else {
          state.update.message = tr("set.update.done.app");
        }
      } else {
        state.update.message = tr("set.update.failed", { err: data.error || "unknown" });
      }
      syncUpdateSection();
    }
  }
  function setupUpdateSetting() {
    document.addEventListener("click", function (event) {
      var t = event.target;
      if (!t || !t.closest) return;
      var b = t.closest("[data-oc-update-check]");
      if (b) { event.preventDefault(); checkUpdate(); return; }
      b = t.closest("[data-oc-update-apply-data]");
      if (b) { event.preventDefault(); applyUpdate("data"); return; }
      b = t.closest("[data-oc-update-apply-app]");
      if (b) { event.preventDefault(); applyUpdate("app"); return; }
      b = t.closest("[data-oc-update-token-save]");
      if (b) {
        event.preventDefault();
        var sec = document.getElementById("settings-evolution-updates");
        var inp = sec && sec.querySelector("[data-oc-update-token]");
        saveUpdateToken(inp ? inp.value : "");
      }
    });
    try {
      var qs = new URLSearchParams(location.search);
      if (HOST_OFFSCREEN && qs.get("ocUpdateCheck") === "1") setTimeout(checkUpdate, 1400);
      var applyTest = qs.get("ocUpdateApply");
      if (HOST_OFFSCREEN && (applyTest === "data" || applyTest === "app")) {
        try {
          if (!sessionStorage.getItem("oc.updateApplyTest")) {
            sessionStorage.setItem("oc.updateApplyTest", applyTest);
            setTimeout(function () { applyUpdate(applyTest); }, 2400);
          }
        } catch (e) {}
      }
      if (qs.get("ocNoAutoUpdate") !== "1") setTimeout(function () { checkUpdate(); }, 6000);
    } catch (e) {}
  }

  function buildAboutSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-about";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.about.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.about.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.about.version")) + '</span>' +
      '<span class="settings-row__desc">' + (state.revision || "") + ' · rust-webview-host</span></div>' +
      '<div class="settings-row__control"><span class="settings-status settings-status--ok"><span class="settings-status__dot"></span>' + usageEsc(tr("set.about.running")) + '</span></div>' +
      '</div></div>';
    return section;
  }

  var quotaImportNotice = "";

  function quotaImportSummary() {
    if (quotaImportNotice) return quotaImportNotice;
    var list = readImportedQuota();
    if (!list.length) {
      return tr("set.quota.import.none");
    }
    var parts = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      parts.push(r.name + (r.percent != null ? " " + r.percent + "%" : (r.detail ? " · " + r.detail : "")));
    }
    return tr("set.quota.import.ok", { n: list.length, list: parts.join(tr("set.quota.list.sep")) });
  }

  function buildQuotaSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-quota";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.quota.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.quota.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row settings-row--toggle">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.quota.show")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.quota.show.desc")) + '</span></div>' +
      '<div class="settings-row__control"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" role="switch" aria-label="' + usageEsc(tr("set.quota.show")) + '" data-oc-quota-toggle><span class="settings-toggle__control" aria-hidden="true"></span></label></div>' +
      '</div><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.quota.accounts")) + '</span>' +
      '<span class="settings-row__desc" data-oc-quota-accounts>' + usageEsc(tr("set.quota.accounts.default")) + '</span></div>' +
      '<div class="settings-row__control"><a class="btn btn--sm" href="/settings/model-providers" data-oc-evolution-native-link data-oc-quota-models>' + usageEsc(tr("set.quota.models")) + '</a></div>' +
      '</div><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.quota.opencode")) + '</span>' +
      '<span class="settings-row__desc" data-oc-quota-opencode>' + usageEsc(tr("set.quota.opencode.default")) + '</span></div>' +
      '<div class="settings-row__control"><input type="password" class="settings-input" style="width:190px" placeholder="' + usageEsc(tr("set.quota.opencode.placeholder")) + '" autocomplete="off" spellcheck="false" data-oc-quota-opencode-key><button type="button" class="btn btn--sm" data-oc-quota-opencode-save>' + usageEsc(tr("set.quota.save")) + '</button><button type="button" class="btn btn--sm" data-oc-quota-opencode-clear>' + usageEsc(tr("set.quota.clear")) + '</button></div>' +
      '</div><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.quota.import")) + '</span>' +
      '<span class="settings-row__desc" data-oc-quota-info>' + usageEsc(tr("set.quota.import.default")) + '</span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-quota-import>' + usageEsc(tr("set.quota.import.btn")) + '</button><button type="button" class="btn btn--sm" data-oc-quota-clear>' + usageEsc(tr("set.quota.clear")) + '</button></div>' +
      '</div></div>';
    return section;
  }

  function quotaAccountsSummary() {
    var acc = usageState.accounts || [];
    if (!acc.length) {
      return tr("set.quota.accounts.none");
    }
    var parts = [];
    for (var i = 0; i < acc.length; i++) {
      parts.push(tr("set.quota.account.fmt", { name: acc[i].name, note: acc[i].note || acc[i].detail || "" }));
    }
    return tr("set.quota.accounts.list", { list: parts.join(tr("set.quota.accounts.sep")) });
  }

  function quotaOpencodeSummary() {
    var src = opencodeKeySource();
    if (!src) {
      return tr("set.quota.opencode.empty");
    }
    if (usageState.opencode) {
      return tr(src === "env" ? "set.quota.opencode.connected.env" : "set.quota.opencode.connected", { detail: usageState.opencode.note || usageState.opencode.detail });
    }
    if (usageState.opencodeError) {
      return tr("set.quota.opencode.fail", { err: usageState.opencodeError });
    }
    if (usageState.opencodeLoading) return tr("set.quota.opencode.loading");
    return tr("set.quota.opencode.saved");
  }

  function syncQuotaSection() {
    var section = document.getElementById("settings-evolution-quota");
    if (!section) return;
    var toggle = section.querySelector("[data-oc-quota-toggle]");
    if (toggle) toggle.checked = usagePrefsEnabled();
    var accounts = section.querySelector("[data-oc-quota-accounts]");
    if (accounts) accounts.textContent = quotaAccountsSummary();
    var oc = section.querySelector("[data-oc-quota-opencode]");
    if (oc) oc.textContent = quotaOpencodeSummary();
    var keyInput = section.querySelector("[data-oc-quota-opencode-key]");
    if (keyInput) keyInput.placeholder = opencodeKeySource() === "settings" ? tr("set.quota.opencode.placeholder.saved") : tr("set.quota.opencode.placeholder");
    var info = section.querySelector("[data-oc-quota-info]");
    if (info) info.textContent = quotaImportSummary();
  }

  function setupQuotaSetting() {
    document.addEventListener("change", function (event) {
      var target = event.target;
      if (!target || !target.matches || !target.matches("[data-oc-quota-toggle]")) return;
      try {
        if (target.checked) localStorage.removeItem("oc.usageCard");
        else localStorage.setItem("oc.usageCard", "0");
      } catch (e) {}
      ensureUsageCard();
      ensureGreeting();
      syncQuotaSection();
    });
    document.addEventListener("click", function (event) {
      var t = event.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-oc-quota-import]")) {
        event.preventDefault();
        pickQuotaImportFile();
        return;
      }
      if (t.closest("[data-oc-quota-opencode-save]")) {
        event.preventDefault();
        var sec = document.getElementById("settings-evolution-quota");
        var inp = sec ? sec.querySelector("[data-oc-quota-opencode-key]") : null;
        var v = inp ? String(inp.value || "").trim() : "";
        if (!v) return;
        try { localStorage.setItem("oc.opencodeKey", v); } catch (e) {}
        if (inp) inp.value = "";
        usageState.opencodeError = "";
        loadOpencodeUsage();
        syncQuotaSection();
        return;
      }
      if (t.closest("[data-oc-quota-opencode-clear]")) {
        event.preventDefault();
        try { localStorage.removeItem("oc.opencodeKey"); } catch (e) {}
        usageState.opencode = null;
        usageState.opencodeError = "";
        loadOpencodeUsage();
        syncQuotaSection();
        return;
      }
      if (t.closest("[data-oc-quota-clear]")) {
        event.preventDefault();
        quotaImportNotice = "";
        try { localStorage.removeItem("oc.quotaImport"); } catch (e) {}
        usageState.imported = readImportedQuota();
        renderUsageCard();
        syncQuotaSection();
      }
    });
  }

  // ===== Language switcher row (W7-048b) =====
  function buildLanguageSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-language";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.lang.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.lang.desc")) + '</p>' +
      '<div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.lang.title")) + '</span>' +
      '<span class="settings-row__desc" data-oc-locale-info></span></div>' +
      '<div class="settings-row__control"><div role="radiogroup" aria-orientation="horizontal" class="settings-segmented" aria-label="' + usageEsc(tr("set.lang.head")) + '">' +
      '<button type="button" class="settings-segmented__btn" data-oc-locale-choice="auto">' + usageEsc(tr("set.lang.auto")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-locale-choice="zh">' + usageEsc(tr("set.lang.zh")) + '</button>' +
      '<button type="button" class="settings-segmented__btn" data-oc-locale-choice="en">' + usageEsc(tr("set.lang.en")) + '</button>' +
      '</div></div></div></div>';
    return section;
  }

  function savedLocalePref() {
    try {
      var v = normalizeLocale(localStorage.getItem("oc.locale"));
      return v || "auto";
    } catch (e) { return "auto"; }
  }

  function applyLanguageSection(section) {
    if (!section) return;
    var pref = savedLocalePref();
    var btns = section.querySelectorAll("[data-oc-locale-choice]");
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute("data-oc-locale-choice") === pref;
      btns[i].classList.toggle("settings-segmented__btn--active", on);
      btns[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    var info = section.querySelector("[data-oc-locale-info]");
    if (info) {
      info.textContent = tr("set.lang.now", {
        lang: tr("set.lang.name." + localeState.tag),
        source: tr("set.lang.src." + localeState.source)
      });
    }
  }

  function syncLanguageSection() {
    applyLanguageSection(document.getElementById("settings-evolution-language"));
  }

  // ===== Greeting settings: custom name + birthday (W7-052) =====
  function greetingMonthOptionsHtml() {
    var h = "";
    for (var m = 1; m <= 12; m++) h += '<option value="' + m + '">' + m + '</option>';
    return h;
  }

  function buildGreetingSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-greeting";
    section.innerHTML =
      '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.greet.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.greet.desc")) + '</p>' +
      '<div class="settings-group">' +
      '<div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.greet.name")) + '</span>' +
      '<span class="settings-row__desc" data-oc-greet-name-desc></span></div>' +
      '<div class="settings-row__control"><input type="text" class="settings-input" style="width:190px" maxlength="40" autocomplete="off" spellcheck="false" placeholder="' + usageEsc(tr("set.greet.name.ph")) + '" data-oc-greet-name-input></div>' +
      '</div>' +
      '<div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.greet.birthday")) + '</span>' +
      '<span class="settings-row__desc" data-oc-greet-bday-desc></span></div>' +
      '<div class="settings-row__control"><div style="display:flex;align-items:center;gap:6px">' +
      '<select class="settings-select" style="width:92px" aria-label="' + usageEsc(tr("set.greet.month")) + '" data-oc-greet-bmonth><option value="">' + usageEsc(tr("set.greet.month")) + '</option>' + greetingMonthOptionsHtml() + '</select>' +
      '<select class="settings-select" style="width:82px" aria-label="' + usageEsc(tr("set.greet.day")) + '" data-oc-greet-bday><option value="">' + usageEsc(tr("set.greet.day")) + '</option></select>' +
      '<button type="button" class="btn btn--sm" data-oc-greet-clear>' + usageEsc(tr("set.greet.clear")) + '</button>' +
      '</div></div></div>' +
      '</div>';
    return section;
  }

  function greetingDayOptionsHtml(max, selected) {
    var h = '<option value="">' + usageEsc(tr("set.greet.day")) + '</option>';
    for (var d = 1; d <= max; d++) h += '<option value="' + d + '"' + (d === selected ? " selected" : "") + '>' + d + '</option>';
    return h;
  }

  function rebuildGreetingDaySelect(sel, month, selected) {
    if (!sel) return;
    var mo = parseInt(month, 10) || 0;
    var max = mo ? greetingMonthDays(mo) : 0;
    if (!selected || selected > max) selected = 0;
    sel.innerHTML = greetingDayOptionsHtml(max, selected);
    sel.value = selected ? String(selected) : "";
  }

  function applyGreetingSection(section, force) {
    if (!section) return;
    var nameIn = section.querySelector("[data-oc-greet-name-input]");
    var nameDesc = section.querySelector("[data-oc-greet-name-desc]");
    var monthSel = section.querySelector("[data-oc-greet-bmonth]");
    var daySel = section.querySelector("[data-oc-greet-bday]");
    var bdayDesc = section.querySelector("[data-oc-greet-bday-desc]");
    var custom = readGreetingCustomName();
    var active = document.activeElement;
    var editing = !force && !!(active && section.contains(active) && active.matches && active.matches("input,select,textarea"));
    if (!editing) {
      if (nameIn) nameIn.value = custom;
      var b = readGreetingBirthday();
      if (monthSel) monthSel.value = b ? String(b.month) : "";
      if (daySel) rebuildGreetingDaySelect(daySel, b ? b.month : 0, b ? b.day : 0);
      if (bdayDesc) bdayDesc.textContent = b ? tr("set.greet.birthday.set", { m: b.month, d: b.day }) : tr("set.greet.birthday.unset");
    }
    if (nameDesc) nameDesc.textContent = tr("set.greet.name.desc", { name: greetingDetectedName() });
  }

  function syncGreetingSection() {
    applyGreetingSection(document.getElementById("settings-evolution-greeting"));
  }

  function setupGreetingSetting() {
    try { var fsp = greetParams(); if (fsp && fsp.get("ocGreetFormCheck") === "1") sessionStorage.setItem("oc.greetFormCheck", "1"); } catch (e) {}
    if (HOST_OFFSCREEN) {
      var sp = greetParams();
      if (sp) {
        var sn = sp.get("ocGreetSeedName");
        if (sn != null) writeGreetingCustomName(sn);
        var sb = sp.get("ocGreetSeedBday");
        if (sb != null) {
          var bm = /^(\d{1,2})-(\d{1,2})$/.exec(String(sb));
          if (bm) writeGreetingBirthday(+bm[1], +bm[2]); else writeGreetingBirthday(0, 0);
        }
        if (sn != null || sb != null) { syncGreetingSection(); ensureGreeting(); }
      }
    }
    document.addEventListener("input", function (event) {
      var t = event.target;
      if (!t || !t.matches || !t.matches("[data-oc-greet-name-input]")) return;
      writeGreetingCustomName(t.value);
      ensureGreeting();
    });
    document.addEventListener("change", function (event) {
      var t = event.target;
      if (!t || !t.matches) return;
      if (!t.matches("[data-oc-greet-bmonth], [data-oc-greet-bday]")) return;
      var section = t.closest("#settings-evolution-greeting");
      if (!section) return;
      var monthSel = section.querySelector("[data-oc-greet-bmonth]");
      var daySel = section.querySelector("[data-oc-greet-bday]");
      var mo = parseInt(monthSel && monthSel.value, 10) || 0;
      var da = parseInt(daySel && daySel.value, 10) || 0;
      if (t === monthSel) {
        rebuildGreetingDaySelect(daySel, mo, da);
        da = parseInt(daySel && daySel.value, 10) || 0;
      }
      if (mo && da) writeGreetingBirthday(mo, da); else writeGreetingBirthday(0, 0);
      var bdayDesc = section.querySelector("[data-oc-greet-bday-desc]");
      var curBday = readGreetingBirthday();
      if (bdayDesc) bdayDesc.textContent = curBday ? tr("set.greet.birthday.set", { m: curBday.month, d: curBday.day }) : tr("set.greet.birthday.unset");
      ensureGreeting();
    });
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-greet-clear]") : null;
      if (!btn) return;
      event.preventDefault();
      writeGreetingBirthday(0, 0);
      var section = btn.closest("#settings-evolution-greeting");
      applyGreetingSection(section, true);
      ensureGreeting();
    });
  }

  function langWatchRead() {
    try { return JSON.parse(sessionStorage.getItem("oc.langWatch") || "{}") || {}; } catch (e) { return {}; }
  }

  function langWatchNote(patch) {
    try {
      var cur = langWatchRead();
      for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) cur[k] = patch[k];
      sessionStorage.setItem("oc.langWatch", JSON.stringify(cur));
      state.langWatch = cur;
    } catch (e) {}
  }

  function relocalizeUi() {
    // Rebuild the overlay-owned DOM with the new tr() copy. Never reload the
    // whole page: the stock Control UI may re-reconcile its locale with the
    // gateway on reload and flip itself (and html[lang]) back to the system
    // language while OCE is supposed to follow whatever OpenClaw shows now.
    try {
      var card = document.getElementById("oc-usage-card");
      if (card) { card.remove(); ensureUsageCard(); }
      ensureGreeting();
    } catch (e) {}
    try {
      var page = document.getElementById("oc-evolution-page");
      if (page && anchorEl("settingsSidebar")) {
        unmountEvolutionPage();
        evolutionState.active = isEvolutionPath();
        if (evolutionState.active) mountEvolutionPage();
      }
    } catch (e2) {}
  }

  function setupLanguageSetting() {
    // Follow OpenClaw's language switches while on "Follow OpenClaw": refresh
    // the locale and rebuild OCE copy in place.
    try {
      var lastOpenclawLang = openclawLang();
      var settleTimer = 0;
      try {
        var sim = new URLSearchParams(location.search).get("ocLangSim");
        if (sim && !sessionStorage.getItem("oc.langSimDone")) {
          sessionStorage.setItem("oc.langSimDone", "1");
          setTimeout(function () { try { document.documentElement.setAttribute("lang", sim); } catch (e) {} }, 4500);
        }
      } catch (e) {}
      new MutationObserver(function () {
        var cur = openclawLang();
        if (!cur || cur === lastOpenclawLang) return;
        var prev = lastOpenclawLang;
        lastOpenclawLang = cur;
        langWatchNote({ events: ((langWatchRead().events || 0) + 1), lastChange: prev + "->" + cur, at: Date.now() });
        if (savedLocalePref() !== "auto") return;
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(function () {
          settleTimer = 0;
          var before = localeState.tag;
          refreshLocale();
          if (localeState.tag !== before) {
            langWatchNote({ relocalized: ((langWatchRead().relocalized || 0) + 1), from: before, to: localeState.tag });
            relocalizeUi();
          }
        }, 80);
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    } catch (e) {}
    document.addEventListener("click", function (event) {
      var tgt = event.target && event.target.closest ? event.target.closest("[data-oc-locale-choice]") : null;
      if (!tgt) return;
      event.preventDefault();
      var val = tgt.getAttribute("data-oc-locale-choice") || "auto";
      try {
        if (val === "zh" || val === "en") localStorage.setItem("oc.locale", val);
        else localStorage.removeItem("oc.locale");
      } catch (e) {}
      refreshLocale();
      relocalizeUi();
    });
  }

  function scheduleLocaleReconcile() {
    if (scheduleLocaleReconcile.__started) return;
    scheduleLocaleReconcile.__started = true;
    var ticks = 0;
    var timer = setInterval(function () {
      ticks += 1;
      try {
        if (savedLocalePref() !== "auto") { clearInterval(timer); return; }
        var l = openclawLang();
        if (l && l !== localeState.tag) {
          var before = localeState.tag;
          refreshLocale();
          if (localeState.tag !== before) {
            langWatchNote({ reconcile: (langWatchRead().reconcile || 0) + 1, from: before, to: localeState.tag, at: Date.now() });
            relocalizeUi();
          }
        }
      } catch (e) {}
      if (ticks >= 40) clearInterval(timer);
    }, 400);
  }

  function buildEvolutionPage() {
    var page = document.createElement("div");
    page.id = "oc-evolution-page";
    page.setAttribute("data-oc-evolution-page", "1");
    page.style.display = "none";
    page.innerHTML =
      '<section class="content-header content-header--settings content-header--intro"><div>' +
      '<h1 class="page-title">OpenClawEvolution</h1>' +
      '<div class="page-subtitle">' + usageEsc(tr("evo.subtitle")) + '</div>' +
      '</div></section>' +
      '<section class="settings-workspace"><div class="settings-workspace__body"><div class="settings-page"></div></div></section>';
    var settingsPage = page.querySelector(".settings-page");
    settingsPage.appendChild(buildSplashSection());
    settingsPage.appendChild(buildWindowLayoutSection());
    settingsPage.appendChild(buildCloseBehaviorSection());
    settingsPage.appendChild(buildNotifySection());
    settingsPage.appendChild(buildQuotaSection());
    settingsPage.appendChild(buildLanguageSection());
    settingsPage.appendChild(buildGreetingSection());
    settingsPage.appendChild(buildPixelSection());
    settingsPage.appendChild(buildFxSection());
    settingsPage.appendChild(buildThemeSection());
    settingsPage.appendChild(buildUpdateSection());
    settingsPage.appendChild(buildAboutSection());
    return page;
  }

  function settingsMain() {
    return document.getElementById("control-ui-main");
  }

  function updateEvolutionNavActive(active) {
    var nav = anchorEl("settingsNav");
    if (!nav) return;
    var items = anchorAll("settingsNavItem", nav);
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var isOurs = item.hasAttribute("data-oc-evolution-nav");
      if (isOurs) {
        item.classList.toggle("settings-sidebar__item--active", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      } else if (active) {
        item.classList.remove("settings-sidebar__item--active");
        item.removeAttribute("aria-current");
      } else {
        var href = item.getAttribute("href") || "";
        var match = location.pathname === href ||
          (href && location.pathname.indexOf(href + "/") === 0);
        item.classList.toggle("settings-sidebar__item--active", match);
        if (match) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      }
    }
  }

  function injectEvolutionNav() {
    var nav = anchorEl("settingsNav");
    if (!nav) return;
    if (nav.querySelector("[data-oc-evolution-nav]")) return;
    var link = document.createElement("a");
    link.className = "settings-sidebar__item";
    link.setAttribute("data-oc-evolution-nav", "1");
    link.setAttribute("href", EVOLUTION_PATH);
    link.innerHTML =
      '<span class="settings-sidebar__item-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.4 6.9H21l-5.3 3.9 2 6.7L12 16.5 6.3 20.5l2-6.7L3 9.9h6.6z"></path></svg></span>' +
      '<span class="settings-sidebar__item-label">OpenClawEvolution</span>';
    // Put it under the existing 偏好设置 group (not a new top-level group).
    var groups = anchorAll("settingsGroup", nav);
    var target = null;
    // Prefer the group that owns Appearance (language-agnostic); fall back to
    // the localized group label for older shells without the href.
    for (var i = 0; i < groups.length; i++) {
      var links = anchorAll("settingsNavLink", groups[i]);
      for (var k = 0; k < links.length; k++) {
        var href = links[k].getAttribute("href") || "";
        if (href === "/settings/appearance" || href.indexOf("/settings/appearance/") === 0) {
          target = groups[i];
          break;
        }
      }
      if (target) break;
    }
    if (!target) {
      for (var j = 0; j < groups.length; j++) {
        var label = anchorEl("settingsGroupLabel", groups[j]);
        var txt = label ? String(label.textContent || "").trim().toLowerCase() : "";
        if (txt === "偏好设置" || txt === "preferences") { target = groups[j]; break; }
      }
    }
    if (target) target.appendChild(link);
    else nav.appendChild(link);
    try {
      if (sessionStorage.getItem("oc.evolution.pendingOpen") === "1") {
        sessionStorage.removeItem("oc.evolution.pendingOpen");
        setTimeout(navigateEvolutionPage, 0);
      }
    } catch (e) {}
  }

  function mountEvolutionPage() {
    var main = settingsMain();
    if (!main) return false;
    if (!anchorEl("settingsSidebar")) return false;
    var page = document.getElementById("oc-evolution-page");
    if (!page) page = buildEvolutionPage();
    if (page.parentNode !== main) main.appendChild(page);
    page.style.display = "";
    var outlet = anchorEl("routerOutlet", main);
    if (outlet) outlet.style.display = "none";
    document.documentElement.setAttribute("data-oc-evolution-page", "1");
    syncWindowLayoutSetting();
    syncCloseBehaviorSetting();
    syncThemeChoiceSection();
    syncUpdateSection();
    syncNotifySetting();
    syncSplashSection();
    syncQuotaSection();
    syncLanguageSection();
    syncGreetingSection();
    syncFxSection();
    if (!usageState.loadedAt && !usageState.loading) loadUsageData();
    var themeCurrent = page.querySelector("#settings-evolution-themes .settings-row__desc");
    if (themeCurrent) {
      themeCurrent.textContent = tr("set.theme.current", { name: document.documentElement.getAttribute("data-theme-id") || "Claw" });
    }
    updateEvolutionNavActive(true);
    return true;
  }

  function unmountEvolutionPage() {
    var page = document.getElementById("oc-evolution-page");
    if (page) page.remove();
    var main = settingsMain();
    var outlet = main ? anchorEl("routerOutlet", main) : anchorEl("routerOutlet");
    if (outlet) outlet.style.display = "";
    document.documentElement.removeAttribute("data-oc-evolution-page");
    updateEvolutionNavActive(false);
  }

  function syncEvolutionPage() {
    if (evolutionState.syncing) return;
    evolutionState.syncing = true;
    try {
      injectEvolutionNav();
      var pathActive = isEvolutionPath();
      if (pathActive) {
        if (!anchorEl("settingsSidebar")) {
          // Deep link on first load: the SPA has no route for this path, so ask
          // it to open Appearance and reopen this page once the settings shell
          // exists.
          try {
            sessionStorage.setItem("oc.evolution.pendingOpen", "1");
            history.replaceState({}, "", "/settings/appearance" + location.search + location.hash);
            window.dispatchEvent(new PopStateEvent("popstate"));
          } catch (e) {}
          return;
        }
        evolutionState.active = true;
        var existingPage = document.getElementById("oc-evolution-page");
        if (!existingPage || existingPage.style.display === "none") mountEvolutionPage();
      } else if (evolutionState.active) {
        evolutionState.active = false;
        unmountEvolutionPage();
      }
    } finally {
      evolutionState.syncing = false;
    }
  }

  function scheduleEvolutionSync() {
    if (evolutionState.timer) return;
    evolutionState.timer = setTimeout(function () {
      evolutionState.timer = 0;
      syncEvolutionPage();
    }, 30);
  }

  function navigateEvolutionPage() {
    if (!isEvolutionPath()) {
      try {
        history.pushState({ ocEvolution: true }, "", EVOLUTION_PATH);
      } catch (e) {}
    }
    evolutionState.active = true;
    mountEvolutionPage();
  }

  function setupEvolutionPage() {
    document.addEventListener("click", function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var ourLink = target.closest("a[data-oc-evolution-nav]");
      if (ourLink) {
        event.preventDefault();
        event.stopPropagation();
        navigateEvolutionPage();
        return;
      }
      if (evolutionState.active) {
        var native = anchorClosest(target, "settingsNavNative");
        if (native) {
          evolutionState.active = false;
          unmountEvolutionPage();
        }
      }
    }, true);
    try {
      var push = history.pushState;
      var replace = history.replaceState;
      if (typeof push === "function") {
        history.pushState = function () {
          var result = push.apply(this, arguments);
          scheduleEvolutionSync();
          return result;
        };
      }
      if (typeof replace === "function") {
        history.replaceState = function () {
          var result = replace.apply(this, arguments);
          scheduleEvolutionSync();
          return result;
        };
      }
    } catch (e) {}
    window.addEventListener("popstate", scheduleEvolutionSync);
    window.addEventListener("hashchange", scheduleEvolutionSync);
    if (!evolutionState.observer) {
      evolutionState.observer = new MutationObserver(function () {
        scheduleEvolutionSync();
      });
      evolutionState.observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true
      });
    }
    setTimeout(syncEvolutionPage, 0);
  }

  function evolutionSelfCheck() {
    if (!HOST_OFFSCREEN) return null;
    var out = { navFound: false, pageMounted: false };
    try {
      var nav = document.querySelector("[data-oc-evolution-nav]");
      out.navFound = !!nav;
      if (!nav) return out;
      out.beforePath = location.pathname;
      out.navInAppearanceGroup = !!(nav.parentElement && anchorEl("settingsNavAppearance", nav.parentElement));
      nav.click();
      out.afterPath = location.pathname;
      out.pageMounted = !!document.getElementById("oc-evolution-page");
      out.sections = document.querySelectorAll("#oc-evolution-page .settings-section").length;
      out.windowSection = !!document.getElementById("settings-evolution-window");
      out.closeSection = !!document.getElementById("settings-evolution-close");
      out.closeMode = closeMode();
      out.ocThemeChoice = !!document.querySelector("[data-oc-theme-choice]");
      out.ocTheme = ocTheme();
      out.ocThemeCheck = ocThemeSelfCheck();
      out.updateSection = !!document.getElementById("settings-evolution-updates");
      out.update = state.update || null;
      out.notifySection = !!document.getElementById("settings-evolution-notifications");
      out.quotaSection = !!document.getElementById("settings-evolution-quota");
      out.languageSection = !!document.getElementById("settings-evolution-language");
      out.greetingSection = !!document.getElementById("settings-evolution-greeting");
      out.pixelSection = !!document.getElementById("settings-evolution-pixel");
      var psec = document.getElementById("settings-evolution-pixel");
      out.pixelRows = psec ? psec.querySelectorAll("[data-oc-pixel-toggle]").length : 0;
      try {
        if (sessionStorage.getItem("oc.pixelCheck") === "1") {
          sessionStorage.removeItem("oc.pixelCheck");
          var ps = document.getElementById("settings-evolution-pixel");
          var tt = ps && ps.querySelector('[data-oc-pixel-toggle="tank"]');
          if (tt) {
            var pxBaseline = null;
            try { pxBaseline = localStorage.getItem("oc.pixel"); } catch (e0) {}
            var pxBefore = pixelPrefs();
            if (tt.checked) { tt.checked = false; tt.dispatchEvent(new Event("change", { bubbles: true })); }
            var pxOffStored = localStorage.getItem("oc.pixel");
            var pxOffPrefs = pixelPrefs();
            tt.checked = true; tt.dispatchEvent(new Event("change", { bubbles: true }));
            out.pixelToggleCheck = { baseline: pxBaseline, before: pxBefore, offStored: pxOffStored, offPrefs: pxOffPrefs, restored: pixelPrefs(), storedAfter: localStorage.getItem("oc.pixel") };
            writePixelPref("cook", false);
            var rbtn = ps.querySelector("[data-oc-pixel-reset]");
            if (rbtn) rbtn.click();
            out.pixelResetCheck = { stored: localStorage.getItem("oc.pixel"), prefs: pixelPrefs(), button: !!rbtn };
            // 自检不改用户偏好：恢复测试前的 oc.pixel 快照
            try { if (pxBaseline === null) localStorage.removeItem("oc.pixel"); else localStorage.setItem("oc.pixel", pxBaseline); } catch (e1) {}
            pixelPrefsCache = null;
            syncPixelScene();
            syncPixelSection();
          }
        }
      } catch (e) { out.pixelToggleCheck = { error: String(e) }; }
      out.fxSection = !!document.getElementById("settings-evolution-fx");
      var fsec = document.getElementById("settings-evolution-fx");
      out.fxRows = fsec ? fsec.querySelectorAll("[data-oc-fx-toggle]").length : 0;
      out.fx = fxSnapshot();
      try {
        if (sessionStorage.getItem("oc.fxCheck") === "1") {
          sessionStorage.removeItem("oc.fxCheck");
          var fs = document.getElementById("settings-evolution-fx");
          var gt = fs && fs.querySelector('[data-oc-fx-toggle="glow"]');
          if (gt) {
            var fxBaseline = null;
            try { fxBaseline = localStorage.getItem("oc.fx"); } catch (e0) {}
            var fxDefaultsFlag = FX_DEFAULTS_ONLY;
            FX_DEFAULTS_ONLY = false;
            writeFxPref("glow", true);
            applyFxPrefs();
            syncFxSection();
            var fxBefore = fxPrefs();
            if (gt.checked) { gt.checked = false; gt.dispatchEvent(new Event("change", { bubbles: true })); }
            var fxOffStored = localStorage.getItem("oc.fx");
            var fxOffPrefs = fxPrefs();
            var fxOffAttr = document.documentElement.getAttribute("data-oc-fx-glow");
            gt.checked = true; gt.dispatchEvent(new Event("change", { bubbles: true }));
            var fxOnAttr = document.documentElement.getAttribute("data-oc-fx-glow");
            var fxRestored = fxPrefs();
            writeFxPref("ambient", false);
            var frbtn = fs.querySelector("[data-oc-fx-reset]");
            if (frbtn) frbtn.click();
            out.fxResetCheck = { stored: localStorage.getItem("oc.fx"), prefs: fxPrefs(), button: !!frbtn, glowAttr: document.documentElement.getAttribute("data-oc-fx-glow"), ambientAttr: document.documentElement.getAttribute("data-oc-fx-ambient") };
            // 自检不改用户偏好：恢复测试前的 oc.fx 快照
            try { if (fxBaseline === null) localStorage.removeItem("oc.fx"); else localStorage.setItem("oc.fx", fxBaseline); } catch (e1) {}
            FX_DEFAULTS_ONLY = fxDefaultsFlag;
            fxPrefsCache = null;
            applyFxPrefs();
            syncFxSection();
            out.fxToggleCheck = { baseline: fxBaseline, before: fxBefore, offStored: fxOffStored, offPrefs: fxOffPrefs, offAttr: fxOffAttr, onAttr: fxOnAttr, restored: fxRestored, storedAfter: localStorage.getItem("oc.fx") };
          }
        }
      } catch (e) { out.fxToggleCheck = { error: String(e) }; }
      try {
        var fxShell = document.querySelector(".shell");
        var fxToggle = fsec && fsec.querySelector('[data-oc-fx-toggle="glow"]');
        var fxCtl = fxToggle && fxToggle.nextElementSibling;
        var fxBtn = document.querySelector(".settings-segmented__btn");
        var fxLava = document.getElementById("oc-fx-lava");
        var fxBlob = fxLava && fxLava.querySelector(".oc-lava-blob");
        out.fxComputed = {
          shellIsolation: !!(fxShell && getComputedStyle(fxShell).isolation === "isolate"),
          lavaLayer: !!(fxLava && fxLava.parentNode === fxShell && fxLava.querySelectorAll(".oc-lava-blob").length === 5),
          lavaOpacity: fxLava ? getComputedStyle(fxLava).opacity : null,
          lavaAnim: !!(fxBlob && getComputedStyle(fxBlob).animationName.indexOf("oc-lava") >= 0),
          toggleShadow: !!(fxCtl && getComputedStyle(fxCtl).boxShadow !== "none"),
          btnTransformTransition: !!(fxBtn && getComputedStyle(fxBtn).transitionProperty.indexOf("transform") >= 0)
        };
      } catch (e) { out.fxComputed = { error: String(e) }; }
      try { out.greetingPrefs = { customName: readGreetingCustomName(), birthday: readGreetingBirthday() }; } catch (e) {}
      try {
        if (HOST_OFFSCREEN && sessionStorage.getItem("oc.greetFormCheck") === "1") {
          sessionStorage.removeItem("oc.greetFormCheck");
          var gs = document.getElementById("settings-evolution-greeting");
          var mb = gs && gs.querySelector("[data-oc-greet-bmonth]");
          var db = gs && gs.querySelector("[data-oc-greet-bday]");
          if (mb && db) {
            var prevB = localStorage.getItem("oc.birthday");
            writeGreetingBirthday(0, 0); applyGreetingSection(gs, true);
            mb.focus();
            mb.value = "12"; mb.dispatchEvent(new Event("change", { bubbles: true }));
            syncEvolutionPage(); applyGreetingSection(gs);
            var monthAfter = mb.value, dayCount = db.options.length;
            db.focus(); db.value = "25"; db.dispatchEvent(new Event("change", { bubbles: true }));
            out.greetingFormCheck = { monthAfter: monthAfter, dayOptions: dayCount, month: mb.value, day: db.value, stored: readGreetingBirthday(), desc: (gs.querySelector("[data-oc-greet-bday-desc]") || {}).textContent || "" };
            try {
              var rr = mb.getBoundingClientRect();
              var hit = document.elementFromPoint(Math.round(rr.left + rr.width / 2), Math.round(rr.top + rr.height / 2));
              out.greetingHit = {
                rect: [Math.round(rr.left), Math.round(rr.top), Math.round(rr.width), Math.round(rr.height)],
                hit: hit ? (hit.tagName + "." + String(hit.className || "").slice(0, 60)) : "",
                pointerEvents: getComputedStyle(mb).pointerEvents,
                appearance: getComputedStyle(mb).appearance,
                disabled: !!mb.disabled,
                options: mb.options.length,
                rectTopAtViewport: Math.round(rr.top + window.scrollY),
                display: getComputedStyle(mb).display,
                visibility: getComputedStyle(mb).visibility,
                inert: !!(mb.closest && mb.closest("[inert]")),
                readOnly: !!mb.readOnly
              };
              var cxp = Math.round(rr.left + rr.width / 2), cyp = Math.round(rr.top + rr.height / 2);
              var ce = new MouseEvent("click", { bubbles: true, cancelable: true, view: window, clientX: cxp, clientY: cyp });
              var ret = mb.dispatchEvent(ce);
              out.greetingHit.clickPrevented = ce.defaultPrevented;
              out.greetingHit.clickReturn = ret;
              var pe = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, view: window, clientX: cxp, clientY: cyp, button: 0, pointerType: "mouse" });
              mb.dispatchEvent(pe);
              out.greetingHit.pointerDownPrevented = pe.defaultPrevented;
              var me = new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window, clientX: cxp, clientY: cyp, button: 0 });
              mb.dispatchEvent(me);
              out.greetingHit.mouseDownPrevented = me.defaultPrevented;
            } catch (e2) { out.greetingHit = { error: String(e2) }; }
            var pm = prevB && /^(\d{1,2})-(\d{1,2})$/.exec(prevB);
            if (pm) writeGreetingBirthday(+pm[1], +pm[2]); else writeGreetingBirthday(0, 0);
            applyGreetingSection(gs);
          }
        }
      } catch (e) { out.greetingFormCheck = { error: String(e) }; }
      out.themeSection = !!document.getElementById("settings-evolution-themes");
      out.aboutSection = !!document.getElementById("settings-evolution-about");
      var outlet = anchorEl("routerOutletMain");
      out.outletHidden = !!outlet && outlet.style.display === "none";
    } catch (e) {
      out.error = String(e);
    }
    return out;
  }

  var pingTimer = null;
  // ===== Usage card on /new: heatmap + provider quota (W7-047) =====
  var USAGE_CARD = __OC_USAGE_CARD__;
  var USAGE_PROVIDER_FILTER = "__OC_USAGE_PROVIDERS__";
  var USAGE_IMPORT_INLINE = "__OC_USAGE_IMPORT__";
  var OPENCODE_KEY_INLINE = "__OC_OPENCODE_KEY__";
  var ocWsList = [];

  (function installWsRecorder() {
    try {
      var Native = window.WebSocket;
      if (!Native || Native.__ocWrapped) return;
      function OcWebSocket(url, protocols) {
        var ws = protocols === undefined ? new Native(url) : new Native(url, protocols);
        try {
          ws.__ocConnected = false;
          ws.__ocConnectId = null;
          var nativeSend = ws.send;
          ws.__ocMsgs = 0;
          ws.__ocLastType = "";
          ws.send = function (data) {
            try {
              if (typeof data === "string") {
                var m = JSON.parse(data);
                if (m && m.type === "req" && m.method === "connect") ws.__ocConnectId = m.id;
                // The stock client only sends normal RPCs after its handshake
                // succeeded; observing one proves the socket is usable.
                if (m && m.type === "req" && m.method && m.method !== "connect") ws.__ocConnected = true;
              }
            } catch (e) {}
            return nativeSend.apply(ws, arguments);
          };
          ws.addEventListener("message", function (ev) {
            ws.__ocMsgs = (ws.__ocMsgs || 0) + 1;
            if (ws.__ocConnected) return;
            try {
              var m = JSON.parse(ev.data);
              if (m && m.type) ws.__ocLastType = m.type;
              // Connect response (or any response on this socket) means the
              // gateway handshake is done; only then send our own reqs.
              if (m && m.type === "res") ws.__ocConnected = true;
            } catch (e) {}
          });
          ocWsList.push(ws);
        } catch (e) {}
        return ws;
      }
      OcWebSocket.prototype = Native.prototype;
      ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function (k) {
        try { OcWebSocket[k] = Native[k]; } catch (e) {}
      });
      OcWebSocket.__ocWrapped = true;
      window.WebSocket = OcWebSocket;
    } catch (e) {}
  })();

  function ocActiveSocket() {
    for (var i = ocWsList.length - 1; i >= 0; i--) {
      var ws = ocWsList[i];
      if (ws && ws.readyState === 1 && ws.__ocConnected) return ws;
    }
    return null;
  }

  function ocSocketSnapshot() {
    var out = [];
    for (var i = 0; i < ocWsList.length; i++) {
      var ws = ocWsList[i];
      if (!ws) continue;
      out.push({
        state: ws.readyState, connected: !!ws.__ocConnected,
        connectId: ws.__ocConnectId || null, msgs: ws.__ocMsgs || 0, lastType: ws.__ocLastType || ""
      });
    }
    return out;
  }

  // Reuse the Control UI's authenticated gateway socket (no extra auth).
  function ocRpc(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ws = ocActiveSocket();
      if (!ws) { reject(new Error("gateway socket not open")); return; }
      var id = "oc-" + method.replace(/\W/g, "") + "-" + Math.random().toString(36).slice(2, 8);
      var done = false;
      var timer = setTimeout(function () { finish(); reject(new Error("timeout " + method)); }, timeoutMs || 25000);
      function finish() {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { ws.removeEventListener("message", onMessage); } catch (e) {}
      }
      function onMessage(ev) {
        var m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || m.type !== "res" || m.id !== id) return;
        finish();
        if (m.ok) resolve(m.payload);
        else reject(new Error((m.error && (m.error.message || m.error.code)) || "rpc error"));
      }
      ws.addEventListener("message", onMessage);
      try { ws.send(JSON.stringify({ type: "req", id: id, method: method, params: params || {} })); }
      catch (e) { finish(); reject(e); }
    });
  }

  var usageState = {
    enabled: USAGE_CARD,
    mounted: false,
    range: "all",
    loading: false,
    loadedAt: 0,
    error: null,
    daily: [],
    startDate: "",
    endDate: "",
    providers: [],
    accounts: [],
    opencode: null,
    opencodeError: "",
    opencodeLoading: false,
    imported: [],
    total: 0,
    cachedAt: 0,
    // Per-part stamps so a late host cache can never roll fresher data back.
    usageAt: 0,
    statusAt: 0,
    authAt: 0,
    opencodeAt: 0,
    statusUpdatedAt: 0,
    balanceAt: 0,
    fetchedAt: 0,
    dayKey: "",
    renderQueued: false
  };
  window.__OC_EVOLUTION_USAGE__ = usageState;

  // Snapshot shown instantly on the next launch. Usage and Balance parts are
  // cached together but stamped separately, so a partial refresh (e.g. only
  // the Balance probe finished) never rolls a fresher field back.
  var USAGE_CACHE_KEY = "oc.usageCache.v1";
  var USAGE_CACHE_TTL = 7 * 86400000;
  function readUsageCache() {
    try {
      if (String(location.search || "").indexOf("ocNoLocalCache=1") >= 0) return null;
      var raw = localStorage.getItem(USAGE_CACHE_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || typeof o !== "object") return null;
      if (!Array.isArray(o.daily) && !Array.isArray(o.providers) && !o.opencode) return null;
      var at = Number(o.at) || 0;
      if (!at || Date.now() - at > USAGE_CACHE_TTL) return null;
      return o;
    } catch (e) { return null; }
  }
  function usageCacheObject() {
    var now = Date.now();
    usageState.cachedAt = now;
    return {
      v: 2,
      at: now,
      usageAt: usageState.usageAt || 0,
      statusAt: usageState.statusAt || 0,
      authAt: usageState.authAt || 0,
      opencodeAt: usageState.opencodeAt || 0,
      daily: usageState.daily || [],
      startDate: usageState.startDate || "",
      endDate: usageState.endDate || "",
      total: usageState.total || 0,
      providers: usageState.providers || [],
      accounts: usageState.accounts || [],
      opencode: usageState.opencode || null
    };
  }
  function writeUsageCache() {
    var payload = usageCacheObject();
    try { localStorage.setItem(USAGE_CACHE_KEY, JSON.stringify(payload)); } catch (e) {}
    // The host keeps its own copy so the next launch can prime the card even
    // before localStorage is available / after the site data was cleared.
    try { post({ type: "usage-cache-set", data: payload }); } catch (e) {}
  }
  function applyUsageCache(c) {
    if (!c || typeof c !== "object") return false;
    var changed = false;
    var legacy = Number(c.at) || 0;
    var usageAt = Number(c.usageAt) || legacy;
    var statusAt = Number(c.statusAt) || legacy;
    var authAt = Number(c.authAt) || legacy;
    var opencodeAt = Number(c.opencodeAt) || legacy;
    if (Array.isArray(c.daily) && c.daily.length && usageAt > (usageState.usageAt || 0)) {
      usageState.daily = c.daily;
      usageState.startDate = c.startDate || "";
      usageState.endDate = c.endDate || "";
      usageState.total = c.total || 0;
      usageState.usageAt = usageAt;
      changed = true;
    }
    if (Array.isArray(c.providers) && c.providers.length && statusAt > (usageState.statusAt || 0)) {
      usageState.providers = c.providers;
      usageState.statusAt = statusAt;
      changed = true;
    }
    if (Array.isArray(c.accounts) && c.accounts.length && authAt > (usageState.authAt || 0)) {
      usageState.accounts = c.accounts;
      usageState.authAt = authAt;
      changed = true;
    }
    if (c.opencode && opencodeAt > (usageState.opencodeAt || 0)) {
      usageState.opencode = c.opencode;
      usageState.opencodeAt = opencodeAt;
      changed = true;
    }
    if (changed) usageState.cachedAt = legacy || Date.now();
    return changed;
  }
  (function hydrateUsageCache() {
    var c = readUsageCache();
    if (c) applyUsageCache(c);
  })();

  function usageEsc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function usageFmt(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + "M";
    if (n >= 1e3) return Math.round(n / 1e3) + "K";
    return String(Math.round(n));
  }

  // ===== Literature comparison for the Trace footer (W7-047 round 7) =====
  // [title, length, fame(3=icon,2=classic,1=colossal reference), unit]
  // Lengths are commonly cited approximations (words for Western works, characters for CJK works).
  var LIT_BOOKS = [["红楼梦",730000,3,"字"],["三国演义",640000,3,"字"],["西游记",820000,3,"字"],["水浒传",960000,3,"字"],["金瓶梅",700000,2,"字"],["儒林外史",300000,3,"字"],["聊斋志异",490000,3,"字"],["封神演义",700000,2,"字"],["东周列国志",700000,2,"字"],["镜花缘",300000,2,"字"],["老残游记",120000,2,"字"],["官场现形记",600000,2,"字"],["二十年目睹之怪现状",500000,2,"字"],["儿女英雄传",500000,2,"字"],["三侠五义",400000,2,"字"],["隋唐演义",500000,2,"字"],["说岳全传",250000,2,"字"],["浮生六记",45000,2,"字"],["世说新语",70000,2,"字"],["搜神记",80000,2,"字"],["喻世明言",280000,2,"字"],["警世通言",280000,2,"字"],["醒世恒言",320000,2,"字"],["初刻拍案惊奇",330000,2,"字"],["二刻拍案惊奇",300000,2,"字"],["西厢记",50000,2,"字"],["牡丹亭",60000,2,"字"],["桃花扇",60000,2,"字"],["长生殿",60000,2,"字"],["楚辞",30000,2,"字"],["诗经",39000,2,"字"],["论语",15900,2,"字"],["道德经",5000,3,"字"],["孙子兵法",6000,2,"字"],["庄子",65000,2,"字"],["孟子",35000,2,"字"],["史记",526500,3,"字"],["汉书",750000,2,"字"],["后汉书",900000,2,"字"],["三国志",370000,2,"字"],["资治通鉴",3000000,2,"字"],["战国策",120000,2,"字"],["左传",180000,2,"字"],["山海经",31000,2,"字"],["徐霞客游记",600000,2,"字"],["本草纲目",1900000,2,"字"],["天工开物",100000,2,"字"],["梦溪笔谈",200000,2,"字"],["文心雕龙",40000,2,"字"],["人间词话",30000,2,"字"],["唐诗三百首",25000,2,"字"],["宋词三百首",25000,2,"字"],["呐喊",60000,2,"字"],["彷徨",60000,2,"字"],["朝花夕拾",50000,2,"字"],["骆驼祥子",107000,3,"字"],["四世同堂",900000,2,"字"],["茶馆",30000,2,"字"],["雷雨",30000,2,"字"],["家",260000,2,"字"],["春",280000,2,"字"],["秋",300000,2,"字"],["围城",250000,3,"字"],["边城",70000,2,"字"],["活着",120000,3,"字"],["平凡的世界",1000000,3,"字"],["白鹿原",500000,2,"字"],["红高粱家族",300000,2,"字"],["丰乳肥臀",500000,2,"字"],["许三观卖血记",140000,2,"字"],["长恨歌",250000,2,"字"],["射雕英雄传",1000000,2,"字"],["天龙八部",1300000,2,"字"],["鹿鼎记",1100000,2,"字"],["笑傲江湖",1000000,2,"字"],["神雕侠侣",1000000,2,"字"],["倚天屠龙记",1000000,2,"字"],["三体",300000,3,"字"],["三体II·黑暗森林",320000,2,"字"],["三体III·死神永生",350000,2,"字"],["明朝那些事儿",2000000,2,"字"],["万历十五年",200000,2,"字"],["四库全书",800000000,1,"字"],["永乐大典",370000000,1,"字"],["古今图书集成",160000000,1,"字"],["大藏经",70000000,1,"字"],["道藏",50000000,1,"字"],["二十四史",40000000,1,"字"],["全唐文",18000000,1,"字"],["明实录",16000000,1,"字"],["宋会要辑稿",10000000,1,"字"],["续资治通鉴长编",9800000,1,"字"],["册府元龟",9000000,1,"字"],["文苑英华",8000000,1,"字"],["太平御览",4500000,1,"字"],["康熙字典",4700000,1,"字"],["宋史",5000000,1,"字"],["清史稿",5000000,1,"字"],["明史",4000000,1,"字"],["全唐诗",3500000,1,"字"],["太平广记",3000000,1,"字"],["全宋词",2500000,1,"字"],["追忆似水年华",1267069,3,"词"],["克拉丽莎",1000000,1,"词"],["战争与和平",587287,3,"词"],["悲惨世界",530982,3,"词"],["基督山伯爵",464000,3,"词"],["堂吉诃德",430000,3,"词"],["卡拉马佐夫兄弟",364000,3,"词"],["大卫·科波菲尔",357000,2,"词"],["荒凉山庄",355000,2,"词"],["安娜·卡列尼娜",349000,3,"词"],["米德尔马契",316000,2,"词"],["尤利西斯",265000,3,"词"],["罪与罚",211000,3,"词"],["白鲸",206000,3,"词"],["飘",418000,3,"词"],["百年孤独",130000,3,"词"],["霍乱时期的爱情",120000,2,"词"],["大师与玛格丽特",120000,2,"词"],["日瓦戈医生",150000,2,"词"],["死魂灵",130000,2,"词"],["父与子",70000,2,"词"],["叶甫盖尼·奥涅金",40000,2,"词"],["白痴",230000,2,"词"],["群魔",250000,2,"词"],["了不起的盖茨比",47000,3,"词"],["老人与海",27000,3,"词"],["永别了，武器",65000,2,"词"],["丧钟为谁而鸣",135000,2,"词"],["太阳照常升起",67000,2,"词"],["麦田里的守望者",73000,3,"词"],["汤姆叔叔的小屋",180000,2,"词"],["小妇人",180000,2,"词"],["绿山墙的安妮",100000,2,"词"],["哈克贝利·费恩历险记",110000,3,"词"],["汤姆·索亚历险记",70000,2,"词"],["金银岛",67000,2,"词"],["野性的呼唤",32000,2,"词"],["白牙",70000,2,"词"],["丛林之书",50000,2,"词"],["柳林风声",57000,2,"词"],["彼得·潘",47000,2,"词"],["爱丽丝漫游奇境",27000,3,"词"],["镜中奇遇",30000,2,"词"],["绿野仙踪",40000,2,"词"],["小王子",16000,3,"词"],["伊索寓言",30000,2,"词"],["变形记",21000,2,"词"],["审判",80000,2,"词"],["城堡",90000,2,"词"],["局外人",32000,3,"词"],["鼠疫",60000,2,"词"],["1984",88000,3,"词"],["动物农场",29000,3,"词"],["美丽新世界",65000,3,"词"],["华氏451",46000,2,"词"],["蝇王",60000,2,"词"],["使女的故事",90000,2,"词"],["沙丘",188000,2,"词"],["基地",70000,2,"词"],["神经漫游者",90000,2,"词"],["魔戒",481103,3,"词"],["霍比特人",95000,3,"词"],["纳尼亚传奇",110000,2,"词"],["哈利·波特与魔法石",77000,3,"词"],["哈利·波特与凤凰社",257000,3,"词"],["冰与火之歌·权力的游戏",298000,2,"词"],["福尔摩斯探案全集",600000,3,"词"],["血字的研究",43000,2,"词"],["巴斯克维尔的猎犬",58000,2,"词"],["东方快车谋杀案",70000,2,"词"],["无人生还",60000,2,"词"],["达·芬奇密码",110000,2,"词"],["玫瑰的名字",170000,2,"词"],["不能承受的生命之轻",85000,2,"词"],["好兵帅克",250000,2,"词"],["静静的顿河",500000,2,"词"],["傲慢与偏见",122000,3,"词"],["理智与情感",119000,2,"词"],["爱玛",160000,2,"词"],["劝导",87000,2,"词"],["简·爱",183000,3,"词"],["呼啸山庄",107000,3,"词"],["德伯家的苔丝",140000,2,"词"],["远大前程",183000,3,"词"],["双城记",135000,3,"词"],["雾都孤儿",155000,2,"词"],["匹克威克外传",230000,2,"词"],["弗兰肯斯坦",75000,3,"词"],["德古拉",160000,3,"词"],["道林·格雷的画像",78000,2,"词"],["化身博士",26000,2,"词"],["时间机器",32000,2,"词"],["世界大战",60000,2,"词"],["格列佛游记",100000,2,"词"],["鲁滨逊漂流记",120000,2,"词"],["汤姆·琼斯",340000,2,"词"],["项狄传",265000,2,"词"],["查泰莱夫人的情人",100000,2,"词"],["达洛维夫人",60000,2,"词"],["到灯塔去",70000,2,"词"],["红字",60000,2,"词"],["贵妇画像",200000,2,"词"],["美国的悲剧",300000,2,"词"],["嘉莉妹妹",140000,2,"词"],["马丁·伊登",130000,2,"词"],["愤怒的葡萄",200000,3,"词"],["人鼠之间",30000,2,"词"],["杀死一只知更鸟",100000,3,"词"],["第二十二条军规",180000,2,"词"],["五号屠场",60000,2,"词"],["源氏物语",1000000,3,"字"],["平家物语",200000,2,"字"],["枕草子",300000,2,"字"],["徒然草",30000,2,"字"],["我是猫",300000,2,"字"],["雪国",80000,2,"字"],["挪威的森林",250000,3,"字"],["海边的卡夫卡",250000,2,"字"],["人间失格",60000,2,"字"],["罗生门",50000,2,"字"],["金阁寺",100000,2,"字"],["细雪",350000,2,"字"],["白夜行",400000,2,"字"],["解忧杂货店",200000,2,"字"],["神曲",113000,3,"词"],["十日谈",210000,3,"词"],["坎特伯雷故事集",120000,2,"词"],["失乐园",80000,2,"词"],["贝奥武夫",31000,2,"词"],["伊利亚特",117000,3,"词"],["奥德赛",110000,3,"词"],["埃涅阿斯纪",65000,2,"词"],["浮士德",60000,2,"词"],["少年维特的烦恼",40000,2,"词"],["魔山",300000,2,"词"],["布登勃洛克一家",250000,2,"词"],["西线无战事",80000,2,"词"],["铁皮鼓",180000,2,"词"],["香水",70000,2,"词"],["朗读者",80000,2,"词"],["查拉图斯特拉如是说",100000,2,"词"],["资本论",800000,2,"词"],["国富论",360000,2,"词"],["物种起源",152000,2,"词"],["理想国",117000,2,"词"],["沉思录",28000,2,"词"],["君主论",27000,2,"词"],["利维坦",200000,2,"词"],["论法的精神",250000,2,"词"],["社会契约论",60000,2,"词"],["一千零一夜",500000,2,"词"],["摩诃婆罗多",1800000,2,"词"],["罗摩衍那",250000,2,"词"],["吉檀迦利",15000,2,"词"],["列王纪",300000,1,"词"]];
  var LIT_BOOKS_EN = {"红楼梦": "Dream of the Red Chamber", "三国演义": "Romance of the Three Kingdoms", "西游记": "Journey to the West", "水浒传": "Water Margin", "金瓶梅": "The Plum in the Golden Vase", "儒林外史": "The Scholars", "聊斋志异": "Strange Tales from a Chinese Studio", "封神演义": "Investiture of the Gods", "东周列国志": "Romance of the Eastern Zhou Kingdoms", "镜花缘": "Flowers in the Mirror", "老残游记": "The Travels of Lao Can", "官场现形记": "Officialdom Unmasked", "二十年目睹之怪现状": "Strange Events Eyewitnessed Over Twenty Years", "儿女英雄传": "The Heroic Sons and Daughters", "三侠五义": "The Seven Heroes and Five Gallants", "隋唐演义": "Romance of the Sui and Tang Dynasties", "说岳全传": "The Complete Story of Yue Fei", "浮生六记": "Six Records of a Floating Life", "世说新语": "A New Account of the Tales of the World", "搜神记": "In Search of the Supernatural", "喻世明言": "Stories to Enlighten the World", "警世通言": "Stories to Caution the World", "醒世恒言": "Stories to Awaken the World", "初刻拍案惊奇": "Slapping the Table in Amazement (First Series)", "二刻拍案惊奇": "Slapping the Table in Amazement (Second Series)", "西厢记": "The Romance of the Western Wing", "牡丹亭": "The Peony Pavilion", "桃花扇": "The Peach Blossom Fan", "长生殿": "The Palace of Eternal Youth", "楚辞": "Songs of Chu", "诗经": "Classic of Poetry", "论语": "The Analects", "道德经": "Tao Te Ching", "孙子兵法": "The Art of War", "庄子": "Zhuangzi", "孟子": "Mencius", "史记": "Records of the Grand Historian", "汉书": "Book of Han", "后汉书": "Book of the Later Han", "三国志": "Records of the Three Kingdoms", "资治通鉴": "Comprehensive Mirror in Aid of Governance", "战国策": "Strategies of the Warring States", "左传": "Zuo Tradition", "山海经": "Classic of Mountains and Seas", "徐霞客游记": "The Travels of Xu Xiake", "本草纲目": "Compendium of Materia Medica", "天工开物": "The Exploitation of the Works of Nature", "梦溪笔谈": "Dream Pool Essays", "文心雕龙": "The Literary Mind and the Carving of Dragons", "人间词话": "Poetic Remarks in the Human World", "唐诗三百首": "Three Hundred Tang Poems", "宋词三百首": "Three Hundred Song Ci Poems", "呐喊": "Call to Arms", "彷徨": "Wandering", "朝花夕拾": "Dawn Blossoms Plucked at Dusk", "骆驼祥子": "Rickshaw Boy", "四世同堂": "Four Generations Under One Roof", "茶馆": "Teahouse", "雷雨": "Thunderstorm", "家": "Family", "春": "Spring", "秋": "Autumn", "围城": "Fortress Besieged", "边城": "Border Town", "活着": "To Live", "平凡的世界": "Ordinary World", "白鹿原": "White Deer Plain", "红高粱家族": "Red Sorghum", "丰乳肥臀": "Big Breasts and Wide Hips", "许三观卖血记": "Chronicle of a Blood Merchant", "长恨歌": "The Song of Everlasting Sorrow", "射雕英雄传": "The Legend of the Condor Heroes", "天龙八部": "Demi-Gods and Semi-Devils", "鹿鼎记": "The Deer and the Cauldron", "笑傲江湖": "The Smiling, Proud Wanderer", "神雕侠侣": "The Return of the Condor Heroes", "倚天屠龙记": "The Heaven Sword and Dragon Saber", "三体": "The Three-Body Problem", "三体II·黑暗森林": "The Dark Forest", "三体III·死神永生": "Death's End", "明朝那些事儿": "Those Things in the Ming Dynasty", "万历十五年": "1587, a Year of No Significance", "四库全书": "Complete Library of the Four Treasuries", "永乐大典": "Yongle Encyclopedia", "古今图书集成": "Complete Classics Collection of Ancient China", "大藏经": "Chinese Buddhist Canon", "道藏": "Taoist Canon", "二十四史": "Twenty-Four Histories", "全唐文": "Complete Tang Prose", "明实录": "Veritable Records of the Ming", "宋会要辑稿": "Compendium of Song Administrative Documents", "续资治通鉴长编": "Extended Continuation of the Comprehensive Mirror", "册府元龟": "The Prime Tortoise of the Record Bureau", "文苑英华": "Finest Blossoms in the Garden of Literature", "太平御览": "Imperial Readings of the Taiping Era", "康熙字典": "Kangxi Dictionary", "宋史": "History of Song", "清史稿": "Draft History of Qing", "明史": "History of Ming", "全唐诗": "Complete Tang Poems", "太平广记": "Extensive Records of the Taiping Era", "全宋词": "Complete Song Ci", "追忆似水年华": "In Search of Lost Time", "克拉丽莎": "Clarissa", "战争与和平": "War and Peace", "悲惨世界": "Les Misérables", "基督山伯爵": "The Count of Monte Cristo", "堂吉诃德": "Don Quixote", "卡拉马佐夫兄弟": "The Brothers Karamazov", "大卫·科波菲尔": "David Copperfield", "荒凉山庄": "Bleak House", "安娜·卡列尼娜": "Anna Karenina", "米德尔马契": "Middlemarch", "尤利西斯": "Ulysses", "罪与罚": "Crime and Punishment", "白鲸": "Moby-Dick", "飘": "Gone with the Wind", "百年孤独": "One Hundred Years of Solitude", "霍乱时期的爱情": "Love in the Time of Cholera", "大师与玛格丽特": "The Master and Margarita", "日瓦戈医生": "Doctor Zhivago", "死魂灵": "Dead Souls", "父与子": "Fathers and Sons", "叶甫盖尼·奥涅金": "Eugene Onegin", "白痴": "The Idiot", "群魔": "Demons", "了不起的盖茨比": "The Great Gatsby", "老人与海": "The Old Man and the Sea", "永别了，武器": "A Farewell to Arms", "丧钟为谁而鸣": "For Whom the Bell Tolls", "太阳照常升起": "The Sun Also Rises", "麦田里的守望者": "The Catcher in the Rye", "汤姆叔叔的小屋": "Uncle Tom's Cabin", "小妇人": "Little Women", "绿山墙的安妮": "Anne of Green Gables", "哈克贝利·费恩历险记": "Adventures of Huckleberry Finn", "汤姆·索亚历险记": "The Adventures of Tom Sawyer", "金银岛": "Treasure Island", "野性的呼唤": "The Call of the Wild", "白牙": "White Fang", "丛林之书": "The Jungle Book", "柳林风声": "The Wind in the Willows", "彼得·潘": "Peter Pan", "爱丽丝漫游奇境": "Alice's Adventures in Wonderland", "镜中奇遇": "Through the Looking-Glass", "绿野仙踪": "The Wonderful Wizard of Oz", "小王子": "The Little Prince", "伊索寓言": "Aesop's Fables", "变形记": "The Metamorphosis", "审判": "The Trial", "城堡": "The Castle", "局外人": "The Stranger", "鼠疫": "The Plague", "1984": "1984", "动物农场": "Animal Farm", "美丽新世界": "Brave New World", "华氏451": "Fahrenheit 451", "蝇王": "Lord of the Flies", "使女的故事": "The Handmaid's Tale", "沙丘": "Dune", "基地": "Foundation", "神经漫游者": "Neuromancer", "魔戒": "The Lord of the Rings", "霍比特人": "The Hobbit", "纳尼亚传奇": "The Chronicles of Narnia", "哈利·波特与魔法石": "Harry Potter and the Philosopher's Stone", "哈利·波特与凤凰社": "Harry Potter and the Order of the Phoenix", "冰与火之歌·权力的游戏": "A Game of Thrones", "福尔摩斯探案全集": "The Complete Sherlock Holmes", "血字的研究": "A Study in Scarlet", "巴斯克维尔的猎犬": "The Hound of the Baskervilles", "东方快车谋杀案": "Murder on the Orient Express", "无人生还": "And Then There Were None", "达·芬奇密码": "The Da Vinci Code", "玫瑰的名字": "The Name of the Rose", "不能承受的生命之轻": "The Unbearable Lightness of Being", "好兵帅克": "The Good Soldier Švejk", "静静的顿河": "And Quiet Flows the Don", "傲慢与偏见": "Pride and Prejudice", "理智与情感": "Sense and Sensibility", "爱玛": "Emma", "劝导": "Persuasion", "简·爱": "Jane Eyre", "呼啸山庄": "Wuthering Heights", "德伯家的苔丝": "Tess of the d'Urbervilles", "远大前程": "Great Expectations", "双城记": "A Tale of Two Cities", "雾都孤儿": "Oliver Twist", "匹克威克外传": "The Pickwick Papers", "弗兰肯斯坦": "Frankenstein", "德古拉": "Dracula", "道林·格雷的画像": "The Picture of Dorian Gray", "化身博士": "Strange Case of Dr Jekyll and Mr Hyde", "时间机器": "The Time Machine", "世界大战": "The War of the Worlds", "格列佛游记": "Gulliver's Travels", "鲁滨逊漂流记": "Robinson Crusoe", "汤姆·琼斯": "Tom Jones", "项狄传": "Tristram Shandy", "查泰莱夫人的情人": "Lady Chatterley's Lover", "达洛维夫人": "Mrs Dalloway", "到灯塔去": "To the Lighthouse", "红字": "The Scarlet Letter", "贵妇画像": "The Portrait of a Lady", "美国的悲剧": "An American Tragedy", "嘉莉妹妹": "Sister Carrie", "马丁·伊登": "Martin Eden", "愤怒的葡萄": "The Grapes of Wrath", "人鼠之间": "Of Mice and Men", "杀死一只知更鸟": "To Kill a Mockingbird", "第二十二条军规": "Catch-22", "五号屠场": "Slaughterhouse-Five", "源氏物语": "The Tale of Genji", "平家物语": "The Tale of the Heike", "枕草子": "The Pillow Book", "徒然草": "Essays in Idleness", "我是猫": "I Am a Cat", "雪国": "Snow Country", "挪威的森林": "Norwegian Wood", "海边的卡夫卡": "Kafka on the Shore", "人间失格": "No Longer Human", "罗生门": "Rashomon", "金阁寺": "The Temple of the Golden Pavilion", "细雪": "The Makioka Sisters", "白夜行": "Journey Under the Midnight Sun", "解忧杂货店": "The Miracles of the Namiya General Store", "神曲": "The Divine Comedy", "十日谈": "The Decameron", "坎特伯雷故事集": "The Canterbury Tales", "失乐园": "Paradise Lost", "贝奥武夫": "Beowulf", "伊利亚特": "The Iliad", "奥德赛": "The Odyssey", "埃涅阿斯纪": "The Aeneid", "浮士德": "Faust", "少年维特的烦恼": "The Sorrows of Young Werther", "魔山": "The Magic Mountain", "布登勃洛克一家": "Buddenbrooks", "西线无战事": "All Quiet on the Western Front", "铁皮鼓": "The Tin Drum", "香水": "Perfume", "朗读者": "The Reader", "查拉图斯特拉如是说": "Thus Spoke Zarathustra", "资本论": "Das Kapital", "国富论": "The Wealth of Nations", "物种起源": "On the Origin of Species", "理想国": "The Republic", "沉思录": "Meditations", "君主论": "The Prince", "利维坦": "Leviathan", "论法的精神": "The Spirit of the Laws", "社会契约论": "The Social Contract", "一千零一夜": "One Thousand and One Nights", "摩诃婆罗多": "Mahabharata", "罗摩衍那": "Ramayana", "吉檀迦利": "Gitanjali", "列王纪": "Shahnameh"};
  var LIT_MIN_M = 1, LIT_MAX_M = 50000;

  function litSeed(total, range) {
    var r = range === "7" ? 7 : range === "30" ? 30 : 365;
    var x = (Math.floor(total) % 4294967296) ^ 2166136261;
    x = Math.imul(x ^ (x >>> 15), 2246822507) >>> 0;
    x = (x + Math.imul(r, 2654435761)) >>> 0;
    return x >>> 0;
  }

  // Pick uniformly among works whose copy count stays inside 1..1000. The
  // pseudo-random draw is seeded by (total, range) so it is stable per view
  // and reshuffles whenever the numbers change.
  function litPickBook(total, range) {
    if (!(total > 0)) return null;
    var cands = [];
    for (var i = 0; i < LIT_BOOKS.length; i++) {
      var b = LIT_BOOKS[i];
      var m = total / b[1];
      if (m >= LIT_MIN_M && m <= LIT_MAX_M) cands.push({ title: b[0], titleEn: LIT_BOOKS_EN[b[0]] || b[0], len: b[1], unit: b[3], m: m, over: false });
    }
    if (cands.length) {
      var t = litSeed(total, range) >>> 0;
      t = (t + 0x6D2B79F5) >>> 0;
      var r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      var u = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
      return cands[Math.floor(u * cands.length) % cands.length];
    }
    // Only when even the longest work yields >1000 copies: show it with a cap.
    var longest = LIT_BOOKS[0];
    for (var j = 1; j < LIT_BOOKS.length; j++) if (LIT_BOOKS[j][1] > longest[1]) longest = LIT_BOOKS[j];
    var mm = total / longest[1];
    if (mm < 1) return null;
    return { title: longest[0], titleEn: LIT_BOOKS_EN[longest[0]] || longest[0], len: longest[1], unit: longest[3], m: mm, over: mm > LIT_MAX_M };
  }

  function litFmtMultiple(m) {
    if (m >= 1000) return Math.round(m).toLocaleString("en-US");
    if (m >= 100) return String(Math.round(m));
    return (Math.round(m * 10) / 10).toFixed(1);
  }

  function litFmtLen(n) {
    if (localeState.tag === "zh") {
      if (n >= 1e8) return (Math.round(n / 1e7) / 10) + " 亿";
      if (n >= 1e4) return Math.round(n / 1e4) + " 万";
      return String(n);
    }
    if (n >= 1e9) return (Math.round(n / 1e8) / 10) + "B";
    if (n >= 1e6) return (Math.round(n / 1e5) / 10) + "M";
    if (n >= 1e3) return (Math.round(n / 1e2) / 10) + "K";
    return String(n);
  }

  function litTitleOf(pick) { return localeState.tag === "en" ? (pick.titleEn || pick.title) : pick.title; }
  function litUnitOf(unit) { return localeState.tag === "en" ? (unit === "字" ? "characters" : "words") : unit; }

  function renderLiterature(host, total, range) {
    var el = host.querySelector("[data-uc-lit]");
    if (!el) return;
    var pick = litPickBook(total, range);
    usageState.literature = null;
    if (!pick) {
      el.classList.remove("on");
      el.textContent = "";
      el.removeAttribute("data-tip");
      return;
    }
    var rangeTxt = tr(range === "7" ? "uc.rangeLabel.7" : range === "30" ? "uc.rangeLabel.30" : "uc.rangeLabel.all");
    var mTxt = pick.over ? tr("uc.lit.over") : litFmtMultiple(pick.m);
    var titleShow = litTitleOf(pick);
    var unitShow = litUnitOf(pick.unit);
    el.classList.add("on");
    el.innerHTML = '<span class="oc-uc-lit-lead">' + usageEsc(tr("uc.lit.lead")) + '</span><span class="oc-uc-lit-num">' + mTxt +
      '</span><span class="oc-uc-lit-lead">' + usageEsc(tr("uc.lit.unit")) + '</span><span class="oc-uc-lit-title">' + tr("uc.lit.title", { t: usageEsc(titleShow) }) + "</span>";
    el.setAttribute("data-tip",
      tr("uc.lit.tip", {
        range: rangeTxt, total: usageFmt(total), m: pick.over ? tr("uc.lit.over") : litFmtMultiple(pick.m),
        title: titleShow, len: litFmtLen(pick.len), unit: unitShow
      }));
    usageState.literature = {
      range: range, title: pick.title, titleEn: pick.titleEn, titleShown: titleShow, multiple: pick.over ? null : Math.round(pick.m * 10) / 10,
      over: !!pick.over, total: total, bookLength: pick.len, unit: pick.unit, unitShown: unitShow
    };
  }

  function usageDayNum(ymd) {
    var p = String(ymd || "").split("-");
    return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
  }
  function usageDateStr(n) { return new Date(n * 86400000).toISOString().slice(0, 10); }
  function usageMonday(n) { return n - ((new Date(n * 86400000).getUTCDay() + 6) % 7); }

  function parseUsageDaily(res) {
    var arr = (res && res.aggregates && res.aggregates.daily) ||
      (res && (res.daily || res.days || res.dailyUsage)) || (Array.isArray(res) ? res : []);
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var x = arr[i] || {};
      var date = String(x.date || x.day || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      var tok = Number(x.tokens != null ? x.tokens : (x.totalTokens != null ? x.totalTokens : x.total));
      if (!isFinite(tok)) tok = 0;
      out.push({ date: date, tokens: tok });
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return out;
  }

  function parseUsageProviders(res) {
    var list = (res && res.providers) || [];
    var filter = USAGE_PROVIDER_FILTER.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var id = String(p.provider || p.id || "");
      if (!id) continue;
      if (filter.length && filter.indexOf(id) < 0) continue;
      var row = {
        id: id,
        name: String(p.displayName || p.provider || id),
        plan: String(p.plan || ""),
        percent: null,
        detail: "",
        imported: false
      };
      var wins = (p.windows || []).filter(function (w) { return w && typeof w.usedPercent === "number" && isFinite(w.usedPercent); });
      if (wins.length) {
        wins.sort(function (a, b) { return b.usedPercent - a.usedPercent; });
        var w = wins[0];
        row.percent = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
        row.win = String(w.label || "");
        row.detail = (w.label ? w.label + " · " : "") + row.percent + "% left";
        if (w.resetAt) {
          try {
            var rd = new Date(w.resetAt);
            if (!isNaN(rd.getTime())) row.detail += " · resets " + (rd.getMonth() + 1) + "/" + rd.getDate() + " " + String(rd.getHours()).padStart(2, "0") + ":" + String(rd.getMinutes()).padStart(2, "0");
          } catch (e) {}
        }
      } else if (Array.isArray(p.billing) && p.billing.length) {
        var b = p.billing.filter(function (x) { return x && x.type === "budget"; })[0] || p.billing[0] || {};
        if (b.type === "budget" && Number(b.limit) > 0) {
          row.percent = Math.max(0, Math.min(100, Math.round((Number(b.used) / Number(b.limit)) * 100)));
          row.detail = usageFmt(b.used) + " / " + usageFmt(b.limit) + (b.unit ? " " + b.unit : "");
        } else if (b.type === "balance") {
          row.detail = (b.amount != null ? b.amount : "") + (b.unit ? " " + b.unit : "");
        }
      }
      if (!row.detail) row.detail = String(p.summary || "");
      if (row.plan && row.plan !== "Unavailable") row.detail = row.plan + " · " + row.detail;
      if (row.detail || row.percent != null) out.push(row);
    }
    return out;
  }

  function usageResetSuffix(resetAt) {
    if (!resetAt) return "";
    try {
      var rd = new Date(resetAt);
      if (isNaN(rd.getTime()) || rd.getTime() <= Date.now()) return "";
      return tr("uc.reset", {
        m: rd.getMonth() + 1, d: rd.getDate(),
        hh: String(rd.getHours()).padStart(2, "0"),
        mm: String(rd.getMinutes()).padStart(2, "0")
      });
    } catch (e) { return ""; }
  }

  // OpenClaw built-in subscription logins (OpenAI ChatGPT / Google Gemini CLI / …)
  // arrive as models.authStatus providers[].profiles[].usage.
  function parseAuthAccounts(res) {
    var out = [];
    var list = (res && res.providers) || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var profiles = Array.isArray(p.profiles) ? p.profiles : [];
      for (var j = 0; j < profiles.length; j++) {
        var prof = profiles[j] || {};
        var u = prof.usage;
        if (!u) continue;
        var wins = (Array.isArray(u.windows) ? u.windows : []).filter(function (w) {
          return w && typeof w.usedPercent === "number" && isFinite(w.usedPercent);
        });
        if (!wins.length) continue;
        var parts = [];
        var tightest = 101;
        var tightReset = 0;
        var tightLabel = "";
        var plan = String(prof.planLabel || u.plan || "");
        if (plan === "Unavailable") plan = "";
        for (var k = 0; k < wins.length; k++) {
          var w = wins[k];
          var left = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
          if (left < tightest) { tightest = left; tightReset = w.resetAt || 0; tightLabel = String(w.label || ""); }
          parts.push((w.label ? w.label + " " : "") + left + "%");
        }
        var baseName = String(p.displayName || p.provider || u.providerId || "");
        var planShort = plan.replace(/^Google\s+/i, "").replace(/\s*plan$/i, "").trim();
        var name = planShort ? baseName + " " + planShort : baseName;
        var detail = parts.join(" · ");
        out.push({
          id: "acct:" + String(p.provider || u.providerId || "") + ":" + String(prof.profileId || j),
          provider: String(p.provider || u.providerId || ""),
          name: name,
          plan: plan,
          percent: tightest === 101 ? null : tightest,
          win: tightLabel,
          detail: detail,
          note: detail + tr("uc.left") + usageResetSuffix(tightReset),
          tip: name + (detail ? " · " + detail : "") + tr("uc.left") + usageResetSuffix(tightReset),
          account: true
        });
      }
    }
    return out;
  }

  function parseOpencodeUsage(j) {
    var u = j && j.usage;
    if (!u || typeof u !== "object") return null;
    var defs = [["rolling", tr("uc.win.5h")], ["weekly", tr("uc.win.week")], ["monthly", tr("uc.win.month")]];
    var parts = [];
    var tightest = 101;
    var tightReset = "";
    var tightLabel = "";
    for (var i = 0; i < defs.length; i++) {
      var w = u[defs[i][0]];
      if (!w || typeof w.percent !== "number" || !isFinite(w.percent)) continue;
      var left = Math.max(0, Math.min(100, Math.round(100 - w.percent)));
      if (left < tightest) { tightest = left; tightReset = w.resetsAt || ""; tightLabel = defs[i][1]; }
      parts.push(defs[i][1] + " " + left + "%");
    }
    if (!parts.length) return null;
    var base = parts.join(" · ");
    return {
      percent: tightest,
      win: tightLabel,
      detail: base,
      note: base + tr("uc.left") + usageResetSuffix(tightReset ? Date.parse(tightReset) : 0),
      tip: "OpenCode Go · " + base + tr("uc.left") + usageResetSuffix(tightReset ? Date.parse(tightReset) : 0),
      windows: parts.length
    };
  }

  function opencodeKey() {
    var k = "";
    try { k = localStorage.getItem("oc.opencodeKey") || ""; } catch (e) {}
    if (!k) k = OPENCODE_KEY_INLINE;
    return String(k || "").trim();
  }

  function opencodeKeySource() {
    try { if (localStorage.getItem("oc.opencodeKey")) return "settings"; } catch (e) {}
    return OPENCODE_KEY_INLINE ? "env" : "";
  }

  function loadOpencodeUsage() {
    var key = opencodeKey();
    if (!key) {
      usageState.opencode = null;
      usageState.opencodeError = "";
      usageState.opencodeLoading = false;
      renderUsageCard();
      return;
    }
    if (usageState.opencodeLoading) return;
    var reqId = "oc-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);
    usageState.opencodeReqId = reqId;
    usageState.opencodeLoading = true;
    usageState.opencodeError = "";
    renderUsageCard();
    syncQuotaSection();
    // The page CSP only allows connect-src 'self'; the Rust host performs
    // the request (hidden curl.exe, key on stdin) and answers over the bridge.
    if (!post({ type: "opencode-usage", id: reqId, key: key })) {
      usageState.opencodeLoading = false;
      usageState.opencodeError = tr("set.quota.opencode.err.host");
      renderUsageCard();
      syncQuotaSection();
      return;
    }
    setTimeout(function () {
      if (usageState.opencodeReqId === reqId && usageState.opencodeLoading) {
        usageState.opencodeLoading = false;
        usageState.opencodeError = tr("set.quota.opencode.err.timeout");
        renderUsageCard();
        syncQuotaSection();
      }
    }, 25000);
  }

  function onOpencodeUsageResult(data) {
    if (!data || data.type !== "opencode-usage") return;
    if (data.id && usageState.opencodeReqId && data.id !== usageState.opencodeReqId) return;
    usageState.opencodeLoading = false;
    if (!data.ok) {
      usageState.opencode = null;
      usageState.opencodeError = String(data.error || tr("set.quota.opencode.err.generic"));
      writeUsageCache();
      renderUsageCard();
      syncQuotaSection();
      return;
    }
    var status = Number(data.status) || 0;
    if (status === 401) {
      usageState.opencode = null;
      usageState.opencodeError = tr("set.quota.opencode.err.401");
    } else if (status === 403) {
      usageState.opencode = null;
      usageState.opencodeError = tr("set.quota.opencode.err.403");
    } else if (status !== 200) {
      usageState.opencode = null;
      usageState.opencodeError = "HTTP " + status;
    } else {
      try {
        var j = typeof data.body === "string" ? JSON.parse(data.body) : data.body;
        var open = parseOpencodeUsage(j);
        if (open) { usageState.opencode = open; usageState.opencodeError = ""; usageState.opencodeAt = Date.now(); writeUsageCache(); }
        else { usageState.opencode = null; usageState.opencodeError = tr("set.quota.opencode.err.fields"); }
      } catch (e) {
        usageState.opencode = null;
        usageState.opencodeError = tr("set.quota.opencode.err.json");
      }
    }
    if (!usageState.opencode) writeUsageCache();
    renderUsageCard();
    syncQuotaSection();
  }

  function readImportedQuota() {
    var out = [];
    function take(raw) {
      if (!raw) return;
      var parsed = raw;
      if (typeof raw === "string") {
        try { parsed = JSON.parse(raw); } catch (e) { return; }
      }
      var arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.providers) ? parsed.providers : []);
      for (var i = 0; i < arr.length; i++) {
        var x = arr[i] || {};
        var name = String(x.name || x.provider || x.label || "").trim();
        if (!name) continue;
        var pct = x.percent != null ? Number(x.percent) : (x.remainingPercent != null ? Number(x.remainingPercent) : null);
        if (pct != null && !isFinite(pct)) pct = null;
        out.push({
          id: "import:" + name,
          name: name,
          plan: "",
          percent: pct == null ? null : Math.max(0, Math.min(100, Math.round(pct))),
          detail: String(x.detail || x.note || x.summary || ""),
          imported: true
        });
      }
    }
    try { take(localStorage.getItem("oc.quotaImport") || ""); } catch (e) {}
    if (USAGE_IMPORT_INLINE) take(USAGE_IMPORT_INLINE);
    return out;
  }

  function usagePrefsEnabled() {
    if (!USAGE_CARD) return false;
    try { return localStorage.getItem("oc.usageCard") !== "0"; } catch (e) { return true; }
  }

  // ===== Big greeting on /new (W7-051) =====
  // Time-of-day greeting plus calendar/holiday greetings. The calendar follows
  // the OpenClaw UI language/region published on <html lang>, while the copy
  // follows the overlay locale (which itself follows OpenClaw by default).
  // A holiday replaces the time-of-day line: "圣诞快乐，未华" / "Merry Christmas, 未华".
  var greetingState = { mounted: false, text: "", phrase: "", name: "", kind: "", holiday: "", birthday: false, region: "", lang: "", hour: 0, date: "" };
  var greetingTimer = null;

  function greetParams() {
    try { return new URLSearchParams(location.search || ""); } catch (e) { return null; }
  }

  function greetNow() {
    var d = new Date();
    var sp = greetParams();
    if (sp) {
      var ds = sp.get("ocGreetDate");
      var m = ds && /^(\d{4})-(\d{2})-(\d{2})$/.exec(ds);
      if (m) d = new Date(+m[1], +m[2] - 1, +m[3], d.getHours(), d.getMinutes(), 0, 0);
      var hs = sp.get("ocGreetHour");
      if (hs != null && hs !== "" && isFinite(+hs)) d.setHours(Math.max(0, Math.min(23, +hs)));
    }
    return d;
  }

  function greetTag() {
    var raw = "";
    var sp = greetParams();
    if (sp) raw = sp.get("ocGreetTag") || "";
    if (!raw) { try { raw = document.documentElement.getAttribute("lang") || ""; } catch (e) {} }
    if (!raw) { try { raw = (navigator && (navigator.language || (navigator.languages && navigator.languages[0]))) || ""; } catch (e) {} }
    raw = String(raw || "").replace(/_/g, "-").toLowerCase();
    var p = raw.split("-"), lang = p[0] || "zh", region = "";
    for (var i = 1; i < p.length; i++) {
      if (/^[a-z]{2}$/.test(p[i]) || /^\d{3}$/.test(p[i])) { region = p[i]; break; }
      if (p[i] === "hant" && !region) region = "tw";
    }
    if (!region) region = lang === "zh" ? "cn" : lang === "en" ? "us" : "";
    return { lang: lang, region: region, tag: lang + (region ? "-" + region : "") };
  }

  function greetDaysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
  function greetNthWeekday(y, m, wd, n) {
    var first = new Date(y, m - 1, 1).getDay();
    var d = 1 + ((wd - first + 7) % 7) + (n - 1) * 7;
    return d <= greetDaysInMonth(y, m) ? d : 0;
  }
  function greetLastWeekday(y, m, wd) {
    var last = greetDaysInMonth(y, m);
    var lw = new Date(y, m - 1, last).getDay();
    return last - ((lw - wd + 7) % 7);
  }
  function greetEaster(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31);
    var day = ((h + l - 7 * m + 114) % 31) + 1;
    return { month: month, day: day };
  }
  function greetQingming(y) {
    if (y >= 2000 && y <= 2099) {
      var Y = y % 100;
      return Math.floor(Y * 0.2422 + 4.81) - Math.floor(Y / 4);
    }
    return 5;
  }
  var greetLunarFmt = null;
  function greetLunar(date) {
    try {
      if (!greetLunarFmt) greetLunarFmt = new Intl.DateTimeFormat("en-u-ca-chinese", { month: "numeric", day: "numeric", timeZone: "UTC" });
      var utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12));
      var parts = greetLunarFmt.formatToParts(utc), month = 0, day = 0, leap = false;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === "month") { leap = /bis/i.test(parts[i].value); month = parseInt(parts[i].value, 10) || 0; }
        else if (parts[i].type === "day") day = parseInt(parts[i].value, 10) || 0;
      }
      if (!month || !day) return null;
      return { month: month, day: day, leap: leap };
    } catch (e) { return null; }
  }

  function greetHolidayFor(d, info) {
    var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    var lang = info.lang, reg = info.region;
    function H(key, zh, en) { return { key: key, zh: zh, en: en }; }

    if (lang === "zh") {
      var lunar = greetLunar(d);
      if (lunar && !lunar.leap) {
        if (lunar.month === 1 && lunar.day === 1) return H("lunar-new-year", "春节快乐", "Happy Lunar New Year");
        if (lunar.month === 1 && lunar.day === 15) return H("lantern", "元宵节快乐", "Happy Lantern Festival");
        if (lunar.month === 5 && lunar.day === 5) return H("dragon-boat", "端午安康", "Happy Dragon Boat Festival");
        if (lunar.month === 7 && lunar.day === 7) return H("qixi", "七夕快乐", "Happy Qixi Festival");
        if (lunar.month === 8 && lunar.day === 15) return H("mid-autumn", "中秋快乐", "Happy Mid-Autumn Festival");
        if (lunar.month === 9 && lunar.day === 9) return H("double-ninth", "重阳安康", "Happy Double Ninth Festival");
        if (lunar.month === 12 && lunar.day === 8) return H("laba", "腊八节快乐", "Happy Laba Festival");
      }
      var tomorrow = new Date(y, m - 1, day + 1);
      var tl = greetLunar(tomorrow);
      if (tl && !tl.leap && tl.month === 1 && tl.day === 1) return H("lunar-eve", "除夕快乐", "Happy Lunar New Year's Eve");
      if (m === 4 && day === greetQingming(y) && reg !== "sg" && reg !== "my") return H("qingming", "清明安康", "Happy Qingming Festival");
      if (m === 5 && day === 1) return H("labor-day", "劳动节快乐", "Happy Labour Day");
      if (m === 9 && day === 10 && reg === "cn") return H("teachers", "教师节快乐", "Happy Teachers' Day");
      if (m === 10 && day === 1 && reg !== "tw") return H("national-day", "国庆快乐", "Happy National Day");
      if (m === 10 && day === 10 && reg === "tw") return H("double-ten", "双十节快乐", "Happy Double Ten Day");
      if (reg === "sg" && m === 8 && day === 9) return H("sg-national", "新加坡国庆快乐", "Happy National Day");
      if (reg === "my" && m === 8 && day === 31) return H("my-national", "马来西亚国庆快乐", "Happy Merdeka Day");
      if (m === 5 && day === greetNthWeekday(y, 5, 0, 2)) return H("mothers", "母亲节快乐", "Happy Mother's Day");
      if (m === 6 && day === greetNthWeekday(y, 6, 0, 3)) return H("fathers", "父亲节快乐", "Happy Father's Day");
      if (m === 11 && day === greetNthWeekday(y, 11, 4, 4)) return H("thanksgiving", "感恩节快乐", "Happy Thanksgiving");
    } else if (lang === "en") {
      var may1 = greetNthWeekday(y, 5, 1, 1);
      var mayLast = greetLastWeekday(y, 5, 1);
      var sep1 = greetNthWeekday(y, 9, 1, 1);
      var oct2 = greetNthWeekday(y, 10, 1, 2);
      var nov4 = greetNthWeekday(y, 11, 4, 4);
      var sunMay2 = greetNthWeekday(y, 5, 0, 2);
      var sunJun3 = greetNthWeekday(y, 6, 0, 3);
      var sunSep1 = greetNthWeekday(y, 9, 0, 1);
      if (reg === "us") {
        if (m === 1 && day === greetNthWeekday(y, 1, 1, 3)) return H("mlk", "马丁·路德·金纪念日快乐", "Happy Martin Luther King Jr. Day");
        if (m === 2 && day === greetNthWeekday(y, 2, 1, 3)) return H("presidents", "总统日快乐", "Happy Presidents' Day");
        if (m === 5 && day === greetLastWeekday(y, 5, 1)) return H("memorial", "阵亡将士纪念日安康", "Happy Memorial Day");
        if (m === 6 && day === 19) return H("juneteenth", "六月节快乐", "Happy Juneteenth");
        if (m === 7 && day === 4) return H("independence", "独立日快乐", "Happy Fourth of July");
        if (m === 9 && day === sep1) return H("labor", "劳动节快乐", "Happy Labor Day");
        if (m === 10 && day === oct2) return H("columbus", "哥伦布日快乐", "Happy Columbus Day");
        if (m === 11 && day === 11) return H("veterans", "退伍军人节快乐", "Happy Veterans Day");
        if (m === 11 && day === nov4) return H("thanksgiving", "感恩节快乐", "Happy Thanksgiving");
        if (m === 5 && day === sunMay2) return H("mothers", "母亲节快乐", "Happy Mother's Day");
        if (m === 6 && day === sunJun3) return H("fathers", "父亲节快乐", "Happy Father's Day");
      } else if (reg === "gb") {
        if (m === 4 && day === 23) return H("stgeorge", "圣乔治日快乐", "Happy St George's Day");
        if (m === 5 && day === may1) return H("mayday", "五月银行假日快乐", "Happy Early May Bank Holiday");
        if (m === 5 && day === mayLast) return H("springbank", "春季银行假日快乐", "Happy Spring Bank Holiday");
        if (m === 8 && day === greetLastWeekday(y, 8, 1)) return H("summerbank", "夏季银行假日快乐", "Happy Summer Bank Holiday");
        if (m === 11 && day === 5) return H("bonfire", "篝火之夜快乐", "Happy Bonfire Night");
        if (m === 12 && day === 26) return H("boxing", "节礼日快乐", "Happy Boxing Day");
        if (m === 6 && day === sunJun3) return H("fathers", "父亲节快乐", "Happy Father's Day");
      } else if (reg === "ca") {
        if (m === 2 && day === greetNthWeekday(y, 2, 1, 3)) return H("familyday", "家庭日快乐", "Happy Family Day");
        if (m === 5 && day === 24 - ((new Date(y, 4, 24).getDay() + 6) % 7)) return H("victoria", "维多利亚日快乐", "Happy Victoria Day");
        if (m === 7 && day === 1) return H("canada", "加拿大国庆快乐", "Happy Canada Day");
        if (m === 9 && day === sep1) return H("labour", "劳动节快乐", "Happy Labour Day");
        if (m === 10 && day === greetNthWeekday(y, 10, 1, 2)) return H("thanksgiving", "感恩节快乐", "Happy Thanksgiving");
        if (m === 12 && day === 26) return H("boxing", "节礼日快乐", "Happy Boxing Day");
        if (m === 5 && day === sunMay2) return H("mothers", "母亲节快乐", "Happy Mother's Day");
        if (m === 6 && day === sunJun3) return H("fathers", "父亲节快乐", "Happy Father's Day");
      } else if (reg === "au") {
        if (m === 1 && day === 26) return H("australia", "澳大利亚国庆快乐", "Happy Australia Day");
        if (m === 12 && day === 26) return H("boxing", "节礼日快乐", "Happy Boxing Day");
        if (m === 5 && day === sunMay2) return H("mothers", "母亲节快乐", "Happy Mother's Day");
        if (m === 9 && day === sunSep1) return H("fathers", "父亲节快乐", "Happy Father's Day");
      } else if (reg === "nz") {
        if (m === 2 && day === 6) return H("waitangi", "怀唐伊日快乐", "Happy Waitangi Day");
        if (m === 12 && day === 26) return H("boxing", "节礼日快乐", "Happy Boxing Day");
        if (m === 5 && day === sunMay2) return H("mothers", "母亲节快乐", "Happy Mother's Day");
        if (m === 9 && day === sunSep1) return H("fathers", "父亲节快乐", "Happy Father's Day");
      } else if (reg === "ie") {
        if (m === 3 && day === 17) return H("stpatrick", "圣帕特里克节快乐", "Happy St. Patrick's Day");
        if (m === 12 && day === 26) return H("boxing", "节礼日快乐", "Happy Boxing Day");
      } else if (reg === "sg") {
        if (m === 8 && day === 9) return H("sg-national", "新加坡国庆快乐", "Happy National Day");
        var lunarSG = greetLunar(d);
        if (lunarSG && !lunarSG.leap && lunarSG.month === 1 && lunarSG.day === 1) return H("lunar-new-year", "农历新年快乐", "Happy Lunar New Year");
      }
    }

    // Shared major holidays (Christmas etc. apply across regions).
    if (m === 1 && day === 1) return H("new-year", "元旦快乐", "Happy New Year");
    if (m === 2 && day === 14) return H("valentines", "情人节快乐", "Happy Valentine's Day");
    if (m === 3 && day === 8) return H("womens", "妇女节快乐", "Happy International Women's Day");
    if (m === 4 && day === 1) return H("april-fools", "愚人节快乐", "Happy April Fools' Day");
    var easter = greetEaster(y);
    if (m === easter.month && day === easter.day) return H("easter", "复活节快乐", "Happy Easter");
    if (m === 6 && day === 1) return H("childrens", "儿童节快乐", "Happy Children's Day");
    if (m === 10 && day === 31) return H("halloween", "万圣节快乐", "Happy Halloween");
    if (m === 12 && day === 24) return H("christmas-eve", "平安夜快乐", "Merry Christmas Eve");
    if (m === 12 && day === 25) return H("christmas", "圣诞快乐", "Merry Christmas");
    if (m === 12 && day === 31) return H("nye", "跨年快乐", "Happy New Year's Eve");
    return null;
  }

  function greetingTimePhrase(d) {
    var h = d.getHours();
    if (h >= 5 && h < 11) return tr("greet.morning");
    if (h >= 11 && h < 13) return tr("greet.noon");
    if (h >= 13 && h < 18) return tr("greet.afternoon");
    return tr("greet.evening");
  }

  function readGreetingCustomName() {
    try { return String(localStorage.getItem("oc.greetCustomName") || "").replace(/\s+/g, " ").trim().slice(0, 40); } catch (e) { return ""; }
  }
  function writeGreetingCustomName(value) {
    var v = String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, 40);
    try { if (v) localStorage.setItem("oc.greetCustomName", v); else localStorage.removeItem("oc.greetCustomName"); } catch (e) {}
    return v;
  }

  function greetingDetectedName() {
    var name = "";
    try {
      var el = anchorEl("sidebarIdentityText");
      if (el) name = String(el.textContent || "").replace(/\s+/g, " ").trim();
      if (!name) {
        var av = document.querySelector("[data-viewer-id][aria-label]");
        if (av) name = String(av.getAttribute("aria-label") || "").split("·")[0].trim();
      }
      if (!name) {
        var btn = document.querySelector('[aria-label^="Identity and app menu for "]');
        if (btn) name = String(btn.getAttribute("aria-label") || "").replace("Identity and app menu for ", "").trim();
      }
    } catch (e) {}
    if (name) {
      name = name.slice(0, 40);
      try { localStorage.setItem("oc.greetName", name); } catch (e) {}
    }
    if (!name) { try { name = String(localStorage.getItem("oc.greetName") || "").slice(0, 40); } catch (e) {} }
    if (!name) name = tr("greet.friend");
    return name;
  }

  function greetingName() {
    return readGreetingCustomName() || greetingDetectedName();
  }

  function greetingMonthDays(month) {
    var m = parseInt(month, 10) || 0;
    if (m === 2) return 29;
    if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
    if (m >= 1 && m <= 12) return 31;
    return 0;
  }

  function readGreetingBirthday() {
    try {
      var m = /^(\d{1,2})-(\d{1,2})$/.exec(String(localStorage.getItem("oc.birthday") || ""));
      if (!m) return null;
      var mo = parseInt(m[1], 10), da = parseInt(m[2], 10);
      if (!mo || mo < 1 || mo > 12) return null;
      var max = greetingMonthDays(mo);
      if (!da || da < 1 || da > max) return null;
      return { month: mo, day: da };
    } catch (e) { return null; }
  }
  function writeGreetingBirthday(month, day) {
    var mo = parseInt(month, 10) || 0, da = parseInt(day, 10) || 0;
    if (!mo || !da || mo < 1 || mo > 12) {
      try { localStorage.removeItem("oc.birthday"); } catch (e) {}
      return null;
    }
    da = Math.min(da, greetingMonthDays(mo));
    try { localStorage.setItem("oc.birthday", (mo < 10 ? "0" : "") + mo + "-" + (da < 10 ? "0" : "") + da); } catch (e) {}
    return { month: mo, day: da };
  }
  function greetingIsBirthday(d) {
    var b = readGreetingBirthday();
    if (!b) return false;
    if (d.getMonth() + 1 !== b.month) return false;
    var max = greetDaysInMonth(d.getFullYear(), b.month);
    return d.getDate() === Math.min(b.day, max);
  }

  function greetingCompose() {
    var d = greetNow();
    var info = greetTag();
    var hol = greetHolidayFor(d, info);
    var isBday = greetingIsBirthday(d);
    var en = localeState.tag === "en";
    var phrase = "";
    if (isBday) phrase = tr("greet.birthday");
    else if (hol) phrase = en && hol.en ? hol.en : (hol.zh || hol.en || "");
    if (!phrase) phrase = greetingTimePhrase(d);
    var name = greetingName();
    var sep = en ? ", " : "，";
    var y = d.getFullYear(), mo = d.getMonth() + 1, da = d.getDate();
    var dateStr = y + "-" + (mo < 10 ? "0" : "") + mo + "-" + (da < 10 ? "0" : "") + da;
    return {
      text: phrase + (name ? sep + name : ""),
      phrase: phrase,
      name: name,
      sep: sep,
      kind: isBday ? "birthday" : (hol ? "holiday" : "time"),
      holiday: isBday ? "" : (hol ? hol.key : ""),
      birthday: !!isBday,
      region: info.tag,
      lang: localeState.tag,
      hour: d.getHours(),
      date: dateStr
    };
  }

  function fitGreeting(el) {
    if (!el) return 0;
    el.style.fontSize = "";
    var size = parseFloat(getComputedStyle(el).fontSize) || 52;
    if (window.innerWidth < 760 && size > 34) { size = 34; el.style.fontSize = size + "px"; }
    var min = 24, guard = 0;
    while (el.scrollWidth > el.clientWidth + 1 && size > min && guard++ < 30) {
      size = Math.max(min, size - 2);
      el.style.fontSize = size + "px";
    }
    return size;
  }

  function ensureGreeting() {
    var scroll = anchorEl("newScroll");
    var g = document.getElementById("oc-greeting");
    if (!scroll) {
      if (g) g.remove();
      greetingState.mounted = false;
      return;
    }
    ensureUsageStyle();
    if (!g) {
      g = document.createElement("div");
      g.id = "oc-greeting";
      g.className = "oc-greeting";
      g.innerHTML = '<span class="oc-greet-phrase"></span><span class="oc-greet-name"></span>';
      g.setAttribute("data-oc-greeting", "1");
    }
    var card = document.getElementById("oc-usage-card");
    var welcome = anchorEl("welcome", scroll);
    if (card && card.parentNode === scroll) {
      if (g.parentNode !== scroll || g.nextElementSibling !== card) scroll.insertBefore(g, card);
      g.classList.remove("oc-greeting--solo");
      g.style.width = "";
    } else if (welcome && welcome.parentNode === scroll) {
      if (g.parentNode !== scroll || g.previousElementSibling !== welcome) scroll.insertBefore(g, welcome.nextSibling);
      g.classList.add("oc-greeting--solo");
      g.style.width = "";
    } else {
      if (g.parentNode) g.remove();
      greetingState.mounted = false;
      return;
    }
    var d = greetingCompose();
    if (g.getAttribute("data-oc-greet-text") !== d.text) {
      var ph = g.querySelector(".oc-greet-phrase");
      var nm = g.querySelector(".oc-greet-name");
      if (ph) ph.textContent = d.phrase + (d.name ? d.sep : "");
      if (nm) nm.textContent = d.name || "";
      g.setAttribute("data-oc-greet-text", d.text);
    }
    g.setAttribute("data-oc-greet-kind", d.kind);
    if (d.holiday) g.setAttribute("data-oc-greet-holiday", d.holiday); else g.removeAttribute("data-oc-greet-holiday");
    greetingState = {
      mounted: true, text: d.text, phrase: d.phrase, name: d.name, kind: d.kind, holiday: d.holiday,
      birthday: !!d.birthday, region: d.region, lang: d.lang, hour: d.hour, date: d.date
    };
    syncUsageCardWidth();
    if (!card) fitGreeting(g);
    if (!greetingTimer) {
      greetingTimer = setInterval(function () {
        if (anchorEl("newScroll")) ensureGreeting();
      }, 60000);
    }
  }

  function greetingSnapshot() {
    function rect(el) {
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
    }
    var g = document.getElementById("oc-greeting");
    return {
      mounted: !!g,
      text: greetingState.text || "",
      phrase: greetingState.phrase || "",
      name: greetingState.name || "",
      kind: greetingState.kind || "",
      holiday: greetingState.holiday || "",
      isBirthday: !!greetingState.birthday,
      region: greetingState.region || "",
      lang: greetingState.lang || "",
      hour: greetingState.hour || 0,
      date: greetingState.date || "",
      customName: readGreetingCustomName(),
      birthday: readGreetingBirthday(),
      fontSize: g ? Math.round(parseFloat(getComputedStyle(g).fontSize) || 0) : 0,
      rect: rect(g),
      cardRect: rect(document.getElementById("oc-usage-card")),
      welcomeRect: rect(anchorEl("welcome"))
    };
  }

  function positionUsageRangeThumb(host) {
    try {
      host = host || document.getElementById("oc-usage-card");
      if (!host) return;
      var track = host.querySelector(".oc-uc-ranges");
      var thumb = host.querySelector(".oc-uc-rgthumb");
      var on = host.querySelector(".oc-uc-rg.on");
      if (!track || !thumb || !on) return;
      var w = on.offsetWidth, x = on.offsetLeft;
      if (!w) return;
      thumb.style.width = w + "px";
      thumb.style.transform = "translateX(" + x + "px)";
      if (!track.classList.contains("ready")) requestAnimationFrame(function () { track.classList.add("ready"); });
    } catch (e) {}
  }

  // Local calendar day number (machine local time): the 7d / 30d / all
  // windows always end on today and roll forward by themselves at midnight,
  // instead of being pinned to the last entry of the fetched array.
  function usageLocalDayNum(d) {
    d = d || new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }
  function usageDayKeyNow() { return usageDateStr(usageLocalDayNum()); }
  function usageWindow(range, todayNum) {
    var map = {};
    var daily = usageState.daily || [];
    for (var i = 0; i < daily.length; i++) {
      var k = daily[i] && daily[i].date;
      if (!k) continue;
      map[k] = (map[k] || 0) + (Number(daily[i].tokens) || 0);
    }
    var today = todayNum == null ? usageLocalDayNum() : todayNum;
    var n = range === "7" ? 7 : range === "30" ? 30 : 365;
    var start = today - (n - 1);
    if (range === "all") {
      var sd = usageDayNum(usageState.startDate);
      if (isFinite(sd) && sd < start) start = sd;
    }
    var days = [];
    for (var dn = start; dn <= today; dn++) {
      var ds = usageDateStr(dn);
      days.push({ date: ds, tokens: map[ds] || 0 });
    }
    return { days: days, start: start, end: today };
  }

  function renderUsageCard() {
    var host = document.getElementById("oc-usage-card");
    if (!host) return;
    var range = usageState.range;
    var daily = usageState.daily || [];
    var sub = host.querySelector("[data-uc-sub]");
    var mr = host.querySelector("[data-uc-mrow]");
    var plot = host.querySelector("[data-uc-plot]");
    var tail = host.querySelector("[data-uc-tail]");
    var litEl = host.querySelector("[data-uc-lit]");
    var rowsEl = host.querySelector("[data-uc-rows]");
    var tabs = host.querySelectorAll("[data-uc-range]");
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle("on", tabs[i].getAttribute("data-uc-range") === range);
    positionUsageRangeThumb(host);

    var loadingData = !daily.length && !usageState.loadedAt && !usageState.error;
    if (!usageState.firstPaintAt && daily.length) usageState.firstPaintAt = Math.round(performance.now());
    var win = usageWindow(range);
    var slice = win.days;
    var sum = 0;
    for (var k = 0; k < slice.length; k++) sum += slice[k].tokens || 0;
    var hero = host.querySelector("[data-uc-hero]");
    if (sub) {
      if (loadingData) sub.textContent = tr("uc.loading");
      else if (usageState.error && !daily.length) sub.textContent = tr("uc.nodata");
      else sub.textContent = "· " + tr(range === "7" ? "uc.rangeLabel.7" : range === "30" ? "uc.rangeLabel.30" : "uc.rangeLabel.all");
    }
    if (hero) hero.textContent = loadingData ? "···" : (daily.length ? usageFmt(sum) : "—");

    if (loadingData) {
      // Loading skeleton: no fake zero-height bars before the data lands.
      mr.innerHTML = "";
      if (range === "all") {
        var dots = "";
        for (var q = 0; q < 70; q++) dots += '<i class="oc-uc-skel-dot"></i>';
        plot.innerHTML = '<div class="oc-uc-skel-grid" aria-hidden="true">' + dots + "</div>";
      } else {
        var seven0 = range === "7";
        var bw0 = seven0 ? 46 : 0, gap0 = seven0 ? 12 : 5, fit0 = seven0 ? "" : " fit";
        var wd0 = tr("uc.weekdays").split(",");
        var pat = [34, 18, 44, 26, 40, 22, 30, 48, 20, 36];
        var sh = '<div class="oc-uc-barchart"><div class="oc-uc-bars' + fit0 + ' oc-uc-skelbars" style="' + (seven0 ? "--bw:" + bw0 + "px;" : "") + '--bgap:' + gap0 + 'px;height:54px">';
        for (var sj = 0; sj < slice.length; sj++) sh += '<div class="oc-uc-bar oc-uc-skel" style="height:' + pat[sj % pat.length] + 'px"></div>';
        sh += '</div><div class="oc-uc-axis' + fit0 + '" style="' + (seven0 ? "--bw:" + bw0 + "px;" : "") + '--bgap:' + gap0 + 'px">';
        for (var sa = 0; sa < slice.length; sa++) {
          var sd0 = slice[sa], sdn = usageDayNum(sd0.date);
          var slbl = "";
          if (seven0) slbl = wd0[new Date(sdn * 86400000).getUTCDay()];
          else if ((slice.length - 1 - sa) % 5 === 0) slbl = Number(sd0.date.slice(5, 7)) + "/" + Number(sd0.date.slice(8, 10));
          sh += "<span>" + slbl + "</span>";
        }
        sh += "</div></div>";
        plot.innerHTML = sh;
      }
    } else if (range === "all") {
      mr.innerHTML = "";
      var svg = daily.length ? buildUsageYearSvg(daily, usageDateStr(win.start), usageDateStr(win.end)) : "";
      plot.innerHTML = svg || '<div class="oc-uc-empty">' + usageEsc(tr("uc.empty")) + "</div>";
    } else {
      var bars = slice;
      var vmax = 1;
      for (var b = 0; b < bars.length; b++) vmax = Math.max(vmax, bars[b].tokens || 0);
      var seven = range === "7";
      var bw = seven ? 46 : 0, gap = seven ? 12 : 5;
      var fit = seven ? "" : " fit";
      var CHART_H = 54;
      var wd = tr("uc.weekdays").split(",");
      var html = '<div class="oc-uc-barchart">';
      if (!daily.length) {
        html += '<div class="oc-uc-empty">' + usageEsc(tr("uc.empty")) + '</div>';
      } else {
        html += '<div class="oc-uc-bars' + fit + '" style="' + (seven ? "--bw:" + bw + "px;" : "") + '--bgap:' + gap + 'px;height:' + CHART_H + 'px">';
        for (var j = 0; j < bars.length; j++) {
          var bd = bars[j];
          var bh = Math.max(3, Math.round(((bd.tokens || 0) / vmax) * CHART_H));
          html += '<div class="oc-uc-bar' + ((bd.tokens || 0) > 0 ? "" : " zero") + '" style="height:' + bh + 'px" data-tip="' + usageEsc(bd.date + " · " + usageFmt(bd.tokens) + " tokens") + '"></div>';
        }
        html += '</div><div class="oc-uc-axis' + fit + '" style="' + (seven ? "--bw:" + bw + "px;" : "") + '--bgap:' + gap + 'px">';
        for (var a = 0; a < bars.length; a++) {
          var ad = bars[a], adn = usageDayNum(ad.date);
          var albl = "";
          if (seven) albl = wd[new Date(adn * 86400000).getUTCDay()];
          else if ((bars.length - 1 - a) % 5 === 0) albl = Number(ad.date.slice(5, 7)) + "/" + Number(ad.date.slice(8, 10));
          html += "<span>" + albl + "</span>";
        }
        html += "</div>";
      }
      html += "</div>";
      plot.innerHTML = html;
      mr.innerHTML = "";
    }

    if (tail) {
      if (loadingData) {
        tail.innerHTML = "";
      } else {
      var active = 0, peak = 0, peakDate = "";
      for (var t = 0; t < slice.length; t++) {
        if ((slice[t].tokens || 0) > 0) active++;
        if ((slice[t].tokens || 0) > peak) { peak = slice[t].tokens; peakDate = slice[t].date; }
      }
      var peakTxt = peakDate ? usageFmt(peak) + " (" + peakDate.slice(5) + ")" : "—";
      tail.innerHTML = "<span>" + tr("uc.tail.active", { n: active }) + "</span><span>" + tr("uc.tail.peak", { p: peakTxt }) + "</span>" + (usageState.error && !daily.length ? '<span class="oc-uc-warn">' + usageEsc(usageState.error) + "</span>" : "");
      }
    }

    if (loadingData) { if (litEl) litEl.innerHTML = ""; usageState.literature = null; }
    else renderLiterature(host, sum, range);

    // 右栏：订阅账号（OpenClaw 内置登录）+ OpenCode Go + 官方提供商额度 + 导入条目
    if (rowsEl) {
      var rows = [];
      var accounts = usageState.accounts || [];
      var acctProviders = {};
      for (var ai = 0; ai < accounts.length; ai++) {
        acctProviders[accounts[ai].provider] = true;
        rows.push(accounts[ai]);
      }
      if (usageState.opencode) {
        rows.push({ id: "opencode-go", name: "OpenCode Go", percent: usageState.opencode.percent, win: usageState.opencode.win, detail: usageState.opencode.detail, tip: usageState.opencode.tip, imported: false });
      }
      var provs = usageState.providers || [];
      for (var pi = 0; pi < provs.length; pi++) {
        if (provs[pi] && acctProviders[provs[pi].id]) continue;
        rows.push(provs[pi]);
      }
      rows = rows.concat(usageState.imported || []);
      if (!rows.length) {
        var quotaPending = usageState.loading || (!usageState.loadedAt && !usageState.error);
        rowsEl.innerHTML = '<div class="oc-uc-empty oc-uc-empty--side">' + usageEsc(quotaPending ? tr("uc.quota.loading") : tr("uc.quota.empty")) + "</div>";
      } else {
        var rh = "";
        for (var r = 0; r < Math.min(rows.length, 4); r++) {
          var row = rows[r];
          var pct = row.percent;
          var fill = pct == null ? 0 : pct;
          var tip = row.tip || (row.name + (row.detail ? " · " + row.detail : ""));
          var lvl = pct == null ? "" : (pct <= 15 ? " danger" : pct <= 30 ? " warn" : "");
          var right = pct != null
            ? (row.win ? '<span class="oc-uc-qwin">' + usageEsc(row.win) + "</span>" : "") +
              '<span class="oc-uc-qpct' + lvl + '">' + pct + '<span class="oc-uc-pctsign">%</span></span>'
            : '<span class="oc-uc-qval">' + usageEsc(row.detail || "") + "</span>";
          rh += '<div class="oc-uc-row" data-tip="' + usageEsc(tip) + '">' +
            '<div class="oc-uc-qtop"><span class="oc-uc-qname">' + usageEsc(row.name) + "</span>" + right + "</div>" +
            (pct != null ? '<div class="oc-uc-qbar"><div class="oc-uc-qfill' + lvl + '" style="width:' + fill + '%"></div></div>' : "") +
            "</div>";
        }
        if (rows.length > 4) rh += '<div class="oc-uc-more">' + usageEsc(tr("uc.more", { n: rows.length - 4 })) + "</div>";
        rowsEl.innerHTML = rh;
        try {
          var rr = rowsEl.getBoundingClientRect();
          var lastEl = rowsEl.lastElementChild;
          var lr = lastEl ? lastEl.getBoundingClientRect() : null;
          var trunc = 0;
          var texts = rowsEl.querySelectorAll(".oc-uc-qname,.oc-uc-qval,.oc-uc-qwin");
          for (var ti = 0; ti < texts.length; ti++) if (texts[ti].scrollWidth > texts[ti].clientWidth + 1) trunc++;
          usageState.rowsFit = {
            count: rowsEl.children.length,
            clientH: Math.round(rr.height),
            scrollH: rowsEl.scrollHeight,
            overflow: rowsEl.scrollHeight > rowsEl.clientHeight + 1,
            lastBottom: lr ? Math.round(lr.bottom - rr.top) : 0,
            truncated: trunc
          };
        } catch (e) {}
      }
    }
  }

  function usageMonths() { return tr("uc.months").split(","); }

  function buildUsageYearSvg(daily, startDate, endDate) {
    if (!daily || !daily.length) return "";
    var by = {};
    for (var i = 0; i < daily.length; i++) by[daily[i].date] = daily[i].tokens || 0;
    var start = usageDayNum(startDate) || usageDayNum(daily[0].date);
    var end = usageDayNum(endDate) || usageDayNum(daily[daily.length - 1].date);
    if (!isFinite(start) || !isFinite(end) || end < start) { start = usageDayNum(daily[0].date); end = usageDayNum(daily[daily.length - 1].date); }
    var gridStart = usageMonday(start);
    var days = end - gridStart + 1;
    var cols = Math.ceil(days / 7);
    var CELL = 8, PITCH = 11, GUT_L = 30, GUT_T = 19, H = 96;
    // Right gutter: the last month label starts at its month's column and can
    // reach past the final grid column (e.g. "1月"/"12月" at the far right);
    // without padding the viewBox clips that label.
    var PAD_R = 20;
    var vbW = GUT_L + cols * PITCH + PAD_R;
    var max = 1;
    for (var k in by) if (by[k] > max) max = by[k];
    function level(v) { if (!v) return 0; var r = v / max; return r < 0.2 ? 1 : r < 0.42 ? 2 : r < 0.66 ? 3 : 4; }
    var out = '<svg class="oc-uc-svg" viewBox="0 0 ' + vbW + " " + H + '" preserveAspectRatio="xMinYMin meet" role="img" aria-label="Trace">';
    // 月份标签：该月 1 号所在列
    var cur = new Date(start * 86400000);
    cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), 1));
    for (var m = 0; m < 13; m++) {
      var mn = Math.floor(cur.getTime() / 86400000);
      if (mn > end) break;
      if (mn >= start) {
        var col = Math.floor((mn - gridStart) / 7);
        out += '<text class="oc-uc-mo" x="' + (GUT_L + col * PITCH) + '" y="14">' + usageMonths()[cur.getUTCMonth()] + "</text>";
      }
      cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
    }
    // 周一 / 周三 / 周五
    var wd = [[1, 0], [3, 1], [5, 2]];
    var wdl = tr("uc.svgweeks").split(",");
    for (var w = 0; w < wd.length; w++) {
      out += '<text class="oc-uc-wk" x="24" y="' + (GUT_T + wd[w][0] * PITCH + CELL - 2) + '">' + usageEsc(wdl[wd[w][1]] || "") + "</text>";
    }
    for (var c = 0; c < cols * 7; c++) {
      var dn = gridStart + c;
      var date = usageDateStr(dn);
      var inRange = dn >= start && dn <= end;
      var v = inRange ? (by[date] || 0) : 0;
      var lv = inRange ? level(v) : 0;
      var x = GUT_L + Math.floor(c / 7) * PITCH, y = GUT_T + (c % 7) * PITCH;
      out += '<rect class="oc-uc-cell c' + lv + '" x="' + x + '" y="' + y + '" width="' + CELL + '" height="' + CELL + '" rx="2.5"' +
        (inRange ? ' data-tip="' + usageEsc(date.slice(5) + " · " + usageFmt(v) + " tokens") + '"' : "") + "></rect>";
    }
    out += "</svg>";
    return out;
  }

  var usageMountObserver = null;
  var usageMountTimer = null;

  var USAGE_CSS = [
    ".oc-uc{--uc-line:var(--border,rgba(130,130,130,.25));--uc-bg:var(--card,#fff);--uc-fg:var(--text,#1c1b19);--uc-dim:var(--muted,#6e6a62);--uc-acc:var(--accent,#b85c38);--uc-h0:color-mix(in srgb,var(--uc-fg) 8%,var(--uc-bg));display:flex;width:100%;max-width:100%;height:208px;margin:14px auto 2px;border:1px solid var(--uc-line);border-radius:16px;background:var(--uc-bg);box-shadow:0 1px 2px color-mix(in srgb,var(--uc-fg) 5%,transparent),0 18px 44px -26px color-mix(in srgb,var(--uc-fg) 30%,transparent);overflow:hidden;color:var(--uc-fg);text-align:left;box-sizing:border-box;font-family:inherit}",
    ".oc-uc *{box-sizing:border-box}",
    ".oc-uc-main{flex:1;min-width:0;padding:14px 18px 11px 20px;display:flex;flex-direction:column}",
    ".oc-uc-head{display:flex;align-items:center;gap:6px;min-height:22px;flex:none}",
    ".oc-uc-title{font-size:11.5px;font-weight:700;letter-spacing:.08em;color:var(--uc-dim)}",
    ".oc-uc-sub{font-size:12px;color:var(--uc-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.01em}",
    ".oc-uc-ranges{position:relative;margin-left:auto;display:inline-flex;align-items:center;flex:none;padding:2px;border-radius:8px;background:color-mix(in srgb,var(--uc-fg) 7%,var(--uc-bg));box-shadow:inset 0 1px 2px color-mix(in srgb,var(--uc-fg) 13%,transparent),inset 0 0 0 1px color-mix(in srgb,var(--uc-fg) 5%,transparent)}",
    ".oc-uc-rgthumb{position:absolute;top:2px;left:0;height:calc(100% - 4px);width:0;border-radius:6px;background:var(--uc-bg);box-shadow:0 1px 2px rgba(0,0,0,.16),0 0 0 1px color-mix(in srgb,var(--uc-fg) 7%,transparent);pointer-events:none;z-index:0;opacity:0}",
    ".oc-uc-ranges.ready .oc-uc-rgthumb{opacity:1;transition:transform .2s cubic-bezier(.3,.7,.3,1),width .2s cubic-bezier(.3,.7,.3,1)}",
    ".oc-uc-rg{position:relative;z-index:1;font-size:12px;line-height:17px;padding:1px 10px;border-radius:6px;color:var(--uc-dim);border:0;background:transparent;cursor:pointer;font-family:inherit;transition:color .15s}",
    ".oc-uc-rg:hover{color:var(--uc-fg)}",
    ".oc-uc-rg.on{color:var(--uc-fg);font-weight:600}",
    ".oc-uc-hero{display:flex;align-items:baseline;gap:6px;flex:none;margin-top:4px;height:36px}",
    ".oc-uc-hero-num{font-size:34px;font-weight:700;letter-spacing:-.025em;line-height:36px;font-variant-numeric:tabular-nums;color:var(--uc-fg)}",
    ".oc-uc-hero-unit{font-size:11.5px;font-weight:500;letter-spacing:.04em;color:var(--uc-dim)}",
    ".oc-uc-mrow{display:none}",
    ".oc-uc-plot{flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;width:100%}",
    ".oc-uc-svg{display:block;width:100%;height:auto;max-height:100%}",
    ".oc-uc-mo,.oc-uc-wk{fill:var(--uc-dim);font-size:13px}",
    ".oc-uc-wk{text-anchor:end}",
    ".oc-uc-cell{fill:var(--uc-h0)}",
    ".oc-uc-cell.c1{fill:color-mix(in srgb,var(--uc-acc) 22%,var(--uc-h0))}",
    ".oc-uc-cell.c2{fill:color-mix(in srgb,var(--uc-acc) 42%,var(--uc-h0))}",
    ".oc-uc-cell.c3{fill:color-mix(in srgb,var(--uc-acc) 64%,var(--uc-h0))}",
    ".oc-uc-cell.c4{fill:color-mix(in srgb,var(--uc-acc) 86%,var(--uc-h0))}",
    ".oc-uc-barchart{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;width:100%;height:100%}",
    ".oc-uc-bars{display:flex;align-items:flex-end;justify-content:center;gap:var(--bgap,12px);width:100%}",
    ".oc-uc-bar{width:var(--bw,12px);flex:none;border-radius:2px 2px 0 0;background:var(--uc-acc);opacity:.9;flex:none}",
    ".oc-uc-bar.zero{opacity:.2}",
    ".oc-uc-skel{background:color-mix(in srgb,var(--uc-fg) 13%,var(--uc-bg));animation:oc-uc-pulse 1.1s ease-in-out infinite}",
    ".oc-uc-skelbars .oc-uc-bar.oc-uc-skel{border-radius:3px 3px 0 0}",
    "@keyframes oc-uc-pulse{0%,100%{opacity:.35}50%{opacity:.8}}",
    ".oc-uc-skel-grid{display:grid;grid-template-columns:repeat(14,1fr);gap:5px;width:100%;height:70px;align-content:center;padding:6px 0}",
    ".oc-uc-skel-dot{display:block;height:8px;border-radius:2.5px;background:color-mix(in srgb,var(--uc-fg) 13%,var(--uc-bg));animation:oc-uc-pulse 1.1s ease-in-out infinite}",
    ".oc-uc-bars.fit .oc-uc-bar{flex:1 1 0;width:auto;min-width:0}",
    ".oc-uc-axis{display:flex;gap:var(--bgap,12px);margin-top:5px;font-size:11px;line-height:13px;color:var(--uc-dim);justify-content:center;flex:none}",
    ".oc-uc-axis span{width:var(--bw,12px);text-align:center;flex:none}",
    ".oc-uc-axis.fit span{flex:1 1 0;width:auto;min-width:0;font-size:10.5px;overflow:visible;white-space:nowrap}",
    ".oc-uc-tail{height:15px;margin-top:auto;flex:none;display:flex;gap:12px;align-items:center;font-size:11px;color:var(--uc-dim);white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums}",
    ".oc-uc-tail b{color:var(--uc-fg);font-weight:600}",
    ".oc-uc-lit{display:none;height:30px;margin-top:1px;flex:none;font-size:11.5px;line-height:30px;color:var(--uc-dim);white-space:nowrap;overflow:hidden}",
    ".oc-uc-lit.on{display:flex;align-items:baseline;gap:5px}",
    ".oc-uc-lit-lead{flex:none;letter-spacing:.02em}",
    ".oc-uc-lit-num{font-size:24px;font-weight:700;letter-spacing:-.02em;line-height:28px;color:var(--uc-fg);font-variant-numeric:tabular-nums;flex:none}",
    ".oc-uc-lit-title{font-family:inherit;font-size:14px;font-weight:600;color:var(--uc-fg);letter-spacing:.01em;overflow:hidden;text-overflow:ellipsis;min-width:0}",
    ".oc-uc-warn{color:var(--uc-dim);opacity:.8}",
    ".oc-uc-empty{font-size:12.5px;color:var(--uc-dim)}",
    ".oc-uc-empty--side{padding:8px 0;line-height:1.6}",
    ".oc-uc-side{width:264px;flex:none;border-left:1px solid var(--uc-line);padding:14px 14px 11px 16px;display:flex;flex-direction:column;overflow:hidden}",
    ".oc-uc-shead{display:flex;align-items:center;gap:6px;margin-bottom:9px;flex:none}",
    ".oc-uc-stitle{font-size:11.5px;font-weight:700;letter-spacing:.08em;color:var(--uc-dim)}",
    ".oc-uc-rows{display:flex;flex-direction:column;gap:8px;overflow:hidden}",
    ".oc-uc-row{display:flex;flex-direction:column;gap:3px;min-width:0}",
    ".oc-uc-qtop{display:flex;align-items:baseline;gap:6px;min-width:0;line-height:23px}",
    ".oc-uc-qname{font-size:12.5px;font-weight:500;letter-spacing:.005em;color:var(--uc-fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0}",
    ".oc-uc-qwin{font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--uc-dim);flex:none;margin-left:auto}",
    ".oc-uc-qpct{font-size:21px;font-weight:700;letter-spacing:-.02em;line-height:22px;color:var(--uc-fg);flex:none;font-variant-numeric:tabular-nums}",
    ".oc-uc-qpct.warn{color:#c98a1f}",
    ".oc-uc-qpct.danger{color:#d0453a}",
    ".oc-uc-pctsign{font-size:11px;font-weight:600;margin-left:1px;opacity:.65}",
    ".oc-uc-qval{font-size:13px;font-weight:500;color:var(--uc-fg);flex:none;margin-left:auto;font-variant-numeric:tabular-nums}",
    ".oc-uc-qbar{height:3px;border-radius:99px;background:var(--uc-h0);overflow:hidden;flex:none}",
    ".oc-uc-qfill{height:100%;border-radius:99px;background:var(--uc-acc)}",
    ".oc-uc-qfill.warn{background:#c98a1f}",
    ".oc-uc-qfill.danger{background:#d0453a}",
    ".oc-uc-more{font-size:11px;color:var(--uc-dim)}",
    ".oc-uc-tip{position:fixed;z-index:2147483000;padding:5px 10px;border-radius:8px;background:var(--card,#fff);border:1px solid var(--border,#ddd);color:var(--text,#111);font-size:11.5px;pointer-events:none;opacity:0;transition:opacity .1s;box-shadow:0 6px 18px rgba(0,0,0,.16);white-space:nowrap;font-family:inherit}",
    ".oc-uc-tip.on{opacity:1}",
    '.oc-greeting{flex:none;width:100%;max-width:100%;margin:-32px auto 0;margin-bottom:-.24em;padding:0 0 .24em;box-sizing:border-box;text-align:left;font-family:"Noto Sans SC","Instrument Sans","Segoe UI",sans-serif;font-size:52px;font-weight:600;line-height:1.15;letter-spacing:0;color:var(--text,#e8e6e3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;user-select:none}',
    '.oc-greeting .oc-greet-name{color:var(--accent,#d97757)}',
    '.oc-greeting.oc-greeting--solo{width:auto!important;max-width:100%;margin:10px auto -.24em!important;text-align:center}',
    '#oc-greeting + #oc-usage-card{margin-top:10px!important}',
    'html[data-oc-usage-page="1"] .new-session-page{position:relative}',
    'html[data-oc-usage-page="1"] .new-session-page__scroll{display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:flex-start!important;padding:0 0 210px!important;margin-top:0!important;box-sizing:border-box!important;overflow-y:auto!important}',
    'html[data-oc-usage-page="1"] .agent-chat__welcome{width:100%!important;display:flex!important;flex-direction:column!important;align-items:center!important;flex:none!important;margin:0!important}',
    'html[data-oc-usage-page="1"] .agent-chat__welcome-identity{margin-block:0!important;padding-top:8px!important}',
    'html[data-oc-usage-page="1"] .agent-chat__welcome-secondary{display:none!important}',
    'html[data-oc-usage-page="1"] .new-session-page__draft{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);width:min(760px,calc(100% - 64px));z-index:60}',
    '@media (max-width: 900px){.oc-uc{flex-direction:column;height:auto;min-height:0}.oc-uc-main{padding:12px 14px 10px}.oc-uc-side{width:auto;border-left:0;border-top:1px solid var(--uc-line);padding:12px 14px 10px}.oc-uc-plot{min-height:120px}.oc-uc-hero{height:32px;margin-top:2px}}',
    '@media (max-width: 760px){.oc-greeting{margin-top:0!important}.oc-greeting.oc-greeting--solo{margin-top:6px!important}.oc-uc-main{padding:10px 12px 8px}.oc-uc-side{padding:10px 12px 8px}.oc-uc-rows{gap:6px}.oc-uc-plot{min-height:96px}.oc-uc-hero{height:30px}.oc-uc-hero-num{font-size:28px;line-height:30px}.oc-uc-lit{display:none}.oc-uc-tail{white-space:normal;height:auto;line-height:15px}}'
  ].join("\n");

  function ensureUsageStyle() {
    if (document.getElementById("oc-usage-style")) return;
    var st = document.createElement("style");
    st.id = "oc-usage-style";
    st.textContent = USAGE_CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function syncUsageCardWidth() {
    try {
      var card = document.getElementById("oc-usage-card");
      var shell = anchorEl("newComposer");
      if (!card || !shell) return;
      var w = Math.round(shell.getBoundingClientRect().width);
      if (w > 200) card.style.width = w + "px";
      var g = document.getElementById("oc-greeting");
      if (g) {
        if (w > 200) g.style.width = w + "px";
        fitGreeting(g);
      }
      positionUsageRangeThumb(card);
    } catch (e) {}
  }

  function ensureUsageCard() {
    if (!usagePrefsEnabled()) {
      var old = document.getElementById("oc-usage-card");
      if (old) old.remove();
      document.documentElement.removeAttribute("data-oc-usage-page");
      usageState.mounted = false;
      return;
    }
    var scroll = anchorEl("newScroll");
    if (!scroll) {
      document.documentElement.removeAttribute("data-oc-usage-page");
      return;
    }
    ensureUsageStyle();
    document.documentElement.setAttribute("data-oc-usage-page", "1");
    var card = document.getElementById("oc-usage-card");
    if (!card) {
      var welcome = anchorEl("welcome", scroll);
      card = document.createElement("div");
      card.id = "oc-usage-card";
      card.className = "oc-uc";
      card.innerHTML = '<div class="oc-uc-main">' +
        '<div class="oc-uc-head"><span class="oc-uc-title">Trace</span><span class="oc-uc-sub" data-uc-sub>' + usageEsc(tr("uc.loading")) + '</span>' +
        '<span class="oc-uc-ranges"><span class="oc-uc-rgthumb" aria-hidden="true"></span><button type="button" class="oc-uc-rg" data-uc-range="7">' + usageEsc(tr("uc.range.7")) + '</button><button type="button" class="oc-uc-rg" data-uc-range="30">' + usageEsc(tr("uc.range.30")) + '</button><button type="button" class="oc-uc-rg on" data-uc-range="all">' + usageEsc(tr("uc.range.all")) + '</button></span></div>' +
        '<div class="oc-uc-hero"><span class="oc-uc-hero-num" data-uc-hero>—</span><span class="oc-uc-hero-unit">tokens</span></div>' +
        '<div class="oc-uc-mrow" data-uc-mrow></div>' +
        '<div class="oc-uc-plot" data-uc-plot></div>' +
        '<div class="oc-uc-tail" data-uc-tail></div>' +
        '<div class="oc-uc-lit" data-uc-lit></div>' +
        '</div><div class="oc-uc-side">' +
        '<div class="oc-uc-shead"><span class="oc-uc-stitle">Balance</span></div>' +
        '<div class="oc-uc-rows" data-uc-rows></div></div>';
      if (welcome && welcome.parentNode === scroll) scroll.insertBefore(card, welcome.nextSibling);
      else scroll.appendChild(card);
      var tip = document.createElement("div");
      tip.className = "oc-uc-tip";
      tip.id = "oc-uc-tip";
      document.body.appendChild(tip);
    }
    if (!card.__ocBound) {
      card.__ocBound = true;
      card.addEventListener("click", function (ev) {
        var t = ev.target;
        if (!t || !t.closest) return;
        var rg = t.closest("[data-uc-range]");
        if (rg) {
          usageState.range = rg.getAttribute("data-uc-range") || "all";
          renderUsageCard();
          return;
        }
      });
      card.addEventListener("mouseover", function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest("[data-tip]") : null;
        if (!t) return;
        showUsageTip(t.getAttribute("data-tip"), ev.clientX, ev.clientY);
      });
      card.addEventListener("mouseout", function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest("[data-tip]") : null;
        if (t) hideUsageTip();
      });
    }
    usageState.mounted = true;
    if (usageState.cachedAt && !usageState.loadedAt && usageState.daily.length) usageState.cacheUsedAtMount = true;
    syncUsageCardWidth();
    renderUsageCard();
    if (!window.__ocUsageRectTimer) {
      window.__ocUsageRectTimer = true;
      setTimeout(function () { positionUsageRangeThumb(); }, 350);
      setTimeout(function () {
        try {
          var c = document.getElementById("oc-usage-card"), d = anchorEl("newDraft");
          if (c && d) {
            var a = c.getBoundingClientRect(), b = d.getBoundingClientRect();
            usageState.rects = { cardW: Math.round(a.width), cardTop: Math.round(a.top), draftW: Math.round(b.width), draftTop: Math.round(b.top) };
          }
        } catch (e) {}
      }, 400);
    }
    if (!usageState.loadedAt && !usageState.loading) loadUsageData();
  }

  function showUsageTip(text, x, y) {
    var tip = document.getElementById("oc-uc-tip");
    if (!tip) return;
    tip.textContent = text || "";
    tip.style.left = Math.max(8, Math.min(window.innerWidth - 220, x + 12)) + "px";
    var below = y + 22;
    tip.style.top = (below + 30 < window.innerHeight ? below : Math.max(8, y - 34)) + "px";
    tip.classList.add("on");
  }
  function hideUsageTip() {
    var tip = document.getElementById("oc-uc-tip");
    if (tip) tip.classList.remove("on");
  }

  function pickQuotaImportFile() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    input.addEventListener("change", function () {
      var f = input.files && input.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var parsed = JSON.parse(String(rd.result || ""));
          var before = readImportedQuota().length;
          localStorage.setItem("oc.quotaImport", JSON.stringify(parsed));
          usageState.imported = readImportedQuota();
          if (!usageState.imported.length && !before) quotaImportNotice = tr("set.quota.import.fail.fields");
          else quotaImportNotice = "";
          renderUsageCard();
          syncQuotaSection();
        } catch (e) {
          quotaImportNotice = tr("set.quota.import.fail.json");
          syncQuotaSection();
        }
        try { input.remove(); } catch (e2) {}
      };
      rd.readAsText(f);
    });
    document.body.appendChild(input);
    input.click();
  }

  function usageHandshakeRetry(e) {
    var m = e && e.message ? String(e.message) : String(e || "");
    if (!/invalid handshake|first request must be connect/i.test(m)) return false;
    if ((usageState.handshakeRetries || 0) >= 10) return false;
    usageState.handshakeRetries = (usageState.handshakeRetries || 0) + 1;
    if (!usageState.retryTimer) {
      usageState.loading = false;
      usageState.retryTimer = setTimeout(function () {
        usageState.retryTimer = null;
        loadUsageData();
      }, 800);
    }
    return true;
  }

  function usageRenderSoon() {
    if (usageState.renderQueued) return;
    usageState.renderQueued = true;
    var run = function () {
      usageState.renderQueued = false;
      renderUsageCard();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  // Gateway `usage.status` is stale-while-revalidate: the first call after the
  // 60s cache TTL returns the old summary immediately and refreshes in the
  // background. Re-poll once the refresh should have landed, otherwise the
  // Balance column stays one change behind (wrong balance + slow to show it).
  function fetchStatusUsage(recheck) {
    return ocRpc("usage.status", {}, 25000).then(function (res) {
      var tm = usageState.timing = usageState.timing || {};
      tm.statusAt = Math.round(performance.now());
      usageState.handshakeRetries = 0;
      usageState.providers = parseUsageProviders(res);
      usageState.statusAt = Date.now();
      usageState.balanceAt = usageState.statusAt;
      usageState.statusUpdatedAt = Number(res && res.updatedAt) || 0;
      writeUsageCache();
      usageRenderSoon();
      var tries = Number(recheck) || 0;
      if (usageState.statusUpdatedAt && Date.now() - usageState.statusUpdatedAt > 15000 && tries < 2) {
        setTimeout(function () {
          fetchStatusUsage(tries + 1).catch(function () {});
        }, 1400);
      }
    }).catch(function (e) {
      if (usageHandshakeRetry(e)) return;
      if (!usageState.error) usageState.error = tr("uc.err.quota") + (e && e.message ? e.message : String(e));
      usageRenderSoon();
    });
  }

  // Balance-only refresh: quota rows refresh on their own cadence and never
  // wait for the heavy 1y Trace scan.
  function loadBalanceData() {
    usageState.balanceAt = Date.now();
    loadOpencodeUsage();
    var p2 = fetchStatusUsage(0);
    var p3 = ocRpc("models.authStatus", {}, 20000).then(function (res) {
      var tm = usageState.timing = usageState.timing || {};
      tm.accountsAt = Math.round(performance.now());
      usageState.accounts = parseAuthAccounts(res);
      if (usageState.mockAccounts) usageState.accounts = parseAuthAccounts(mockAuthStatus());
      usageState.authAt = Date.now();
      writeUsageCache();
      usageRenderSoon();
    }).catch(function () {
      usageState.accounts = usageState.mockAccounts ? parseAuthAccounts(mockAuthStatus()) : [];
    });
    return Promise.all([p2, p3]);
  }

  function loadUsageData() {
    if (usageState.loading) return;
    if (!ocActiveSocket()) {
      // The Control UI opens its gateway socket a moment after mount.
      usageState.retries = (usageState.retries || 0) + 1;
      if (usageState.retries <= 40) setTimeout(loadUsageData, 700);
      return;
    }
    usageState.loading = true;
    usageState.error = null;
    usageState.fetchedAt = Date.now();
    var tm = usageState.timing = usageState.timing || {};
    if (!tm.boot) tm.boot = Math.round(performance.now());
    tm.socketAt = Math.round(performance.now());
    renderUsageCard();
    // Kick the Balance probes before the Trace scan so the cheap quota rows
    // land first.
    var pb = loadBalanceData();
    // Each source renders + persists on its own: the Balance rows must never
    // wait for the slower 1y usage scan, and a usage refresh must not wait for
    // the Balance probe either.
    var rpc1 = ocRpc("sessions.usage", { range: "1y", projection: "overview" }, 30000);
    // Offscreen/self-test only: ?ocUsageSlow=<ms> delays the usage result so the
    // loading skeleton can be captured (default 0 = no delay).
    try {
      var slowMs = Number(new URLSearchParams(location.search).get("ocUsageSlow") || 0);
      if (slowMs > 0) rpc1 = rpc1.then(function (res) { return new Promise(function (r) { setTimeout(function () { r(res); }, slowMs); }); });
    } catch (e) {}
    var p1 = rpc1.then(function (res) {
      tm.usageAt = Math.round(performance.now());
      usageState.handshakeRetries = 0;
      var d = parseUsageDaily(res);
      if (!d.length && res && res.aggregates) d = parseUsageDaily(res.aggregates);
      if (!d.length) return;
      usageState.daily = d;
      usageState.startDate = (res && (res.startDate || res.rangeStartDate)) || (d[0] && d[0].date) || "";
      usageState.endDate = (res && (res.endDate || res.rangeEndDate)) || (d.length && d[d.length - 1].date) || "";
      var t = 0;
      for (var i = 0; i < d.length; i++) t += d[i].tokens || 0;
      usageState.total = t;
      usageState.usageAt = Date.now();
      writeUsageCache();
      usageRenderSoon();
    }).catch(function (e) {
      if (usageHandshakeRetry(e)) return;
      if (!usageState.error) usageState.error = tr("uc.err.usage") + (e && e.message ? e.message : String(e));
      usageRenderSoon();
    });
    Promise.all([p1, pb]).then(function () {
      tm.doneAt = Math.round(performance.now());
      usageState.loading = false;
      usageState.loadedAt = Date.now();
      usageState.retries = 0;
      writeUsageCache();
      renderUsageCard();
    });
  }

  function hostForProbe() { return document.getElementById("oc-usage-card") || document.createElement("div"); }

  function usageSnapshot() {
    return {
      enabled: usagePrefsEnabled(),
      mounted: usageState.mounted,
      range: usageState.range,
      loading: usageState.loading,
      error: usageState.error,
      dailyDays: usageState.daily.length,
      totalTokens: usageState.total,
      cachedAt: usageState.cachedAt || 0,
      loadedAt: usageState.loadedAt || 0,
      firstPaintAt: usageState.firstPaintAt || 0,
      cacheUsedAtMount: usageState.cacheUsedAtMount || false,
      timing: usageState.timing || null,
      probe: state.usageProbe || null,
      providers: usageState.providers.length,
      imported: usageState.imported.length,
      accounts: (usageState.accounts || []).length,
      greeting: greetingSnapshot(),
      sampleAccount: (usageState.accounts || [])[0] || null,
      opencode: usageState.opencode || null,
      opencodeError: usageState.opencodeError || "",
      opencodeKeySource: opencodeKeySource(),
      locale: localeState.tag,
      localeSource: localeState.source,
      languageSection: !!document.getElementById("settings-evolution-language"),
      localePref: savedLocalePref(),
      langWatch: langWatchRead(),
      rowsFit: usageState.rowsFit || null,
      literature: usageState.literature || null,
      litLayout: (function () {
        try {
          var l = hostForProbe().querySelector("[data-uc-lit]");
          var p = hostForProbe().querySelector("[data-uc-plot]");
          var bc = hostForProbe().querySelector(".oc-uc-barchart");
          return {
            litH: l ? Math.round(l.getBoundingClientRect().height) : 0,
            litTruncated: l ? l.scrollWidth > l.clientWidth + 1 : false,
            plotH: p ? Math.round(p.getBoundingClientRect().height) : 0,
            barH: bc ? Math.round(bc.getBoundingClientRect().height) : 0,
            plotOverflow: p ? p.scrollHeight > p.clientHeight + 1 : false
          };
        } catch (e) { return null; }
      })(),
      monthFit: (function () {
        try {
          var svgEl = hostForProbe().querySelector("svg.oc-uc-svg");
          if (!svgEl) return { count: 0 };
          var vb = svgEl.viewBox.baseVal;
          var texts = svgEl.querySelectorAll("text.oc-uc-mo");
          var maxR = 0, minT = 999;
          for (var i = 0; i < texts.length; i++) {
            var b = texts[i].getBBox();
            if (b.x + b.width > maxR) maxR = b.x + b.width;
            if (b.y < minT) minT = b.y;
          }
          return {
            count: texts.length,
            maxRight: Math.round(maxR * 10) / 10,
            vbW: Math.round(vb.width),
            vbH: Math.round(vb.height),
            minTop: Math.round(minT * 10) / 10,
            clipped: texts.length > 0 && (maxR > vb.width - 0.5 || minT < -0.5)
          };
        } catch (e) { return null; }
      })(),
      sampleProvider: usageState.providers[0] || null,
      hasImportButton: !!document.querySelector("#oc-usage-card [data-uc-import]"),
      quotaSection: !!document.getElementById("settings-evolution-quota")
    };
  }

  // Offscreen/self-test preview: ?ocMockAccounts=1 fills fake OpenAI/Gemini
  // subscription usage through the same models.authStatus parser.
  function mockAuthStatus() {
    var now = Date.now();
    return {
      providers: [
        {
          provider: "openai", displayName: "OpenAI",
          profiles: [{
            profileId: "mock-openai", planLabel: "Plus",
            usage: { plan: "plus", windows: [
              { label: "5h", usedPercent: 18, resetAt: now + 2 * 3600 * 1000 },
              { label: "Week", usedPercent: 55, resetAt: now + 3 * 86400 * 1000 }
            ] }
          }]
        },
        {
          provider: "google-gemini-cli", displayName: "Gemini",
          profiles: [{
            profileId: "mock-gemini", planLabel: "Google AI Ultra plan",
            usage: { plan: "google-ai-ultra", windows: [
              { label: "Pro", usedPercent: 30 },
              { label: "Flash", usedPercent: 10 }
            ] }
          }]
        }
      ]
    };
  }

  // Kick the fetch as early as the overlay runs (before the card mounts and
  // before the user sees the welcome page); loadUsageData() itself waits for
  // the Control UI's gateway socket to come up.
  function startUsagePrefetch() {
    if (!USAGE_CARD || usageState.loading) return;
    if (usageState.loadedAt && Date.now() - usageState.loadedAt < 60000) return;
    loadUsageData();
  }
  function runUsageProbe() {
    var out = state.usageProbe = {};
    var cases = [
      ["7d", { range: "7d" }],
      ["30d", { range: "30d" }],
      ["1y", { range: "1y" }],
      ["1y.overview", { range: "1y", projection: "overview" }]
    ];
    var i = 0;
    function next() {
      if (i >= cases.length) return;
      var name = cases[i][0], params = cases[i][1];
      i++;
      var t0 = Math.round(performance.now());
      ocRpc("sessions.usage", params, 30000).then(function (res) {
        var parsed = parseUsageDaily(res);
        out[name] = { ms: Math.round(performance.now()) - t0, ok: true, days: parsed.length, aggDaily: !!(res && res.aggregates && res.aggregates.daily), keys: res && typeof res === "object" ? Object.keys(res).slice(0, 12) : [] };
        next();
      }).catch(function (e) {
        out[name] = { ms: Math.round(performance.now()) - t0, ok: false, err: e && e.message ? e.message : String(e) };
        next();
      });
    }
    next();
  }
  function startUsagePrefetch(force) {
    if (!USAGE_CARD || usageState.loading) return;
    if (!force && usageState.loadedAt && Date.now() - usageState.loadedAt < 60000) return;
    loadUsageData();
  }
  // Midnight rollover: recompute the date-anchored windows every 30s and
  // refetch once the local calendar day changes (also when the window is
  // brought back to the foreground after a long pause).
  function usageDayRollTick() {
    var k = usageDayKeyNow();
    if (!usageState.dayKey) { usageState.dayKey = k; return; }
    if (k === usageState.dayKey) return;
    usageState.dayKey = k;
    usageState.loadedAt = 0;
    if (document.getElementById("oc-usage-card")) renderUsageCard();
    startUsagePrefetch(true);
  }
  function setupUsageDayRoll() {
    if (window.__ocUsageDayWatch) return;
    window.__ocUsageDayWatch = true;
    usageState.dayKey = usageDayKeyNow();
    setInterval(usageDayRollTick, 30000);
    // Balance rows refresh on their own 60s cadence (matching the gateway's
    // provider-usage cache TTL) while the card is on screen; the Trace scan
    // stays on its own schedule.
    setInterval(function () {
      if (document.hidden || !document.getElementById("oc-usage-card")) return;
      if (Date.now() - (usageState.balanceAt || 0) < 50000) return;
      if (!ocActiveSocket()) return;
      loadBalanceData();
    }, 10000);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      usageDayRollTick();
      if (USAGE_CARD && Date.now() - (usageState.loadedAt || 0) > 60000) startUsagePrefetch(true);
      else if (USAGE_CARD && document.getElementById("oc-usage-card") && Date.now() - (usageState.balanceAt || 0) > 15000) loadBalanceData();
    });
  }
  function syncOcAnimationPause() {
    try { document.documentElement.setAttribute("data-oc-anim", document.hidden ? "paused" : "on"); } catch (e) {}
    if (document.hidden) {
      if (tankSwim.raf) { cancelAnimationFrame(tankSwim.raf); tankSwim.raf = null; }
      if (spriteTicker) { clearInterval(spriteTicker); spriteTicker = null; }
    } else {
      if (tankState.mounted) startTankSwim();
      if (document.getElementById("oc-pixel-fisher") || document.getElementById("oc-pixel-cook") || tankState.mounted) startSpriteTicker();
    }
  }
  if (!window.__ocAnimPauseBound) {
    window.__ocAnimPauseBound = true;
    document.addEventListener("visibilitychange", syncOcAnimationPause);
  }

  function setupUsageCard() {
    usageState.imported = readImportedQuota();
    try { post({ type: "usage-cache-get" }); } catch (e) {}
    setupUsageDayRoll();
    startUsagePrefetch();
    try {
      var qp = new URLSearchParams(location.search);
      if (HOST_OFFSCREEN && qp.get("ocUsageProbe") === "1") setTimeout(runUsageProbe, 1500);
    } catch (e) {}
    try {
      var qs = new URLSearchParams(location.search);
      var qr = qs.get("ocUsageRange");
      if (qr === "7" || qr === "30" || qr === "all") usageState.range = qr;
      if (qs.get("ocMockAccounts") === "1") usageState.mockAccounts = true;
    } catch (e) {}
    try {
      if (usageMountObserver) usageMountObserver.disconnect();
      usageMountObserver = new MutationObserver(function () {
        if (usageMountTimer) return;
        usageMountTimer = setTimeout(function () { usageMountTimer = null; ensureUsageCard(); ensureGreeting(); ensureFisher(); ensureTank(); ensureCook(); ensurePalm(); }, 220);
      });
      usageMountObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    ensureUsageCard();
    ensureGreeting();
    ensureFisher();
    ensureTank();
    ensureCook();
    ensurePalm();
    // Start the 120ms anchor tracker at boot (not only after a resize): route
    // transitions animate the composer width, and the one-shot mutation pass
    // can land mid-transition and leave the scene at stale coordinates.
    startPixelTracker();
    window.addEventListener("resize", function () { syncUsageCardWidth(); ensureFisher(); ensureTank(); ensureCook(); ensurePalm(); startPixelTracker(); });
    window.addEventListener("scroll", function () { positionFisher(); positionTank(); positionCook(); positionPalm(); }, true);
  }

  // ===== Crisp overlay edges (W7-050) =====
  // Stock menus/popovers draw their hairline with two 0.5px outer box-shadow
  // rings (--menu-shadow). At Windows 150% scaling they all but vanish on the
  // straight edges and leave heavy arcs only at the corners (outer shadows are
  // clipped by the anchor wrapper). Draw a single subtle INSET 1px ring from
  // the theme's border colour instead: it sits inside the box, stays unclipped
  // and follows the superellipse corner cleanly on every side.
  function ensureCrispOverlayStyle() {
    if (document.getElementById("oc-crisp-overlay-style")) return;
    var st = document.createElement("style");
    st.id = "oc-crisp-overlay-style";
    st.textContent = [
      "html{--menu-shadow:inset 0 0 0 1px color-mix(in srgb,var(--border) 78%,transparent),0 8px 16px -4px #0000001f !important}",
      ".chat-controls__runtime-option--active{box-shadow:0 1px 2px #00000014,inset 0 0 0 1px color-mix(in srgb,var(--border) 78%,transparent) !important}",
      /* W7-054: context-usage popover sits inside .oc-overlay{overflow:auto} which clips its
         bottom shadow into a hard straight edge. Let that overlay paint outside for this popover,
         and make the inner bottom tray follow the popover's own radius so its corners don't poke
         past the rounded edge (matches the model-picker panel look). */
      ".oc-overlay.chat-picker-overlay:has(>.context-usage__popover){overflow:visible !important}",
      ".context-usage__tray{border-radius:0 0 var(--menu-radius) var(--menu-radius) !important;corner-shape:round}",
      ".context-usage__popover{corner-shape:round}",
      /* 去掉 OpenClaw 自带的 claw/lobster 串门小宠（我们自己的蟹虾在缸里） */
      "openclaw-lobster-pet{display:none !important}",
      "#oc-pixel-palm{position:fixed;left:0;top:0;z-index:2147481996;pointer-events:none;background-repeat:no-repeat;background-size:100% 100%;image-rendering:pixelated}"
    ].join("\n");
    (document.head || document.documentElement).appendChild(st);
  }


  // ===== Pixel fisherman on the /new composer (W7-053) =====
  // 15×19 渔夫（+4 节加长竿 → 19×19 画布）坐在 P1 输入框右上圆角；12 帧待机（呼吸+眨眼）
  var FISHER_STRIPS = {
    blue: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAAATCAYAAACuhYC+AAADKElEQVR42u3bT0gUURwH8O97zvq3hIo2CQ+buBGUbZQXvYRWalaeMggqtILSsiCCCAIJPEV4qg4R5kEILYgSoqA2TFOkMvqD+SdFbdUaLbTUzd3ZeR1MyW3dXd3ZRXd+c9lhGD58vzzmvX0ww/D3yCu5IJg8CGZQ4HI6UVt9l2ERHVrn01tfGo/w7CtNnyif2hGhjIDxCTAxuegKa5Ev89AlYa0qY3rpu5TyaT2+eugLADy/+IwAgH65F79s/bBExGFD1PJ5Q+vTDwj3gOq3PqgDn8HkjgV7WuazVpUxPfVdCvm0Hl899QUAPvmhGTkZaUKZUJCakIhlYgyTqjovbFNmgehorGFaBfzX0zqf3vrSeIR3X/6wvpk9ft7EjGuSgLgIjHEntpmS/cZS950WH62VMzNfoAHdPa3z6a2ve76mrnbUdfbSeIRJXz594og1oGd8GCazCfbIaL/3HK9rr83aWwQS0JOndT699XXPl5ZsxKkdGTQeYdJXAoDcwovCZN6IKIOEioZnePngps8Nf0pe0aw9x1wBd1tMsDPfAb15WufTW18ajzDve+v+C1Fp7RbVDb0ifc8R4Quz5BZ7vYc88sgLjcd3HjwrWrsGAeFCJHOg8Nhxr9ja7ELx7tGNOWcM8sgjL3QeHx/9jkmnE4pLYEiWsdqYMCdm3n5UDDy57XW5J4888kLn8RMnixBpkJAQLyFpnQnx8fHYkvX/sr41p0B01lX4/K9OHnnkhc5jAGDJKRGKww4AiIpbgb2OejgMMUhM3gyDpOArB0qvXPf7TRbyyCMvNB5P2VUkhOqC6lLgUhywj8qomTCDORX0tzSh7c0rHM7PRun5c8IfkDzyyAudx3mEBIBBiowG5xKcLhVCCLyNisGdni9ol2IAAJevlvs3I5BHHnkh82ZuSt/v/YlvvFc+r5fBySOPvOB7Hm/KKy4XANDX1gKVT32w9P5p5YK/5iCPPPKC40meLg7LNgBA7Eojfgz0INCDPPLIC47n8SnPSk0WANCtJgEAjL9bp5b1VtuCZhnyyCMvOJ7HFdg29HPqZNXUjzwyEdAMQx555AXH+wNvlKAhosU6OQAAAABJRU5ErkJggg==",
    brown: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAAATCAYAAACuhYC+AAADP0lEQVR42u3bS2xMURzH8e+59860oy2JUCIVJa1IPCoeCxakCEPCQuIRjygL4rmwYCMRiZWIWGCJIPHaSCUejVREqCaCRhNaj9SjpYOimLYz1z0WRZhMZ/q4M2Hu/65uJief+f3yT87MydxR/LwWbd2pVegNymfzPRrl4tnzin/ocjuf1/rKPDKzr/Xrxn5Uh2l/QhlhlO745wq7kW/Wql268tRe5ZW+/1M+t+frhb4AxpJN2zRAY+gFX143UmLmMCYrr8fQ6OlLdWxAp/klTtNTVKi+156b+SpP7VVe6vs/5HN7vl7qC2B0PKwmWDpN22GbKUMLyNVf6XCcHmHjZpXp+tvnlFsB//Tczue1vjKPzO5rlN+sVleuV6n8IaMgx+SrEWVyYVG3sSkLt+jayuO/d76+Boz13M7ntb6x+aqe1XHjyQuZR4b0NX7dRPr5aPj2nsLiQtr82d0+c9y9eOivs0VfAsbz3M7ntb6x+aYV5bN5dqnMI0P6WgDbV8zVY0flYvmmcq26lpOXLiQ98I9ftPGvM0dXAeeXFNKmkgdM5Lmdz2t9ZR6Z29cCCAaDFPRXmP5sLt+qSVq2ZMEmXVN+pMs3rThxQHd6s9l98BhnKhIHTOa5nc9rfWUemdvX2LB4pn7b8JioNmlXAdauXJYQGzZvra651HU48cQTL32e8fFLmGg0gnZsmt+1kD94UJdY8cx1uunqsYS7mXjiiZc+z1hfthrL58fKy2fkiOEM7B9gaWmJjl04KVimn9w4mvS7unjiiZc+TwGsmzNBt0e+AzAgJ4vBjp+IL0BB0QR8ls1bA3bvO9ztJ1nEE0+89HjWmtJx2nE0tuPgOJoPrWHe6W8U5/lovFdFuwlb9+3CcbL0nv0HkqLiiSde+jzDNA1QkO0zsUyFsjvQGu5nBTjd8Io6KwBAdzAA8cQTL33e70VlcyfqRAuPVzzo0cPg4oknXuq9uIt2LJ+hAR48bSLb6nxYq/xOfa//zSGeeOKlxrPivRhqae38DWpgLi+bP9HXSzzxxEuNZ8QFP4cJfQ5T2xCitS2C7WhmjB+hex1QPPHES4kX9xP4eVMLALkBPwCv37f2aYcRTzzxUuP9AEEhmNAyaTBJAAAAAElFTkSuQmCC"
  };
  var fisherTimer = null;
  var fisherState = { mounted: false, color: "", scale: 0, rect: null };
  window.__OC_EVOLUTION_FISHER_STATE__ = fisherState;
  function ensureFisherStyle() {
    if (document.getElementById("oc-fisher-style")) return;
    var st = document.createElement("style");
    st.id = "oc-fisher-style";
    st.textContent = [
      "#oc-pixel-fisher{position:fixed;left:0;top:0;pointer-events:none;z-index:2147482000;background-repeat:no-repeat;image-rendering:pixelated}"
    ].join("\n");
    (document.head || document.documentElement).appendChild(st);
  }

  // ===== Pixel scene host (W7-056 always-on mode) =====
  // /new uses .new-session-page__draft; when pixelOn("always") is on, session pages
  // use the chat composer shell, anchored to its top edge (above goal/queue floaters).
  function pixelVisibleRect(el) {
    if (!el) return null;
    try {
      var r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) return r;
    } catch (e) {}
    return null;
  }
  function decorHost() {
    if (window.innerWidth < FISHER_MIN_W) return null;
    var draft = anchorEl("newDraft");
    if (draft && pixelVisibleRect(draft)) return draft;
    if (!pixelOn("always")) return null;
    var shells = anchorAll("composerShell");
    // Control UI may keep one or more collapsed 64px composer shells ("mobile
    // toolbar" clones) in the footer; DOM order between the real composer and
    // those tiny clones flips across route transitions. Pick the widest visible
    // shell instead of the last one so the scene cannot anchor to a clone
    // (scale would collapse to 1 and pin the sprites to the bottom-left).
    var pick = null;
    var pickW = 0;
    for (var i = 0; i < shells.length; i++) {
      var r = pixelVisibleRect(shells[i]);
      if (r && r.width > pickW) {
        pick = shells[i];
        pickW = r.width;
      }
    }
    return pick;
  }
  function decorHostKind(host) {
    if (!host) return "";
    return host.classList && host.classList.contains("new-session-page__draft") ? "new" : "chat";
  }
  function ensurePixelHostStyle() {
    if (document.getElementById("oc-pixel-host-style")) return;
    var st = document.createElement("style");
    st.id = "oc-pixel-host-style";
    // On chat pages keep the scene below stock floating layers: scroll-to-bottom 10,
    // slash menu 25, topbar 40, menus 120/121, hovercards 1990, popovers 9999/10000.
    st.textContent = 'html[data-oc-pixel-host="chat"] :is(#oc-pixel-palm,#oc-pixel-cook,#oc-pixel-tank,#oc-pixel-fisher,#oc-fish-line,#oc-fish-water,#oc-fish-float,#oc-tank-catch-fish,.oc-fly-fish,.oc-tank-splash,.oc-steam){z-index:8}'
      // 斜杠/提及/技能菜单挂在输入框内部（可能处于更低的祖先堆叠上下文），z-index 抬不动它，
      // 所以菜单打开期间直接隐藏装饰，避免挡住菜单（/new 与会话页同时适用）。
      + 'html:has(.agent-chat__input > :is(.slash-menu,.mention-menu,.skill-menu)) :is(#oc-pixel-palm,#oc-pixel-cook,#oc-pixel-tank,#oc-pixel-fisher,#oc-fish-line,#oc-fish-water,#oc-fish-float,#oc-tank-catch-fish,.oc-fly-fish,.oc-tank-splash,.oc-steam){visibility:hidden !important;pointer-events:none !important}';
    (document.head || document.documentElement).appendChild(st);
  }
  function syncPixelHostAttr() {
    ensurePixelHostStyle();
    var kind = decorHostKind(decorHost());
    try {
      if (kind) document.documentElement.setAttribute("data-oc-pixel-host", kind);
      else document.documentElement.removeAttribute("data-oc-pixel-host");
    } catch (e) {}
  }
  function fisherAnchorEl() {
    return decorHost();
  }

  function positionFisher() {
    var el = document.getElementById("oc-pixel-fisher");
    if (!el) return;
    var a = fisherAnchorEl();
    if (!a) { el.style.display = "none"; fisherState.mounted = false; return; }
    var r = a.getBoundingClientRect();
    if (!r.width || !r.height) { el.style.display = "none"; return; }
    var scale = parseInt(el.getAttribute("data-oc-fisher-scale") || "5", 10) || 5;
    var chatHost = !(a.classList && a.classList.contains("new-session-page__draft"));
    // 会话页：shell 顶沿与输入框顶沿齐平时（没有 /goal 等浮层）正常把腿压进输入框上沿；
    // 有浮层把 shell 顶沿顶高时，改用全高顶距，避免压到 /goal 面板的按钮。
    var tuck = 14;
    if (chatHost) {
      var inpEl = anchorEl("composerInput", a);
      var inpRect = inpEl && pixelVisibleRect(inpEl);
      var aligned = !!(inpRect && Math.abs(inpRect.top - r.top) <= 2);
      tuck = aligned ? 14 : FISHER_H;
    }
    var left = Math.round(r.right - 8 * scale - FISHER_SHIFT);
    var top = Math.round(r.top - tuck * scale);
    left = Math.max(8, Math.min(left, window.innerWidth - FISHER_W * scale - 8));
    top = Math.max(8, top);
    el.style.display = "block";
    el.style.left = left + "px";
    el.style.top = top + "px";
    fisherState.mounted = true;
    fisherState.rect = {
      left: left, top: top, w: FISHER_W * scale, h: FISHER_H * scale,
      boxRight: Math.round(r.right), boxTop: Math.round(r.top),
      boxW: Math.round(r.width), boxH: Math.round(r.height)
    };
  }

  // 像素倍率只跟「输入栏的逻辑宽度」走（760 CSS px → 3×）：Windows 125%/150% 缩放时
  // 逻辑宽度随之变小，桌宠等比例缩小，相对输入栏的占比与 100% 时一致；不再按 DPR 跳档。
  var DECOR_REF_HOST_W = 760;
  function pickFisherScale() {
    if (FISHER_SCALE > 0) return Math.max(2, Math.min(8, Math.round(FISHER_SCALE)));
    var a = fisherAnchorEl();
    var r = a && pixelVisibleRect(a);
    if (!r) return 3;
    return Math.max(1, Math.min(8, Math.round(r.width / DECOR_REF_HOST_W * 3)));
  }

  function decorScale() {
    var base = pickFisherScale();
    var a = fisherAnchorEl();
    if (!a) return base;
    var r = a.getBoundingClientRect();
    if (!r.width) return base;
    for (var s = base; s >= 1; s--) {
      var cs = decorCookScale(s);
      var total = 20 * s + 8 + 64 * s + 8 + 22 * cs;
      var avail = r.width / 2 + 12 * s - FISHER_SHIFT;
      if (total <= avail) return s;
    }
    return 1;
  }
  function decorCookScale(s) { return Math.max(1, s); } // 统一像素倍率：烹饪桌与其他组件同倍率

  function fisherSnapshot() {
    var el = document.getElementById("oc-pixel-fisher");
    if (!el) return { mounted: false };
    var cs = getComputedStyle(el);
    return {
      mounted: true, color: fisherState.color, scale: fisherState.scale, dpr: fisherState.dpr || (window.devicePixelRatio || 1),
      rect: fisherState.rect, bgPos: cs.backgroundPosition,
      bgSize: cs.backgroundSize, animation: cs.animationName
    };
  }

  function ensureFisher() {
    var onPage = !!decorHost();
    syncPixelHostAttr();
    var el = document.getElementById("oc-pixel-fisher");
    if (!pixelOn("fisher") || !onPage) {
      if (el) el.remove();
      fisherState.mounted = false;
      return;
    }
    ensureFisherStyle();
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-pixel-fisher";
      el.setAttribute("aria-hidden", "true");
      el.style.pointerEvents = "auto";
      el.style.cursor = "pointer";
      el.title = "Fisher — click to cast / reel";
      el.addEventListener("click", function () { onFisherClick(); });
      document.body.appendChild(el);
    }
    var color = FISHER_COLOR === "brown" ? "brown" : "blue";
    var scale = decorScale();
    fisherState.dpr = window.devicePixelRatio || 1;
    var w = FISHER_W * scale, h = FISHER_H * scale;
    el.style.width = w + "px";
    el.style.height = h + "px";
    el.style.backgroundImage = 'url("' + FISHER_STRIPS[color] + '")';
    el.style.backgroundSize = (w * 12) + "px " + h + "px";
    el.style.setProperty("--oc-fisher-shift", (-w * 12) + "px");
    fisherState.frameW = w;
    fisherState.frame = -1;
    el.setAttribute("data-oc-fisher-scale", String(scale));
    el.setAttribute("data-oc-fisher-color", color);
    fisherState.color = color;
    fisherState.scale = scale;
    positionFisher();
    startSpriteTicker();
    if (!fisherState.animCheck) {
      try {
        var el2 = el;
        fisherState.animCheck = { a: getComputedStyle(el2).backgroundPosition, b: null, changed: false };
        setTimeout(function () {
          try {
            fisherState.animCheck.b = getComputedStyle(el2).backgroundPosition;
            fisherState.animCheck.changed = fisherState.animCheck.a !== fisherState.animCheck.b;
          } catch (e) {}
        }, 420);
      } catch (e) {}
    }

  }

  // ===== Pixel fish tank above the composer (W7-056) =====
  var TANK_ON = __OC_EVOLUTION_TANK_ON__;
  var TANK_RIM = "__OC_EVOLUTION_TANK_RIM__";
  var TANK_INTERVAL = Number("__OC_EVOLUTION_TANK_INTERVAL__");
  if (!isFinite(TANK_INTERVAL) || TANK_INTERVAL < 0) TANK_INTERVAL = 0;
  var TANK_CRITTERS = __OC_EVOLUTION_TANK_CRITTERS__;
  var TANK_W = 64, TANK_H = 16;
  var TANK_FISH_SCALE = 0.7; // 鱼/蟹虾相对缸的倍率（3× 缸 → 2×，与抛射鱼一致）
  var TANK_SCALE = Number("__OC_EVOLUTION_TANK_SCALE__");
  if (!isFinite(TANK_SCALE) || TANK_SCALE < 0) TANK_SCALE = 0;
  var TANK_SCALE_RATIO = 1; // 与渔夫同一像素倍率（默认 3×）
  var TANK_ART = {
    tank_cork: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAQCAYAAACm53kpAAABFElEQVR4nOWXIU8DQRCFv21OEQwNtoSQpiGoUyuqMPgKRPUFU4Mgpwi/Aduq1ShShSFBnjhVRQjZEEIRhBBAbM4WsT3o9fwuuf3U5GXEey9jRrCkP0gWBEQ2VQIgKoNfnx/yqu/9unLIKTa36A+SRbL/6duPF9RDmwhg+0T59uKHNKXl24NvgirgaHerpjW6gPXAt89ftZ0IQL8bN44cs5prJDuM83ltp9EXsMo4nzOSHUwxqejBFAC2hHymK1pQBdxlKTLuVrQI4O3j24cf58i4Sz7TyHiCKYbAsoAQ2Ny4whRDDnpgij9dgH2ELpMeO3v2PF6edOPn44sbsqkSLbCf0Zl6/DfmXIX/vYCSUF7iMjzAD32zvkgWYIdpAAAAAElFTkSuQmCC",
    tank_white: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAQCAYAAACm53kpAAABF0lEQVR4nOWXIWvDQBiGnytRYxP9AS1jlIqpqBP1g8mKiqqJqBWmxuSg7A9MFRrT6LlVzRTqFhFVPcIYrRljsEGP2EykWZvG35Xco46XE+/78nHHJ9jQ6XopFhFOAwHg5MFfnyes1z9mXWnk8ooUQHS6XjoaXpv2Y4SbBx8HYHnSMu3FGDXTBkxjVQEXp/WSVukC9gPPPsqPvAMQfyk9jjSzm2sgG4yjVelOpSdgl3G0YiAbqMQv6NYUAFkJ0SIuaFYVMA/vkG7xy3cAPr9/TfjRjnRbRIsY6fqopA9sCrCB46MnVNLnvA0q2eoCskXo0WvTPMvGY/keV/7cu38hnAaiBtlmdBu8HYw5XeH/JyDHlpU4Dw/wB7mwvhsa4OwdAAAAAElFTkSuQmCC",
    fish: {
      blue: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAKCAYAAACE2W/HAAAAyUlEQVR4nIWQqw7CQBBFzzZokE3qcCStqEBvCo7wATgUdf0WVB2oOgSS4HhUI0goCQmaJlh+YFHbbJc2jLuZuWfmjqClvEAqU5dFLkzttBkB4jQjTrPGXucfWQNWyVyZ/U5Z5MILpOoOpJ5Tevh0vFbm1+1Mz+3jBVKVRS4quml2/SHv+wXXHxKNQk7Ha02vknl7xlmyAKi22tqxt30eOQCbdA1ANAobtWh6jhdIZWfUJz+3S2oZ7dLA3WEPwHQ8qcBtnh+AfRXAF/gjWu4rsMfYAAAAAElFTkSuQmCC",
      orange: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAKCAYAAACE2W/HAAAAyElEQVR4nIWQIQ7CQBBF3zY4SErKEUhWVjZVSEg2QWFRFRyBQ3AEBApJFWETkCiCrKMaS0MT/KK2aZc2jPuZ+W/mj6CjlAxMXeu8EHXtdRkB0o0i3ajWXu8f2QIWa23q/Z7OC6FkYFbhwM4ZO1zes8p8erwYj/ooGRidF6Ki182xHHLL38RyiB+FlPesoRdr3Z1xtpwAVFtd7bnbttkHgPP+CoAfha1atD1HycC4Ge3JyeFJI6NbFni87ACYT5MK3OX5AbhXAXwBCplbAAX9+4AAAAAASUVORK5CYII=",
      clown: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAKCAYAAACE2W/HAAAAuElEQVR4nGNkwAE8lPj+I/N33PvEiMxnwqWRgYGBYVObH8OmNj+sciyETIYZ4Fe16T+GvIcS3/9jYWL/j4WJ/fdQ4vsP48MAjC3Hx/EfZhEjsuY6Ew4GBgYGBg05HoYbj74wWK58ycDAwMBwPFycQUOOB25R1Lo3+P2IDzCh29Z05gdRGuGBA9Ow494nxqh1DHCD0EHUujcMO+59YsQIQRiAGbht3yIGBgYGBi+nOLjBRDkJFsro4gD0CFPN5BsZ0gAAAABJRU5ErkJggg==",
      gold: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAICAYAAAAiJnXPAAAAmElEQVR4nI2QIQ7CQBBFXxpMzRpcFZImewBOwGEqyOrqpha33KUCXVXDHaowGFZODbPZlg1hzGRe8vLzBz7jrBFnjfDvOGvk7Y8i0yUrfrFU2Iqarkz5DqA8nQnjEHffVOCRvqkACOPA9fGi3pc4a6RQmIoAKugdbjVTdwCgyCW1fqb1c0xJ5VUv7ZSWjp2ed8l+99fLt3wBBSRn3AxTNYEAAAAASUVORK5CYII=",
      green: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAHCAYAAAA4R3wZAAAAgElEQVR4nGNgIAKI6cn9F9OT+48sxkSMpoJpaRjiTMimoZuKDzCK6cn9FzGSYXhz7glWBSZxVgxbi5cz8EoLMnCJ8GF36qtLjxhhikWMZBhM4qwYbCx0GLx7Ixnk3LQYTOKsGGDOZoQ5D6YJ3ck7ds2DG+zhloRwKiG/IBuCbDgA/OgmrrvMDiMAAAAASUVORK5CYII=",
      puffer: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAYAAADpeqZqAAAAh0lEQVR4nGNgwANyfET+YxNnwqcJphFdMwtMYMqWN4zoivumFSCJTPgPU8OIyxmoGiCgKGsCw5QtbxgxnAczbdeyBQxv7hxiYGBgYGCVrWbQsmhD+AnZechONDJTYhBRsWPYtWwBw/P97gzXTlTBnY03AP5/OwfHyIoZcepCMxU9oAgCdCcBAFJpQ4GHiFdwAAAAAElFTkSuQmCC",
      purple: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAICAYAAAAiJnXPAAAAjElEQVR4nGPUk/L4z8DAwHDp2Q5GBiwAJo+shoWBgYHBSSuCgYGB4T+6Rj0pj//TapbA+VktMf8vPdvByITNdGwaGBgYGKbVLGHQk/L4z4hsPTLIcGtA4WfON2eQ5NVkEONTYMDqD5hN6BoZGBgYZuxqYMDpPLKBnpTH/wcnvsAxzCs4nYesEcaGhS4AEhM11//GZZMAAAAASUVORK5CYII=",
      red: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAICAYAAADJEc7MAAAAh0lEQVR4nGMMExP5zwAFq169YWRAA7jkWXBpgmlYVJGCEOyY8x+mloWBgYEhQEqCgYGB4T+6ZhRNyPyOOf8ZkZ2CDBqMdDDE/A6dYrj99StDuLgoAwshfyGD21+/wtkYmpA1Y7OVgYGBoeHcFdwakW1edmADAwMDA0OUQwADAwP20MdpALrzARZCOBXM2k/NAAAAAElFTkSuQmCC",
      yellow: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAICAYAAAAiJnXPAAAAhklEQVR4nGPM8RP4z8DAwDBl0wdGBjQAk4MBmBoWdIXIGibPq0EVTGr5D9eUFSfDwMDAgGIqhgaoWG5SC0TTtEVPUJyX4yfw/+ujXSgauA13MujKcjI4GHEwME3Z9IERm3/Qwdfz7gwnNtkxMDAwMDARUkwSyPET+P//2wkUDAtNvM7CFeQAPg49INMyxvkAAAAASUVORK5CYII=",
      neon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAFCAYAAABxeg0vAAAAXUlEQVR4nGMQMHH7L2Di9p8BB0CXY2FgYGAQcXFjYGBgwKqpbccqhiqPMLgcI8yED2d2MSKbekbgF4Zmkw9sDCzICpHBr2274GxNVlYGTkl5Bg4ZDQasirG5HeYKAP6GHGwtrdSLAAAAAElFTkSuQmCC",
      silver: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAECAYAAAC+0w63AAAARUlEQVR4nGM0cwj4z8DAwHDqwAZGBiQAE0cHMHWMuBQ4efgwlGTFYIh7+UUwMDAwMLDgs+nVu0/YzGRgYGBgYMQlQcipAPquF5cx7A9JAAAAAElFTkSuQmCC",
      black: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAICAYAAAAiJnXPAAAAhElEQVR4nGMUEpD6z8DAwPDuwzNGBjQAk4MBmBoWBgYGBh4eIQYGBob/6JqcnIJQ+Pv2rfv/7sMzRkZsNgkJSP1H14CkEWITNnDr1iU0/gWG7z8/MggLrmNgweYXbOD7z49wNk6b0IG+rj2cjdUWmD9NTJxQxM+c2cfw7sMzRrxOwxXkAFjhMjv7FceuAAAAAElFTkSuQmCC",
      flying: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAICAYAAADJEc7MAAAAe0lEQVR4nGNkQAMiBm7/Yew3F3YxosvDAFwCXQMhAwgqwCXPwsDAwCBh4cbw4sQuDOeIGLj9n7NjE5yf4uH3H6YZbiO6beiakDQzvLmwixGn50UM3P57dE1DEVvsqszAKSrPwCOjwYBX45lj27DKmVh54deIS+7NhV2MAMR4Nx23ZujsAAAAAElFTkSuQmCC",
      eel: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA8AAAAGCAYAAAAc2cSCAAAAWUlEQVR4nGMQ03D4z0AmYETW/OrGAUYYG5ehyGoYcSkS0/BhyCrJwhBvSPFC2IyqweG/mIYPnI9NM7IhLJjO2gJn68kUoMgFebig8FFsRgfoXkL2LwMDAwMAL5UajvC/vWMAAAAASUVORK5CYII=",
      koi: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAICAYAAADJEc7MAAAAwElEQVR4nHWQoQ7CQBBEH6QKha7kC8gFUYUgfAH6JApB0ChU9QWBwoEkFXwAGoXkAxAIRCGEXACzmHJw5RgzuzuZye5WtIqFAsvdsUIJ//QIYDydkQ4HQcNiuwfgnHYBxAVoFct36tskz4vkk5bH71qrWKLQSvPNlnPapTbKeNgrAA97xZoeTbOn3aiXL/qE5JOW3C8Hx9+1VrFUw1aojTKvt6bnzaKywR3fSQTArNbc8hNVoN9JnP7z/tDaXmCBFzSjcLVCfm+zAAAAAElFTkSuQmCC",
    },
    fishStrip: {
      blue: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAKCAYAAADCb8xtAAABLElEQVR4nL2UsW7CMBCG/0TMYYzkjQEpEh4YmC1gqxg7sDGVLVMfpBMbTN06MKJuhXpmQCKVIjE3EmtewCw9K6Q5HCK1lqzo7Pt8/91F54FZQipTtLNEe5zvf3CtW/B88QoAWMazux6+xTWN5wupTHFzD5TvSVgQKQSR+iWc4+oKLnOtLNGekMoEkaIzQ8677cHC38dPtMMOhFSGRP58DYkFYFxcVSeEVE7OtqsoNuwNcP7aI+wNMBz1sdseruxlPLMVbcIVmTzV6D4+OzmfK/80fgIAm2XZLovMU12byxLtkT/xLs7nAr4tVgCA4ahfaVML81QjT7WtsIvjlour/c9QS07rF3bk1OWqCuPi2BlHCWw+3gEAk/GDTYSvi5vjxlrTeFeB7x0vf8FdAC5zHoAmCz/9AAAAAElFTkSuQmCC",
      orange: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAKCAYAAADCb8xtAAABKUlEQVR4nL2UsWrDMBCGf5tsMSQoa7eARo0hU8cWBJnSMVMGP0Ieoo/gIVPGdCoVtGOnklFbPXetScC7uvSE4/osx9AIhDnpPt1/d+YiMEtL4aq2yYuI870GN2iDnx41AGC5MRc93Mb1jRdrKVx1cw/U70lYqhKkKvkjnOO6Cq5zA5MXkZbCpSqhM0fOp4P18MvnN6aTIbQUjkT+fh2JBeBCXFMntBRBzrerKnYux/jIj5jLMUYzhdPBntnLjfEV7cNVmcyW2D7cBLmYK//96hYAfJZ1uy4ys2VnzuRFRP7Eh7iYC/i6ewcAjGaq0aYWZrZEZktf4RDHrRDX+Z+hlqz3X+zI6co1FSbEsTOOEnh+2wIAFndrn0hbZUIcN9b6xjsLfOl4+Q/uB/0GHvLxUXY0AAAAAElFTkSuQmCC",
      clown: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAKCAYAAADCb8xtAAABF0lEQVR4nGNkwAE8lPj+I/N33PvEiEstPfSx4NO8qc2PgYGBgcGvahNJBuPTR659TB5KfP+RMS4D0OVhDqsz4WCoM+HAcDgufcQ6GKs+DyW+/8fCxP4fCxODO/hYmNh/GICx5fg4MDSj6yWkD1vAEKOPBSl0/sNCR0OOh+HGoy8onnlfqsxwIU2KgYGBgSFqHcN/bGlvWZAIUfo8lPj+15lwwJT8J0YfE3GRgR0gW9h05gfR+nbc+8QIU4/kYLyABZuFy+R4iHIksgMhISxCUlokBbBgszBqHcN/XD6NWvcGZ5ETte4NzhBC1ocRE2d+ENSHs4yDeWDbvkUMDAwMDF5OcXCP4NJDjD5cxRq59qFYTGrxQgt9ALZvARPKT09rAAAAAElFTkSuQmCC",
      gold: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACcAAAAICAYAAAB6WebWAAAA8ElEQVR4nLWTrw7CMBDGvyFIZmpwU8gt6QPsCRaegmCZIMVOk1lQxRIeYwI9NUXCG0yhEJsshpau6/4lcKbZ1+93d7tcgU8wSgSjRGBkMEpExX0hit0kbnIMFTI13S/PIUbX++46GzMblImkpuu6v+L+IGMbwhDjMErE8bpBnWdwwwh1ngEAEl4ijT31E+72gWDhYuXNAQBp7Cm/PH/NzAA0zG4YqUQA1Hd9DlAclt8kRpF/MDMblPASCS8hG9dhADjdX85+fWn5+xjbEMYwjR0yd4RRIsTz1tof/d6mmYxtT8fWmfaKRkTXq7cNoYt5A2lRLGrfCSNzAAAAAElFTkSuQmCC",
      green: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAHCAYAAAB+8d+zAAAAwklEQVR4nGNgIAKI6cn9F9OT+0+MWlrpYyJGU8G0NLyGYXMMLn3k2sdEyEJ8QMRIhoFcvaQCRjE9uf8iRjIMb849warAJM6KYWvxcgZeaUEGLhE+DIe+OfeE4dWlR4zoDsWnj4GBAa4HXS8ufSgOhWkyibNieHDlEYOCjhyDjYUOw5ETV1D4E7JmoVgIY3v1RPwnRh96wBBjH9w3yBYi+3DHrnlwAz3ckrA6kBR9hGIClz4My/BZjs1xpOrDFjDE6AMAvIOVQ6BkZMYAAAAASUVORK5CYII=",
      puffer: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACcAAAAJCAYAAACxBTVzAAAAxklEQVR4nGNgwANyfET+45OntR4mYjSia8YmRoo8sXpYYAJTtrxhRFfcN60ASWTCf5iaKVveMKIbBhPDpQefo3DpYYQpQNeEqgECirImwD1B2GGoerAFAiE9GNEK07xr2QKGN3cOMTAwMDCwylYzaFm0ofgWphbZMnx6kD2FHOr49DDhssjITIlBRMWOYdeyBQzP97szXDtRBXcYulpi9OAKBFL0oITO/2/n4JiYBI5PD65Mgk8PwcSK7lNiHEgPPVg101MPAC6r3SsCDcbSAAAAAElFTkSuQmCC",
      purple: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACcAAAAICAYAAAB6WebWAAAAzklEQVR4nGPUk/L4z8DAwHDp2Q5GBiwAJo+sRk/K47+TVgTDvmsrsOrDpocQwKaHhYGBgcFJK4KBgYHhP7pBelIe/6fVLIHzs1piMNRgswSbHnyBgEsPE7GWMDAwMEyrWQL34b5rK+DqYGKE9DhpRaCEECE9jOiKYSDDrQGFnznfnEGSV5NBjE8Bp+/x6YE5DjkpENKDM4qwaWRgYGCYsasBb/rEpQcbgEU3Lj0suBxHbUBsxiAa6El5/H9w4gsc40oCtNJD0DfUKhbI0QMANL2y58FHvE0AAAAASUVORK5CYII=",
      red: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAICAYAAACPp21mAAAA1UlEQVR4nGMMExP5zwAFq169YWRAA7jkYeLY9ODTRwjg0seCyzCYhkUVKQjBjjkojguQkmBgYGD4j80DuPQR8jgufYxhYiL/A6QkGDY8e4GhEUUTEojrmINVHOYQYvRhCxh8+lB8iAwajHQwxPwOnWK4/fUrQ7i4KM5kQkgfAwMkJpADhhh9LITSJTK4/fUrNmGCAF3fhmcv8NqDTR8LNgWrXr1hZDh3BcOX1z0d8TqIGH04MxYBfXhzI8zHyw5sYGBgYGCIcgjAb9kA6UMxgFA00VofAPV4sd4PCxvcAAAAAElFTkSuQmCC",
      yellow: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACcAAAAICAYAAAB6WebWAAAAwklEQVR4nGPM8RP4z8DAwDBl0wdGBjQAk4MBmBpy9OADuPSw4NMweV4NqmBSC9yQrDgZBgYGBjh/yqYPjIT0YHMsPj2MOX4C/7PiZBimLXqCIo+hAQpyk1qwWoTVEgr1sDAwMDBMW/QEQ9PXR7tQFHMb7mTQleVkcDDiwBlV+PQwMGCGNiE9TFM2fWAkJl18Pe/OcGKTHSFlePXAAgGfnch6cKY5agNiAoBokOMn8P//txMoGD1X0VoPXt9Qs1ggRw8AtYa1oWCQdusAAAAASUVORK5CYII=",
      neon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAFCAYAAAAt8E4LAAAAm0lEQVR4nGMQMHH7L2Di9p8BB0CXEzBx+69S0fMfpg+bPC6ziDGfhYGBgUHExY2BgYEBq0FtO1YxVHmEoci92bOL4cOZXYzYDMWmnoGBgWj1jDBJdA1nBH5hOM7kAxuKOmLUMzBAPPxmzy4UOVzqWbBZwMDAwPBrG8IATVZWBk5JeQYOGQ1sSgmqxxaiuNRjdQxME7oYLsdTUz0ALL5b3z7zqMoAAAAASUVORK5CYII=",
      silver: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAECAYAAAD4Za0dAAAAaElEQVR4nGM0cwj4z8DAwHDqwAZGBiQAE0cHMHXY5E8d2MBISB8uQEgfToOdPHwYSrJiMMS9/CKwWgwzh5A+bA43cwj4T0gfC76QfPXuEzY/YAXIoUmMPmwBhE8fzuigVRRiU09MkgEADnxI8MI/i1IAAAAASUVORK5CYII=",
      black: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACcAAAAICAYAAAB6WebWAAAAvklEQVR4nLXUsQ7CIBAG4L8JI0PFrXZ0NS7dTXgEH9RH4Ak6OPcBHIlNSJpOOF0CyCGaelvhvhx3JTSq7TwA2OejQRK0R0E5qu28lArO2exezpSCMwIApFQA4FOk9TX6NubmCTpno8JUgDO5IXwyLEpBAN86rDXptHMHCw17uL4/RsnTdMeyztjvDuwVKBmuoZIRNXcCAJZ1rknb1IhadD5dvi4UmtohhCYL6FcPg47Wx9GwRf5hit1s+Sz8Yl6FnJ4MBIhl4wAAAABJRU5ErkJggg==",
      flying: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAICAYAAACPp21mAAAAvklEQVR4nGNkQAMiBm7/Yew3F3YxosvjU0+KPmxm4NPHiK4YpoGQg3HJk+NRYuyjyEESFm4ML07sIkkfMeZi1Sdi4PZfJ6PnP7YoFDFw+7/hxQ84RlYjYuCGVQ+x+ki1j4mBgQFrqIgYuP2fs2MTikFzdmxCSU+4QgqfPgYGBgYJCzesnsOnjwVfOlpz6QkKf7GrMkPEkxvwdEWOPgYG7AFDjD6sQMTA7f+Db3+wYnwaaaUPZ6jgMxRfaNJKHwAAQQ3JWuGW1wAAAABJRU5ErkJggg==",
      eel: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAC0AAAAGCAYAAABXcRdvAAAAoUlEQVR4nGMQ03D4z0AmENNw+A/D5JpBDmBEtvDVjQOMyA7CpoGQmlc3DjASqxeZT4q9LLg0iGn4MGSVZGFobkjxwulJMQ0fBgYGhv/E6EW2D2YOzAxCelF8imQxAwMDA1bNSIZgDXWYfkJ6sQFi9bKgC766sQXO1pMpQJEL8nDBaRiSB/4ToxdbLMHsJqQXI00hA/T0hS0NUkMvtmSCTy8A+WlmveKGh3gAAAAASUVORK5CYII=",
      koi: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACoAAAAICAYAAACPp21mAAAA9klEQVR4nGOMMZL6zwAFS849Y2RAA7jkY4yk/ldNmsbQlpdFkj5CAJc+FgYGBgaYhdg0LD5xjYGBgYHhfZsLAwMDw39kA7A5kpA+fB7Ha1+MkdR/ZM0wTf9/ffj/rsEEhYaxYXqwYWL0XTuyAcVOYvQxYLPsx4dH/981mPz/8eERCvtdg8l/OQEuDI/BADH6sAUMMfqYlpx7xoiOU5ws4IZ8mxDEwFWwDs6/9eAGNjcyMDAwMJCiD9nRxOhjwWUpsmJsBpCrD1fGI6QPq0OXnHvGyOBk8Z+BgYFhwppNDF/evWJgYkCEGK5cTEt9BIsNahcz5OoDAMNhXGan039vAAAAAElFTkSuQmCC",
    },
    pet: {
      crab: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA8AAAAHCAYAAADXhRcnAAAAhklEQVR4nIWQsQmAMBBFn2JjIWQDM1Zqy5BKHCPYGCyt3Uo30A1iFdEk4jUH/+59/h1GCg8Q+l8996sv8Km5/SxysxLAapW4TtuB1YppO4jThf0SYJjX291I4a1WtE0NQNvUWK1u0O1nMcwrAK84AR4Xl9zadyaJn8BfP4jBbBkpfAznNIAL1FU8m2bUVnQAAAAASUVORK5CYII=",
      shrimp: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAkAAAAFCAYAAACXU8ZrAAAAUUlEQVR4nGNkYGBgMPHy+M+ABs5s28EIk2Mx8fL439XThK6GoYyBAa6RCUOWgYHBUdOU4c65C3AT4UYyMDAwuIT4MexZswlOw6xEATDF6G4EAEtTHX7GNLg+AAAAAElFTkSuQmCC",
    lobster: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA8AAAAICAYAAAAm06XyAAAAdUlEQVR4nGOQ0XL7z8DAwACjYYAYcSYYo2zKMgyF6ABdHRMDAwND2ZRlKAqQFcFoZIPh6mESyM7xqtr3/////yg0sjwMszy5tosRmxN5RZUZ7NLmwGkYQFbPhMt/MA3IGokCMlpu/4/c+fIfmSZJM7ofsakDACb6WYou9b/YAAAAAElFTkSuQmCC"
    },
    mini: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAcAAAAFCAYAAACJmvbYAAAAVklEQVR4nGNgYGBgKNDh+8+ADRTo8P3/fy7v//9zef9hfJhiFmSF36Zp/Oe0cGP4fmIXA8M0hv9MDAwMDN9P7GL4fmIXQ9W0ZwzfT+xi4LRwQzUam5UAZN4f+HFYfBQAAAAASUVORK5CYII="
  };

  TANK_ART.flame13 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABsAAAAECAYAAAB/VEQbAAAAYUlEQVR4nGNgIBF8qND4//9C2P8PFRr/SdXLgm4Qf4Qew8cVlxgEOm4wYhMn1kHI6mFspisOKv//Xwj7f8VB5f+TE38YGBgYGJ6c+MOASxyXGmLUMzAwMDBccVCBBwkt2QCW2WouEeQ3XwAAAABJRU5ErkJggg==";
  TANK_ART.water = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAADCAYAAADyQg1sAAAANUlEQVR4nGP4////fwYGBoYjz779Z2BgYCCVT64+GJ8BWbDn2KP/5PDJ1QfjYziEWDY19AIAcOaQYTqGDO4AAAAASUVORK5CYII=";
  TANK_ART.palm = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACQAAAAiCAYAAAA3WXuFAAACMklEQVR4nO2Xu2vbUBTGP5X+BcHcIUMQHsKdNIgQgilCY8jUKXQQxWQIHkPGEkqGkjFkMiGDKcGTR0+lkxGmBFE0eBIhGGGCB2Eyly43QzjqlfyIHldJh3wg9Lzn/PjO0b0S8KY3vYCYVRfLri+7V1Tvsj4oJyaQtc2aShYAwPsig0zHwI6p48YP8XA7i2Ejd6yVBcrkECVKl8fvjhC5Y422sjDAAofkpOkkpmPABwS5Q+eqYAAgDkQgcjmAfy7sXn0UoTeFvr2eCLBj6gCA9nFfSckSAWSodFIClM/97ii+ZjpGDK8MSAYjKBkm9Kb41Grgxg8RelM83M4W9lcZqLmBBCMnJ6Wd+nP+CwAwCKJE6csALX3LqFdCbwrgqZfax3343RG23AD9vV0Yeg3fWnuwOVPizpzIdmbVxenvI8GsujhxuPh7fzk3G08GLTG8aIrhRVPIQEph5KWA9pNBS5w4fGVCmzNlYHPzUOSONeoDZtXF1tefmQL1fngw9BoACLmnlCrPwmlzJtqHVmmXVi4d5FKZBK8qFS5l/vzIqmAyKzVeefPZnIl9iwMAem6AvA2u3KGyqgyoaOkqAQomM/CNYp+3lQAVhQEqABoEkdZzAwDAvsWRdwqotKn/i7fM5kwYeq1wUxf6DZL15eDD0pI01teAnIttYSACaR58fubJazQam+KsM8wElau+shvPgyT1vXMdH6+CW+lQuhx5IUjh+C49NhFXBtQWJX4tnXWG2iOwXxm2b43YfgAAAABJRU5ErkJggg==";
  TANK_ART.cook = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABYAAAAQCAYAAAAS7Y8mAAAA/UlEQVR4nGNgoBFgJFejkhjff1xy9159YmQhRQM6EFHQQ+EbmVkx7Fo1g4GBAYuLlcT4/ruFZRA0FGYANoDVxQwMDAznTh1j+PbtG06NXFxccANwqcFqMLJmcgHWoCDFAFyuxipISjjjMhhnUJw7dYygwfgAo5OWBIbXH7zBHXHoQEEEe1ywMDAwMEypC8Eq6ZO3iGHLpDiixWEgp2kNxOAXT14wMDAwMFy58YRBR0MGrmBOmRvDnj1nUMQYGBgYCvy04HpgAF0vo5OWxP8AKwWctpMDNhx7gD2MqQqctCT+7+sJ+b+vJ+Q/KZbh0seIrABZw75rL4gq+XDpAwCh3WFg935+iQAAAABJRU5ErkJggg==";
  TANK_ART.flame = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABUAAAAFCAYAAACqwacNAAAAQklEQVR4nGNgIBJccVD5T6xaosH/C2FEG8qEzPlQoYFT48cVl3AaglPfhwqN//8vhP3HpoBUORSXXi04h9M1pMgBAKF6K+i4OPdRAAAAAElFTkSuQmCC";
  TANK_ART.floatSmall = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAYAAABLLYUHAAAAK0lEQVR4nGNgYGBgeORl9Z+BgYGBEcaAg1+/fkEE3LxC/rt5hfxnYGBgAAAu4Qx/JYLCJwAAAABJRU5ErkJggg==";
  TANK_ART.float = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAHCAYAAADAp4fuAAAANklEQVR4nGNkYGBgeORl9Z8BCuS2HWNkYsACGBkYGBh+/foFV8nGxoZdJVZBOHBw8oIbgVUlAOM4Cda7BxnYAAAAAElFTkSuQmCC";
  TANK_ART.panRaw = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAADCAYAAACuyE5IAAAAOUlEQVR4nGNkgAIvNaH/DEhg2613jAwMDAyMXmpC/+eFyDAwMDAwCDWcYXjXYAJXlLTmCUQBAx4AAOFyDQbaA+zUAAAAAElFTkSuQmCC";
  TANK_ART.panCooked = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAADCAYAAACuyE5IAAAAOUlEQVR4nGNkgAIrNbH/DEjg2K1XjAwMDAyMVmpi/2Os5BgYGBgYUmYdY5iTZgVXtOTYI4gCBjwAANU+DO6aw7ECAAAAAElFTkSuQmCC";
  var PALM_ON = __OC_EVOLUTION_PALM__;
  var PALM_W = 36, PALM_H = 34;
  var palmState = { mounted: false, rect: null, scale: 0 };
  window.__OC_EVOLUTION_PALM_STATE__ = palmState;
  var COOK_ON = __OC_EVOLUTION_COOK__;

  // ===== Pixel scene preferences (settings page toggles, W7-056) =====
  // localStorage["oc.pixel"] stores only overrides over the env/host defaults:
  // env OC_EVOLUTION_FISHER / _TANK / _COOK / _PALM / _TANK_CRITTERS stay the source of defaults.
  var PIXEL_KEYS = ["fisher", "tank", "cook", "palm", "critters", "always"];
  var pixelPrefsCache = null;
  function pixelDefaults() {
    return { fisher: !!FISHER_ON, tank: !!TANK_ON, cook: !!COOK_ON, palm: !!PALM_ON, critters: !!TANK_CRITTERS, always: !!PIXEL_ALWAYS_DEFAULT };
  }
  function pixelPrefs() {
    if (pixelPrefsCache) return pixelPrefsCache;
    var out = pixelDefaults();
    // Offscreen/self-test isolation: ignore the user's saved per-profile pixel
    // prefs so regressions don't depend on whatever the desktop last toggled.
    if (PIXEL_DEFAULTS_ONLY || (HOST_OFFSCREEN && String(location.search || "").indexOf("ocPixelDefaults=1") >= 0)) {
      pixelPrefsCache = out;
      return pixelPrefsCache;
    }
    try {
      var raw = JSON.parse(localStorage.getItem("oc.pixel") || "null");
      if (raw && typeof raw === "object") {
        for (var i = 0; i < PIXEL_KEYS.length; i++) {
          var k = PIXEL_KEYS[i];
          if (typeof raw[k] === "boolean") out[k] = raw[k];
        }
      }
    } catch (e) {}
    pixelPrefsCache = out;
    return out;
  }
  function pixelOn(name) { return !!pixelPrefs()[name]; }
  function writePixelPref(name, value) {
    var d = pixelDefaults();
    var stored = {};
    try {
      var raw = JSON.parse(localStorage.getItem("oc.pixel") || "null");
      if (raw && typeof raw === "object") stored = raw;
    } catch (e) {}
    if (!!value === !!d[name]) delete stored[name];
    else stored[name] = !!value;
    try {
      if (Object.keys(stored).length) localStorage.setItem("oc.pixel", JSON.stringify(stored));
      else localStorage.removeItem("oc.pixel");
    } catch (e) {}
    pixelPrefsCache = null;
  }
  function pixelSnapshot() {
    return {
      prefs: pixelPrefs(),
      defaults: pixelDefaults(),
      mounted: {
        fisher: !!document.getElementById("oc-pixel-fisher"),
        tank: !!document.getElementById("oc-pixel-tank"),
        cook: !!document.getElementById("oc-pixel-cook"),
        palm: !!document.getElementById("oc-pixel-palm")
      },
      host: decorHostKind(decorHost()) || "none",
      hostRect: (function () { var h = decorHost(); if (!h) return null; var hr = h.getBoundingClientRect(); return { left: Math.round(hr.left), top: Math.round(hr.top), w: Math.round(hr.width), h: Math.round(hr.height) }; })(),
      z: (function () {
        var out = {};
        var items = { fisher: "oc-pixel-fisher", tank: "oc-pixel-tank", cook: "oc-pixel-cook", palm: "oc-pixel-palm" };
        for (var k in items) { var e = document.getElementById(items[k]); out[k] = e ? getComputedStyle(e).zIndex : null; }
        return out;
      })(),
      critters: tankState.critters ? tankState.critters.slice() : []
    };
  }
  function syncTankCritters() {
    var el = document.getElementById("oc-pixel-tank");
    if (!el) return;
    if (!pixelOn("critters")) {
      var cs = el.querySelectorAll(".oc-tank-critter");
      for (var i = 0; i < cs.length; i++) cs[i].remove();
      tankSwim.agents = tankSwim.agents.filter(function (a) { return !a.critter; });
      tankState.critters = [];
      return;
    }
    addTankCritter("crab");
    addTankCritter("lobster");
    addTankCritter("shrimp");
  }
  // 始终跟随输入栏：每 120ms 对比锚点矩形签名（位置/尺寸/视口/倍率），变了就重排；
  // 逻辑宽度变化 ≥8px 时按相对宽度重新定倍率（侧栏收起、窗口拉伸、DPI 变化都会触发）。
  var pixelTracker = { timer: null, sig: "", moves: 0 };
  function pixelTrackSig(r) {
    return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom),
      window.innerWidth, fisherState.scale || 0].join(",");
  }
  function trackPixelScene() {
    if (document.hidden) return;
    var a = decorHost();
    if (!a) { pixelTracker.sig = ""; return; }
    var r = pixelVisibleRect(a);
    if (!r) return;
    var sig = pixelTrackSig(r);
    if (sig === pixelTracker.sig) return;
    pixelTracker.sig = sig;
    pixelTracker.moves += 1;
    var prevW = fisherState.rect ? fisherState.rect.boxW : 0;
    if (Math.abs(r.width - prevW) >= 8) {
      ensureFisher(); ensureTank(); ensureCook(); ensurePalm();
    } else {
      positionFisher(); positionTank(); positionCook(); positionPalm();
    }
  }
  function startPixelTracker() {
    if (pixelTracker.timer) return;
    pixelTracker.timer = setInterval(trackPixelScene, 120);
  }
  function syncPixelScene() {
    ensureFisher();
    ensureTank();
    ensureCook();
    ensurePalm();
    syncTankCritters();
    startPixelTracker();
    state.pixel = pixelSnapshot();
  }

  // ===== Glow & motion preferences (settings page toggles) =====
  // localStorage["oc.fx"] stores only overrides over the defaults (all on).
  // Offscreen/test isolation: FX_DEFAULTS_ONLY or ?ocFxDefaults=1 ignores
  // the user's saved prefs so regressions are deterministic.
  var FX_KEYS = ["glow", "ambient", "lava", "motion"];
  var fxPrefsCache = null;
  function fxDefaults() {
    return { glow: true, ambient: true, lava: true, motion: true };
  }
  function fxPrefs() {
    if (fxPrefsCache) return fxPrefsCache;
    var out = fxDefaults();
    if (FX_DEFAULTS_ONLY || (HOST_OFFSCREEN && String(location.search || "").indexOf("ocFxDefaults=1") >= 0)) {
      fxPrefsCache = out;
      return fxPrefsCache;
    }
    try {
      var raw = JSON.parse(localStorage.getItem("oc.fx") || "null");
      if (raw && typeof raw === "object") {
        for (var i = 0; i < FX_KEYS.length; i++) {
          var k = FX_KEYS[i];
          if (typeof raw[k] === "boolean") out[k] = raw[k];
        }
      }
    } catch (e) {}
    fxPrefsCache = out;
    return fxPrefsCache;
  }
  function fxOn(name) { return !!fxPrefs()[name]; }
  function writeFxPref(name, value) {
    var d = fxDefaults();
    var stored = {};
    try {
      var raw = JSON.parse(localStorage.getItem("oc.fx") || "null");
      if (raw && typeof raw === "object") stored = raw;
    } catch (e) {}
    if (!!value === !!d[name]) delete stored[name];
    else stored[name] = !!value;
    try {
      if (Object.keys(stored).length) localStorage.setItem("oc.fx", JSON.stringify(stored));
      else localStorage.removeItem("oc.fx");
    } catch (e) {}
    fxPrefsCache = null;
  }
  function fxReducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
    catch (e) { return false; }
  }
  function fxSnapshot() {
    var rootEl = document.documentElement;
    return {
      prefs: fxPrefs(),
      defaults: fxDefaults(),
      attrs: {
        glow: rootEl.getAttribute("data-oc-fx-glow"),
        ambient: rootEl.getAttribute("data-oc-fx-ambient"),
        lava: rootEl.getAttribute("data-oc-fx-lava"),
        motion: rootEl.getAttribute("data-oc-fx-motion")
      },
      reducedMotion: fxReducedMotion(),
      style: !!document.getElementById("oc-fx-style")
    };
  }
  function ensureFxStyle() {
    if (document.getElementById("oc-fx-style")) return;
    var st = document.createElement("style");
    st.id = "oc-fx-style";
    st.textContent = [
      /* ---- Glow: theme-accent light on focus / hover / selected states ---- */
      "html[data-oc-fx-glow='1'] .agent-chat__input:has(textarea:focus,input:focus,[contenteditable]:focus){border-color:color-mix(in srgb,var(--accent) 40%,var(--chat-composer-hairline,var(--border)));box-shadow:0 4px 16px #0000000d,0 0 0 1px color-mix(in srgb,var(--accent) 42%,transparent),0 0 26px -8px color-mix(in srgb,var(--accent) 62%,transparent)}",
      "html[data-oc-fx-glow='1'] .chat-send-btn:not(:disabled):hover{box-shadow:0 1px 3px var(--accent-subtle),0 0 18px -4px color-mix(in srgb,var(--accent) 65%,transparent)}",
      "html[data-oc-fx-glow='1']:not([data-theme='dark']):not([data-theme-mode='dark']) .agent-chat__input:has(textarea:focus,input:focus,[contenteditable]:focus){border-color:color-mix(in srgb,var(--accent) 46%,var(--chat-composer-hairline,var(--border)));box-shadow:0 4px 16px #0000000f,0 0 0 1px color-mix(in srgb,var(--accent) 48%,transparent),0 0 26px -8px color-mix(in srgb,var(--accent) 66%,transparent)}",
      "html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .btn:not(:disabled):hover{box-shadow:0 0 16px -4px color-mix(in srgb,var(--accent) 48%,transparent)}",
      "html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .btn.primary:not(:disabled):hover{box-shadow:0 0 22px -4px color-mix(in srgb,var(--accent) 62%,transparent),0 8px 24px -10px color-mix(in srgb,var(--accent) 72%,transparent)}",
      "html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .chat-send-btn:not(:disabled):hover{box-shadow:0 0 18px -2px color-mix(in srgb,var(--accent) 62%,transparent),0 4px 12px -4px color-mix(in srgb,var(--accent) 48%,transparent)}",
      "html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .settings-toggle__input:checked+.settings-toggle__control{box-shadow:0 0 16px -2px color-mix(in srgb,var(--accent) 58%,transparent)}",
      "html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .settings-segmented>.settings-segmented__btn--active,html[data-oc-fx-glow='1']:is([data-theme='dark'],[data-theme-mode='dark']) .settings-segmented>.settings-segmented__btn:has(>input:checked){box-shadow:var(--shadow-sm),0 0 18px -2px color-mix(in srgb,var(--accent) 52%,transparent)}",
      "html[data-oc-fx-glow='1'] .btn.primary:not(:disabled):hover{box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent),0 6px 20px -8px color-mix(in srgb,var(--accent) 70%,transparent)}",
      "html[data-oc-fx-glow='1'] .settings-toggle__input:checked+.settings-toggle__control{box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 28%,transparent),0 0 14px -3px color-mix(in srgb,var(--accent) 60%,transparent)}",
      "html[data-oc-fx-glow='1'] .settings-segmented>.settings-segmented__btn--active,html[data-oc-fx-glow='1'] .settings-segmented>.settings-segmented__btn:has(>input:checked){box-shadow:var(--shadow-sm),0 0 16px -5px color-mix(in srgb,var(--accent) 55%,transparent)}",
      /* ---- Ambient: lava-lamp blobs behind the shell content ---- */
      "html[data-oc-fx-ambient='1'] .shell{isolation:isolate}",
      "#oc-fx-lava{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;opacity:0;transition:opacity .4s ease}",
      "html[data-oc-fx-ambient='1'] #oc-fx-lava{opacity:.34}",
      "html[data-oc-fx-ambient='1']:is([data-theme='dark'],[data-theme-mode='dark']) #oc-fx-lava{opacity:.56}",
      "html[data-oc-fx-ambient='1'] .chat-main__conversation:before{background:none}",
      /* Acrylic sidebar: translucent gradient + blur over the lava layer */
      "html[data-oc-fx-ambient='1'] .shell-nav{background:transparent;border-image:none;border-inline-end:0}",
      "html[data-oc-fx-ambient='1'] .shell-nav::before{content:\"\";position:absolute;inset:0;z-index:-2;pointer-events:none;background:color-mix(in srgb,var(--sidebar-rail-surface,var(--sidebar-bg,var(--bg))) 66%,transparent);-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);-webkit-mask-image:linear-gradient(90deg,#000 0%,#000 66%,rgba(0,0,0,.5) 86%,transparent 100%);mask-image:linear-gradient(90deg,#000 0%,#000 66%,rgba(0,0,0,.5) 86%,transparent 100%)}",
      "html[data-oc-fx-ambient='1'] .shell-nav :is(.sidebar,.settings-sidebar,.sidebar-shell,.sidebar-rail,.sidebar-region__primary,.sidebar-region__header,[data-region-header=side],.sidebar-shell__footer,.sidebar-shell__connection,.sidebar-column__divider){background:transparent}",
      "html[data-oc-fx-ambient='1'] .sidebar-column__divider{background:transparent !important;background-image:none !important}",
      "html[data-oc-fx-ambient='1'] resizable-divider:not(:hover):not(.dragging):not(:focus-visible):after{background:transparent}",
      "html[data-oc-fx-ambient='1'] .sidebar-region--right{position:relative;isolation:isolate;background:transparent;border-image:none}",
      "html[data-oc-fx-ambient='1'] .sidebar-region--right::before{content:\"\";position:absolute;inset:0;z-index:-2;pointer-events:none;background:color-mix(in srgb,var(--sidebar-rail-surface,var(--sidebar-bg,var(--bg))) 66%,transparent);-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);-webkit-mask-image:linear-gradient(270deg,#000 0%,#000 66%,rgba(0,0,0,.5) 86%,transparent 100%);mask-image:linear-gradient(270deg,#000 0%,#000 66%,rgba(0,0,0,.5) 86%,transparent 100%)}",
      "html[data-oc-fx-ambient='1'] .sidebar-region--right :is(.sidebar-region__primary,.sidebar-region__header,.side-panel,.side-panel__header,.side-panel__panel,.side-panel__empty-body,.sidebar-column__divider){background:transparent}",
      "#oc-fx-lava .oc-lava-blob{position:absolute;border-radius:50%;filter:blur(64px);will-change:transform;background:color-mix(in srgb,var(--accent) 55%,transparent)}",
      "#oc-fx-lava .oc-lava-blob--1{width:52vmax;height:52vmax;left:-14vmax;top:-16vmax}",
      "#oc-fx-lava .oc-lava-blob--2{width:48vmax;height:48vmax;right:-16vmax;bottom:-18vmax}",
      "#oc-fx-lava .oc-lava-blob--3{width:34vmax;height:34vmax;left:24%;top:8%;opacity:.7}",
      "#oc-fx-lava .oc-lava-blob--4{width:38vmax;height:38vmax;left:12%;bottom:-12vmax;opacity:.65}",
      "#oc-fx-lava .oc-lava-blob--5{width:28vmax;height:28vmax;right:16%;top:34%;opacity:.55}",
      "@keyframes oc-lava-a{0%,100%{transform:translate3d(0,0,0) scale(1)}35%{transform:translate3d(18vmax,-12vmax,0) scale(1.15)}70%{transform:translate3d(-6vmax,16vmax,0) scale(.9)}}",
      "@keyframes oc-lava-b{0%,100%{transform:translate3d(0,0,0) scale(1)}40%{transform:translate3d(-16vmax,-22vmax,0) scale(1.2)}75%{transform:translate3d(-4vmax,10vmax,0) scale(.88)}}",
      "@keyframes oc-lava-c{0%,100%{transform:translate3d(0,0,0) scale(1)}45%{transform:translate3d(-14vmax,16vmax,0) scale(1.22)}80%{transform:translate3d(12vmax,6vmax,0) scale(.85)}}",
      "@keyframes oc-lava-d{0%,100%{transform:translate3d(0,0,0) scale(1)}35%{transform:translate3d(14vmax,-20vmax,0) scale(1.15)}70%{transform:translate3d(22vmax,-4vmax,0) scale(.9)}}",
      "@keyframes oc-lava-e{0%,100%{transform:translate3d(0,0,0) scale(1)}45%{transform:translate3d(-18vmax,-14vmax,0) scale(1.25)}75%{transform:translate3d(-6vmax,14vmax,0) scale(.86)}}",
      /* ---- Micro-interactions: only when the system allows motion ---- */
      "@media (prefers-reduced-motion: no-preference){",
      "html[data-oc-fx-motion='1'] .btn{transition:border-color var(--duration-fast) var(--ease-out),background var(--duration-fast) var(--ease-out),box-shadow var(--duration-fast) var(--ease-out),transform 140ms cubic-bezier(.2,.8,.2,1)}",
      "html[data-oc-fx-motion='1'] .btn:not(.btn--icon):not(:disabled):hover{transform:translateY(-1px)}",
      "html[data-oc-fx-motion='1'] .btn:not(:disabled):active{transform:translateY(0) scale(.97)}",
      "html[data-oc-fx-motion='1'] .chat-send-btn{transition:background var(--duration-fast) ease,color var(--duration-fast) ease,box-shadow var(--duration-fast) ease,opacity var(--duration-fast) ease,transform 140ms cubic-bezier(.2,.8,.2,1)}",
      "html[data-oc-fx-motion='1'] .chat-send-btn:not(:disabled):hover{transform:translateY(-1px) scale(1.03)}",
      "html[data-oc-fx-motion='1'] .chat-send-btn:not(:disabled):active{transform:translateY(0) scale(.94)}",
      "html[data-oc-fx-motion='1'] .settings-segmented>.settings-segmented__btn{transition:color var(--duration-normal) var(--ease-out),background var(--duration-normal) var(--ease-out),box-shadow var(--duration-normal) var(--ease-out),transform 140ms cubic-bezier(.2,.8,.2,1)}",
      "html[data-oc-fx-motion='1'] .settings-segmented>.settings-segmented__btn:not(:disabled):active{transform:scale(.97)}",
      "html[data-oc-fx-motion='1'] .settings-toggle__control:before{transition:transform 200ms cubic-bezier(.34,1.56,.64,1)}",
      "html[data-oc-fx-motion='1'] .sidebar-recent-session{transition:background var(--duration-fast) ease,transform 160ms cubic-bezier(.2,.8,.2,1)}",
      "html[data-oc-fx-motion='1'] .sidebar-recent-session:hover{transform:translateX(2px)}",
      "html[data-oc-fx-motion='1'] .sidebar-recent-session:active{transform:translateX(2px) scale(.99)}",
      "html[data-oc-fx-ambient='1'][data-oc-fx-lava='1'] #oc-fx-lava .oc-lava-blob--1{animation:oc-lava-a 26s ease-in-out -6s infinite}",
      "html[data-oc-fx-ambient='1'][data-oc-fx-lava='1'] #oc-fx-lava .oc-lava-blob--2{animation:oc-lava-b 32s ease-in-out -14s infinite}",
      "html[data-oc-fx-ambient='1'][data-oc-fx-lava='1'] #oc-fx-lava .oc-lava-blob--3{animation:oc-lava-c 22s ease-in-out -9s infinite}",
      "html[data-oc-fx-ambient='1'][data-oc-fx-lava='1'] #oc-fx-lava .oc-lava-blob--4{animation:oc-lava-d 30s ease-in-out -18s infinite}",
      "html[data-oc-fx-ambient='1'][data-oc-fx-lava='1'] #oc-fx-lava .oc-lava-blob--5{animation:oc-lava-e 24s ease-in-out -11s infinite}",
      "html[data-oc-anim='paused'] #oc-fx-lava .oc-lava-blob{animation-play-state:paused}",
      "}",
      "html[data-oc-sb-hide] ::-webkit-scrollbar-thumb{background-color:transparent !important}",
      "html[data-oc-sb-hide] [data-oc-sb-show]::-webkit-scrollbar-thumb{background-color:var(--scrollbar-thumb-near) !important}",
      "html[data-oc-sb-hide] [data-oc-sb-show]::-webkit-scrollbar-thumb:active{background-color:var(--scrollbar-thumb-hover) !important}",
      /* Hover preview panel for appearance settings */
      "#oc-preview-panel{position:fixed;z-index:2147483100;width:300px;max-width:calc(100vw - 24px);padding:12px;border-radius:14px;background:var(--popover,var(--card,#1c1c1f));color:var(--text,#e8e8ea);border:1px solid var(--border,#333);box-shadow:0 16px 40px #00000055,0 2px 8px #00000033;opacity:0;transform:translateY(4px);transition:opacity .14s ease,transform .14s ease;pointer-events:none;font-family:var(--font-body)}",
      "#oc-preview-panel[data-show='1']{opacity:1;transform:none;pointer-events:auto}",
      "#oc-preview-panel .oc-pv-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px;font-weight:600;color:var(--text-strong,var(--text))}",
      "#oc-preview-panel .oc-pv-tag{font-size:10px;font-weight:500;color:var(--muted);padding:2px 6px;border-radius:99px;background:color-mix(in srgb,var(--text) 7%,transparent);white-space:nowrap}",
      "#oc-preview-panel .oc-pv-note{font-size:11px;color:var(--muted);margin-top:8px;line-height:1.45}",
      ".oc-pv-splash{border-radius:10px;padding:18px 14px 16px;display:flex;flex-direction:column;align-items:center;gap:8px;border:1px solid #00000014}",
      ".oc-pv-splash--dark{background:#111315;color:#f2f2f4;border-color:#ffffff12}",
      ".oc-pv-splash--light{background:#f4f4f6;color:#18181b;border-color:#00000014}",
      ".oc-pv-sp-avatar{width:54px;height:54px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,currentColor 8%,transparent);font-size:26px}",
      ".oc-pv-sp-avatar img{width:100%;height:100%;object-fit:cover;display:block}",
      ".oc-pv-sp-name{font-size:13px;font-weight:600}",
      ".oc-pv-sp-bar{width:58%;height:4px;border-radius:99px;background:color-mix(in srgb,currentColor 16%,transparent);overflow:hidden}",
      ".oc-pv-sp-bar i{display:block;width:64%;height:100%;border-radius:99px;background:currentColor;opacity:.8}",
      ".oc-pv-win{border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--bg)}",
      ".oc-pv-win-bar{height:34px;display:flex;align-items:center;gap:6px;padding:0 10px;background:var(--bg-elevated,var(--card));border-bottom:1px solid var(--border)}",
      ".oc-pv-win-bar--right{justify-content:flex-end}",
      ".oc-pv-win-dots{display:flex;gap:5px}",
      ".oc-pv-win-dots i{width:9px;height:9px;border-radius:50%;display:block}",
      ".oc-pv-win-ctrl{display:inline-flex;align-items:center;justify-content:center;width:20px;height:16px;border-radius:3px;font-size:9px;line-height:1;color:var(--muted);background:color-mix(in srgb,var(--text) 6%,transparent)}",
      ".oc-pv-win-body{padding:14px 12px;min-height:68px;display:flex;flex-direction:column;gap:6px}",
      ".oc-pv-win-line{height:6px;border-radius:3px;background:color-mix(in srgb,var(--text) 10%,transparent)}",
      ".oc-pv-theme{border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px;border:1px solid;min-height:140px}",
      ".oc-pv-theme-title{font-size:13px;font-weight:650}",
      ".oc-pv-theme-line{font-size:11px;opacity:.72;line-height:1.45}",
      ".oc-pv-theme-row{display:flex;gap:6px;margin-top:auto}",
      ".oc-pv-theme-btn{font-size:11px;font-weight:600;padding:5px 10px;border-radius:7px;display:inline-block}",
      ".oc-pv-theme-card{border-radius:7px;padding:6px 8px;font-size:10px;border:1px solid color-mix(in srgb,currentColor 12%,transparent)}",
      ".oc-pv-pixel{height:150px;border-radius:10px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--text) 5%,transparent);position:relative}",
      ".oc-pv-pixel-frame{display:flex;align-items:center;justify-content:center;transform-origin:center}",
      ".oc-pv-glowbox{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:10px;background:var(--bg);border:1px solid var(--border)}",
      ".oc-pv-demo{display:flex;align-items:center;justify-content:space-between;gap:8px}",
      ".oc-pv-lava{position:relative;height:140px;border-radius:10px;overflow:hidden;background:var(--bg);border:1px solid var(--border)}",
      ".oc-pv-blob{position:absolute;width:74px;height:74px;border-radius:50%;background:color-mix(in srgb,var(--accent) 65%,transparent);filter:blur(18px);top:16px;left:20px}",
      ".oc-pv-blob--b{width:56px;height:56px;top:62px;left:74px;background:color-mix(in srgb,var(--accent) 55%,transparent)}",
      ".oc-pv-blob--c{width:48px;height:48px;top:10px;left:168px;background:color-mix(in srgb,var(--accent) 50%,transparent)}",
      ".oc-pv-blob--a{animation:oc-pv-float-a 4.6s ease-in-out infinite alternate}",
      ".oc-pv-blob--b{animation:oc-pv-float-b 5.4s ease-in-out infinite alternate}",
      ".oc-pv-blob--c{animation:oc-pv-float-c 5s ease-in-out infinite alternate}",
      "@keyframes oc-pv-float-a{from{transform:translate3d(0,0,0) scale(.92)}to{transform:translate3d(56px,70px,0) scale(1.15)}}",
      "@keyframes oc-pv-float-b{from{transform:translate3d(0,0,0) scale(1.05)}to{transform:translate3d(66px,-48px,0) scale(.88)}}",
      "@keyframes oc-pv-float-c{from{transform:translate3d(0,0,0) scale(.9)}to{transform:translate3d(-60px,58px,0) scale(1.2)}}",
    ].join("\n");
    (document.head || document.documentElement).appendChild(st);
  }
  var fxLavaObserver = null;
  function ensureFxLavaLayer() {
    var shell = document.querySelector(".shell");
    if (!shell) return false;
    var el = document.getElementById("oc-fx-lava");
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-fx-lava";
      el.setAttribute("aria-hidden", "true");
      for (var i = 1; i <= 5; i++) {
        var b = document.createElement("span");
        b.className = "oc-lava-blob oc-lava-blob--" + i;
        el.appendChild(b);
      }
    }
    if (el.parentNode !== shell) shell.insertBefore(el, shell.firstChild);
    return true;
  }
  function watchFxLavaLayer() {
    if (ensureFxLavaLayer() || fxLavaObserver) return;
    try {
      fxLavaObserver = new MutationObserver(function () {
        if (ensureFxLavaLayer()) {
          fxLavaObserver.disconnect();
          fxLavaObserver = null;
        }
      });
      fxLavaObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }
  function applyFxPrefs() {
    var rootEl = document.documentElement;
    var p = fxPrefs();
    rootEl.setAttribute("data-oc-fx-glow", p.glow ? "1" : "0");
    rootEl.setAttribute("data-oc-fx-ambient", p.ambient ? "1" : "0");
    rootEl.setAttribute("data-oc-fx-lava", p.lava ? "1" : "0");
    rootEl.setAttribute("data-oc-fx-motion", p.motion ? "1" : "0");
    rootEl.setAttribute("data-oc-fx-reduced", fxReducedMotion() ? "1" : "0");
    ensureFxLavaLayer();
    state.fx = fxSnapshot();
  }
  function buildFxSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-fx";
    var rows = [
      ["glow", "set.fx.glow", "set.fx.glow.desc"],
      ["ambient", "set.fx.ambient", "set.fx.ambient.desc"],
      ["lava", "set.fx.lava", "set.fx.lava.desc"],
      ["motion", "set.fx.motion", "set.fx.motion.desc"]
    ];
    var prefs = fxPrefs();
    var html = '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.fx.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.fx.desc")) + '</p><div class="settings-group">';
    for (var i = 0; i < rows.length; i++) {
      var key = rows[i][0];
      var on = !!prefs[key];
      html += '<div class="settings-row settings-row--toggle" data-oc-preview="fx" data-oc-preview-arg="' + key + '">' +
        '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr(rows[i][1])) + '</span>' +
        '<span class="settings-row__desc">' + usageEsc(tr(rows[i][2])) + '</span></div>' +
        '<div class="settings-row__control"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" role="switch" aria-checked="' + (on ? "true" : "false") + '" aria-label="' + usageEsc(tr(rows[i][1])) + '" data-oc-fx-toggle="' + key + '"' + (on ? " checked" : "") + '><span class="settings-toggle__control" aria-hidden="true"></span></label></div></div>';
    }
    html += '</div><div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.fx.reset")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.fx.reset.desc")) + '</span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-fx-reset>' + usageEsc(tr("set.fx.reset.btn")) + '</button></div></div></div>';
    section.innerHTML = html;
    section.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-fx-reset]") : null;
      if (!btn) return;
      event.preventDefault();
      try { localStorage.removeItem("oc.fx"); } catch (e) {}
      fxPrefsCache = null;
      applyFxPrefs();
      syncFxSection();
    });
    section.addEventListener("change", function (event) {
      var t = event.target;
      if (!t || !t.matches || !t.matches("[data-oc-fx-toggle]")) return;
      var name = t.getAttribute("data-oc-fx-toggle");
      if (!name) return;
      writeFxPref(name, !!t.checked);
      applyFxPrefs();
      syncFxSection();
    });
    return section;
  }
  function syncFxSection() {
    var section = document.getElementById("settings-evolution-fx");
    if (!section) return;
    var prefs = fxPrefs();
    var inputs = section.querySelectorAll("[data-oc-fx-toggle]");
    for (var i = 0; i < inputs.length; i++) {
      var k = inputs[i].getAttribute("data-oc-fx-toggle");
      inputs[i].checked = !!prefs[k];
      inputs[i].setAttribute("aria-checked", prefs[k] ? "true" : "false");
    }
  }
  var ocSbHooked = false;
  function setupScrollbarAutoHide() {
    if (ocSbHooked) return;
    ocSbHooked = true;
    var root = document.documentElement;
    root.setAttribute("data-oc-sb-hide", "1");
    var shown = null, lock = null, raf = 0, pending = null;
    function clear() { if (shown) { shown.removeAttribute("data-oc-sb-show"); shown = null; } }
    function stripFor(el, x, y) {
      var cs = getComputedStyle(el);
      var rect = el.getBoundingClientRect();
      if (y < rect.top || y > rect.bottom) return null;
      var gw = el.offsetWidth - el.clientWidth;
      if (gw <= 0) return null;
      var both = false;
      try { both = String(cs.scrollbarGutter || "").indexOf("both-edges") >= 0; } catch (e0) {}
      var strip = both ? gw / 2 : gw;
      strip = Math.min(Math.max(strip + 8, 14), 26);
      if (x >= rect.right - strip - 2 && x <= rect.right + 2) return el;
      return null;
    }
    function findStrip(x, y, target) {
      var el = target && target.nodeType === 1 ? target : null;
      while (el && el !== root) {
        var cs = getComputedStyle(el);
        if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1) {
          return stripFor(el, x, y);
        }
        el = el.parentElement;
      }
      return null;
    }
    function update() {
      if (lock) {
        if (shown !== lock) { clear(); shown = lock; shown.setAttribute("data-oc-sb-show", "1"); }
        return;
      }
      var hit = pending ? findStrip(pending.x, pending.y, pending.target) : null;
      if (hit !== shown) { clear(); shown = hit; if (hit) hit.setAttribute("data-oc-sb-show", "1"); }
    }
    document.addEventListener("mousemove", function (e) {
      pending = { x: e.clientX, y: e.clientY, target: e.target };
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; update(); });
    }, { passive: true });
    document.addEventListener("mousedown", function () { if (shown) lock = shown; }, true);
    document.addEventListener("mouseup", function () { if (lock) { lock = null; pending = null; update(); } }, true);
    document.addEventListener("mouseleave", function () { if (!lock) { clear(); pending = null; } });
    window.addEventListener("blur", function () { if (!lock) { clear(); pending = null; } });
  }
  // ===== Hover preview panel for appearance settings =====
  var ocPvState = { panel: null, key: "", target: null, showTimer: 0, hideTimer: 0 };
  function ocPvEnsurePanel() {
    if (ocPvState.panel) return ocPvState.panel;
    var p = document.createElement("div");
    p.id = "oc-preview-panel";
    p.setAttribute("aria-hidden", "true");
    p.addEventListener("mouseenter", function () { clearTimeout(ocPvState.hideTimer); });
    p.addEventListener("mouseleave", function () {
      if (!ocPvState.target) return;
      clearTimeout(ocPvState.hideTimer);
      ocPvState.hideTimer = setTimeout(function () { ocPvHide(); }, 140);
    });
    (document.body || document.documentElement).appendChild(p);
    ocPvState.panel = p;
    return p;
  }
  function ocPvHide() {
    var p = ocPvState.panel;
    if (!p) return;
    p.removeAttribute("data-show");
    ocPvState.key = "";
    ocPvState.target = null;
  }
  function ocPvPalette(name) {
    var mode = appThemeMode() || "dark";
    if (name && name !== "auto" && OC_THEMES[name] && OC_THEMES[name][mode]) {
      var t = OC_THEMES[name][mode];
      return { bg: t.background, card: t.card, fg: t.foreground, muted: t["muted-foreground"], primary: t.primary, primaryFg: t["primary-foreground"], secondary: t.secondary, border: t.border };
    }
    var cs = getComputedStyle(document.documentElement);
    function v(k, f) { var x = cs.getPropertyValue(k).trim(); return x || f; }
    return { bg: v("--bg", "#111"), card: v("--card", "#1a1a1a"), fg: v("--text", "#eee"), muted: v("--muted", "#999"), primary: v("--primary", "#888"), primaryFg: v("--primary-foreground", "#fff"), secondary: v("--secondary", "#222"), border: v("--border", "#333") };
  }
  function ocPvSplashHtml(opt) {
    var prefs = readSplashPrefs();
    var theme = (opt === "dark" || opt === "light") ? opt : resolvedSplashTheme(prefs.theme);
    var agent = readLastAgent();
    var av = agent.avatar && /^(data:|https?:|blob:)/i.test(agent.avatar) ? '<img src="' + usageEsc(agent.avatar) + '" alt="">' : "🐑";
    var name = agent.name || "简 (Jane)";
    return '<div class="oc-pv-splash oc-pv-splash--' + theme + '"><div class="oc-pv-sp-avatar">' + av + '</div><div class="oc-pv-sp-name">' + usageEsc(name) + '</div><div class="oc-pv-sp-bar"><i></i></div></div>';
  }
  function ocPvWindowHtml(opt) {
    var layout = (opt === "windows" || opt === "mac") ? opt : resolveWindowLayout().layout;
    var bar;
    if (layout === "mac") {
      bar = '<div class="oc-pv-win-bar"><span class="oc-pv-win-dots"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></span><span style="font-size:11px;color:var(--muted)">OpenClaw Evolution</span></div>';
    } else {
      bar = '<div class="oc-pv-win-bar oc-pv-win-bar--right"><span class="oc-pv-win-ctrl">–</span><span class="oc-pv-win-ctrl">□</span><span class="oc-pv-win-ctrl">×</span></div>';
    }
    return '<div class="oc-pv-win">' + bar + '<div class="oc-pv-win-body"><span class="oc-pv-win-line" style="width:55%"></span><span class="oc-pv-win-line" style="width:82%"></span><span class="oc-pv-win-line" style="width:68%"></span></div></div>' +
      '<div class="oc-pv-note">' + usageEsc(tr("pv.window.note")) + '</div>';
  }
  function ocPvThemeHtml(opt) {
    var p = ocPvPalette(opt);
    var label = opt === "auto" ? tr("set.theme.auto") : opt;
    return '<div class="oc-pv-theme" style="background:' + p.bg + ';color:' + p.fg + ';border-color:' + p.border + '">' +
      '<div class="oc-pv-theme-title">' + usageEsc(label) + '</div>' +
      '<div class="oc-pv-theme-line">' + usageEsc(tr("pv.theme.greet")) + '</div>' +
      '<div class="oc-pv-theme-card" style="background:' + p.card + ';color:' + p.fg + ';border-color:' + p.border + '">' + usageEsc(tr("pv.theme.card")) + '</div>' +
      '<div class="oc-pv-theme-row"><span class="oc-pv-theme-btn" style="background:' + p.primary + ';color:' + p.primaryFg + '">' + usageEsc(tr("pv.theme.send")) + '</span>' +
      '<span class="oc-pv-theme-btn" style="background:' + p.secondary + ';color:' + p.fg + '">' + usageEsc(tr("pv.theme.cancel")) + '</span></div></div>';
  }
  function ocPvFxHtml(key) {
    if (key === "glow") {
      return '<div class="oc-pv-glowbox">' +
        '<div class="oc-pv-demo"><span class="oc-pv-tag">' + usageEsc(tr("set.fx.glow")) + '</span>' +
        '<label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" checked aria-label="demo"><span class="settings-toggle__control"></span></label></div>' +
        '<div role="radiogroup" class="settings-segmented"><button type="button" class="settings-segmented__btn">' + usageEsc(tr("set.splash.auto")) + '</button><button type="button" class="settings-segmented__btn settings-segmented__btn--active">Windows</button><button type="button" class="settings-segmented__btn">macOS</button></div>' +
        '<div class="oc-pv-note">' + usageEsc(tr("pv.glow.note")) + '</div></div>';
    }
    if (key === "ambient" || key === "lava") {
      var still = key === "lava" ? "" : ' style="animation:none"';
      return '<div class="oc-pv-lava"><span class="oc-pv-blob oc-pv-blob--a"' + still + '></span><span class="oc-pv-blob oc-pv-blob--b"' + still + '></span><span class="oc-pv-blob oc-pv-blob--c"' + still + '></span></div>' +
        '<div class="oc-pv-note">' + usageEsc(tr(key === "lava" ? "set.fx.lava.desc" : "set.fx.ambient.desc")) + '</div>';
    }
    return '<div class="oc-pv-glowbox"><div class="oc-pv-demo"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" checked aria-label="demo"><span class="settings-toggle__control"></span></label>' +
      '<button type="button" class="btn btn--sm">' + usageEsc(tr("pv.motion.btn")) + '</button></div>' +
      '<div class="oc-pv-note">' + usageEsc(tr("pv.motion.note")) + '</div></div>';
  }
  function ocPvPixelHtml(key) {
    var fcol = (typeof FISHER_COLOR === "string" && FISHER_STRIPS[FISHER_COLOR]) ? FISHER_COLOR : "blue";
    var fsrc = FISHER_STRIPS[fcol];
    function img(src, w, h) {
      return '<img alt="" src="' + src + '" style="width:' + w + 'px;height:' + h + 'px;display:block;image-rendering:pixelated">';
    }
    var inner = "", sc = 4;
    if (key === "fisher" || key === "always") {
      inner = '<div style="width:20px;height:19px;background:url(\'' + fsrc + '\') 0 0/1200% 100% no-repeat;image-rendering:pixelated"></div>';
      sc = 5;
    } else if (key === "tank") {
      inner = img(TANK_ART.tank_white, 64, 16);
    } else if (key === "cook") {
      inner = img(TANK_ART.cook, 22, 16);
    } else if (key === "palm") {
      inner = img(TANK_ART.palm, 36, 34);
      sc = 3;
    } else if (key === "critters") {
      inner = '<div style="display:flex;gap:4px;align-items:center">' + img(TANK_ART.pet.crab, 15, 7) + img(TANK_ART.pet.lobster, 15, 8) + img(TANK_ART.pet.shrimp, 9, 5) + '</div>';
    }
    return '<div class="oc-pv-pixel"><div class="oc-pv-pixel-frame" style="transform:scale(' + sc + ')">' + inner + '</div></div>';
  }
  function ocPvOptionLabel(kind, arg) {
    if (kind === "splash") return arg === "dark" ? tr("set.splash.dark") : arg === "light" ? tr("set.splash.light") : tr("set.splash.auto");
    if (kind === "window") return arg === "windows" ? "Windows" : arg === "mac" ? "macOS" : tr("set.win.auto");
    if (kind === "theme") return arg === "auto" ? tr("set.theme.auto") : arg;
    if (kind === "pixel") return tr("set.pixel." + arg);
    if (kind === "fx") return tr("set.fx." + arg);
    return "";
  }
  function ocPvRender(kind, arg) {
    var title = tr(kind === "splash" ? "set.splash.head" : kind === "window" ? "set.win.head" : kind === "theme" ? "set.theme.head" : kind === "pixel" ? "set.pixel.head" : "set.fx.head");
    var tag = ocPvOptionLabel(kind, arg);
    var body = kind === "splash" ? ocPvSplashHtml(arg) : kind === "window" ? ocPvWindowHtml(arg) : kind === "theme" ? ocPvThemeHtml(arg) : kind === "pixel" ? ocPvPixelHtml(arg) : ocPvFxHtml(arg);
    var panel = ocPvEnsurePanel();
    panel.innerHTML = '<div class="oc-pv-head"><span>' + usageEsc(title) + '</span>' + (tag ? '<span class="oc-pv-tag">' + usageEsc(tag) + '</span>' : '') + '</div>' + body;
    panel.setAttribute("data-show", "1");
  }
  function ocPvPosition(anchor) {
    var p = ocPvState.panel;
    if (!p) return;
    var pw = p.offsetWidth || 300, ph = p.offsetHeight || 220;
    var sec = anchor && anchor.closest ? anchor.closest(".settings-section") : null;
    var r = (sec || anchor || { getBoundingClientRect: function () { return { left: 16, top: 16 }; } }).getBoundingClientRect();
    var x = r.left - pw;
    if (x < 8) x = 8;
    var y = r.top + 6;
    if (y + ph > window.innerHeight - 8) y = window.innerHeight - ph - 8;
    if (y < 8) y = 8;
    p.style.left = Math.round(x) + "px";
    p.style.top = Math.round(y) + "px";
  }


  function ocPvFind(el) {
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.getAttribute && el.getAttribute("data-oc-preview")) return el;
      el = el.parentElement;
    }
    return null;
  }
  function ocPvShowFor(el) {
    var kind = el.getAttribute("data-oc-preview") || "";
    var arg = el.getAttribute("data-oc-preview-arg") || "";
    if (!kind) return;
    var key = kind + "|" + arg;
    var panel = ocPvEnsurePanel();
    ocPvState.target = el;
    if (ocPvState.key !== key || panel.getAttribute("data-show") !== "1") {
      ocPvState.key = key;
      ocPvRender(kind, arg);
    }
    panel.setAttribute("data-show", "1");
    ocPvPosition(el);
  }
  function setupAppearancePreview() {
    if (window.__ocPreviewInit) return;
    window.__ocPreviewInit = true;
    document.addEventListener("mouseover", function (e) {
      var el = ocPvFind(e.target);
      if (!el) return;
      var panel = ocPvState.panel;
      if (panel && panel.contains(e.target)) return;
      clearTimeout(ocPvState.hideTimer);
      var key = (el.getAttribute("data-oc-preview") || "") + "|" + (el.getAttribute("data-oc-preview-arg") || "");
      if (panel && panel.getAttribute("data-show") === "1" && ocPvState.key === key) return;
      clearTimeout(ocPvState.showTimer);
      ocPvState.showTimer = setTimeout(function () { ocPvShowFor(el); }, 55);
    });
    document.addEventListener("mouseout", function (e) {
      var el = ocPvFind(e.target);
      if (!el) return;
      var to = e.relatedTarget;
      if (to && (el.contains(to) || (ocPvState.panel && ocPvState.panel.contains(to)))) return;
      clearTimeout(ocPvState.showTimer);
      clearTimeout(ocPvState.hideTimer);
      ocPvState.hideTimer = setTimeout(function () { ocPvHide(); }, 160);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") ocPvHide();
    });
    window.addEventListener("scroll", function () {
      if (ocPvState.panel && ocPvState.panel.getAttribute("data-show") === "1" && ocPvState.target) ocPvPosition(ocPvState.target);
    }, true);
    window.addEventListener("resize", function () {
      if (ocPvState.panel && ocPvState.panel.getAttribute("data-show") === "1" && ocPvState.target) ocPvPosition(ocPvState.target);
    });
    try {
      if (HOST_OFFSCREEN && new URLSearchParams(location.search).get("ocPvCheck") === "1") {
        setTimeout(function () {
          try { var nav = document.querySelector("[data-oc-evolution-nav]"); if (nav && !document.getElementById("oc-evolution-page")) nav.click(); } catch (e0) {}
          setTimeout(function () {
            try {
              var probes = [["theme","codex"],["fx","lava"],["fx","glow"],["fx","motion"],["pixel","fisher"],["window","mac"],["splash","light"]];
              var res = [];
              for (var i = 0; i < probes.length; i++) {
                var el = document.querySelector('[data-oc-preview="' + probes[i][0] + '"][data-oc-preview-arg="' + probes[i][1] + '"]');
                if (!el) { res.push({ k: probes[i].join(":"), missing: true }); continue; }
                ocPvShowFor(el);
                var panel = document.getElementById("oc-preview-panel");
                res.push({ k: probes[i].join(":"), shown: !!(panel && panel.getAttribute("data-show") === "1"), len: panel ? panel.innerHTML.length : 0, text: panel ? panel.textContent.slice(0, 36) : "", svg: panel ? panel.querySelectorAll("svg").length : 0, blobs: panel ? panel.querySelectorAll(".oc-pv-blob").length : 0, img: panel ? panel.querySelectorAll("img").length : 0, pixelFrame: !!(panel && panel.querySelector(".oc-pv-pixel-frame")) });
              }
              state.previewCheck = res;
            } catch (e) { state.previewCheck = { error: String(e) }; }
          }, 900);
        }, 3000);
      }
    } catch (e) {}
  }
  function setupFxSetting() {
    setupScrollbarAutoHide();
    ensureFxStyle();
    applyFxPrefs();
    watchFxLavaLayer();
    try {
      var mq = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
      if (mq && mq.addEventListener) mq.addEventListener("change", function () { applyFxPrefs(); });
      else if (mq && mq.addListener) mq.addListener(function () { applyFxPrefs(); });
    } catch (e) {}
    try {
      var qs = new URLSearchParams(location.search);
      if (HOST_OFFSCREEN && qs.get("ocFxCheck") === "1") sessionStorage.setItem("oc.fxCheck", "1");
    } catch (e) {}
  }
  function buildPixelSection() {
    var section = document.createElement("section");
    section.className = "settings-section";
    section.id = "settings-evolution-pixel";
    var rows = [
      ["fisher", "set.pixel.fisher", "set.pixel.fisher.desc"],
      ["tank", "set.pixel.tank", "set.pixel.tank.desc"],
      ["cook", "set.pixel.cook", "set.pixel.cook.desc"],
      ["palm", "set.pixel.palm", "set.pixel.palm.desc"],
      ["critters", "set.pixel.critters", "set.pixel.critters.desc"],
      ["always", "set.pixel.always", "set.pixel.always.desc"]
    ];
    var prefs = pixelPrefs();
    var html = '<div class="settings-section__header"><h2 class="settings-section__heading">' + usageEsc(tr("set.pixel.head")) + '</h2></div>' +
      '<p class="settings-section__desc">' + usageEsc(tr("set.pixel.desc")) + '</p><div class="settings-group">';
    for (var i = 0; i < rows.length; i++) {
      var key = rows[i][0];
      var on = !!prefs[key];
      html += '<div class="settings-row settings-row--toggle" data-oc-preview="pixel" data-oc-preview-arg="' + key + '">' +
        '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr(rows[i][1])) + '</span>' +
        '<span class="settings-row__desc">' + usageEsc(tr(rows[i][2])) + '</span></div>' +
        '<div class="settings-row__control"><label class="settings-toggle"><input class="settings-toggle__input" type="checkbox" role="switch" aria-checked="' + (on ? "true" : "false") + '" aria-label="' + usageEsc(tr(rows[i][1])) + '" data-oc-pixel-toggle="' + key + '"' + (on ? " checked" : "") + '><span class="settings-toggle__control" aria-hidden="true"></span></label></div></div>';
    }
    html += '</div><div class="settings-group"><div class="settings-row">' +
      '<div class="settings-row__text"><span class="settings-row__title">' + usageEsc(tr("set.pixel.reset")) + '</span>' +
      '<span class="settings-row__desc">' + usageEsc(tr("set.pixel.reset.desc")) + '</span></div>' +
      '<div class="settings-row__control"><button type="button" class="btn btn--sm" data-oc-pixel-reset>' + usageEsc(tr("set.pixel.reset.btn")) + '</button></div></div></div>';
    section.innerHTML = html;
    section.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest ? event.target.closest("[data-oc-pixel-reset]") : null;
      if (!btn) return;
      event.preventDefault();
      try { localStorage.removeItem("oc.pixel"); } catch (e) {}
      pixelPrefsCache = null;
      syncPixelScene();
      syncPixelSection();
    });
    section.addEventListener("change", function (event) {
      var t = event.target;
      if (!t || !t.matches || !t.matches("[data-oc-pixel-toggle]")) return;
      var name = t.getAttribute("data-oc-pixel-toggle");
      if (!name) return;
      writePixelPref(name, !!t.checked);
      syncPixelScene();
      syncPixelSection();
    });
    return section;
  }
  function syncPixelSection() {
    var section = document.getElementById("settings-evolution-pixel");
    if (!section) return;
    var prefs = pixelPrefs();
    var inputs = section.querySelectorAll("[data-oc-pixel-toggle]");
    for (var i = 0; i < inputs.length; i++) {
      var k = inputs[i].getAttribute("data-oc-pixel-toggle");
      inputs[i].checked = !!prefs[k];
      inputs[i].setAttribute("aria-checked", prefs[k] ? "true" : "false");
    }
  }
  function setupPixelSetting() {
    try {
      var qs = new URLSearchParams(location.search);
      if (HOST_OFFSCREEN && qs.get("ocPixelCheck") === "1") sessionStorage.setItem("oc.pixelCheck", "1");
      if (HOST_OFFSCREEN && qs.get("ocPixelAlways") === "1") { writePixelPref("always", true); try { syncPixelScene(); } catch (e2) {} }
      if (HOST_OFFSCREEN && qs.get("ocPixelTrackCheck") === "1") {
        // 自检：挪动输入栏 60px → 桌宠应同步跟过去（偏移量不变）；把输入栏逻辑宽度
        // 改窄 → 像素倍率应按相对宽度下调。
        setTimeout(function () {
          try {
            var host = decorHost();
            var f = document.getElementById("oc-pixel-fisher");
            if (!host || !f) { state.pixelTrackCheck = { ok: false, reason: "no host or fisher" }; return; }
            var b = host.getBoundingClientRect(), fb = f.getBoundingClientRect();
            var offBefore = Math.round(b.right - fb.right);
            var scaleBefore = f.getAttribute("data-oc-fisher-scale");
            var moves0 = pixelTracker.moves;
            // 先量 450ms 内的自然漂移（欢迎页内容挂载会改布局），再施加 -60px 位移。
            setTimeout(function () {
              var h1 = host.getBoundingClientRect(), f1 = f.getBoundingClientRect();
              var driftHost = Math.round(h1.left - b.left), driftFisher = Math.round(f1.left - fb.left);
              // 不能改 transform：/new 的 draft 靠 CSS translateX(-50%) 居中，覆盖会挪错。
              // 用 margin-left 往左推 60px。
              host.style.marginLeft = "-60px";
              setTimeout(function () {
                var h2 = host.getBoundingClientRect(), f2 = f.getBoundingClientRect();
                var hostDelta = Math.round(h2.left - h1.left), fisherDelta = Math.round(f2.left - f1.left);
                var offAfter = Math.round(h2.right - f2.right);
                host.style.marginLeft = "";
                host.style.width = "520px";
                setTimeout(function () {
                  var f3 = document.getElementById("oc-pixel-fisher");
                  var scaleAfter = f3 ? f3.getAttribute("data-oc-fisher-scale") : null;
                  host.style.width = "";
                  state.pixelTrackCheck = {
                    ok: hostDelta <= -57 && hostDelta >= -63 && Math.abs(fisherDelta - hostDelta) <= 3,
                    driftHost: driftHost, driftFisher: driftFisher,
                    hostDelta: hostDelta, fisherDelta: fisherDelta,
                    offBefore: offBefore, offAfter: offAfter,
                    scaleBefore: scaleBefore, scaleAfter: scaleAfter,
                    scaleShrunk: Number(scaleAfter) < Number(scaleBefore),
                    moves: pixelTracker.moves - moves0,
                    connected: host.isConnected,
                    dbg: {
                      cls: String(host.className || ""),
                      w0: Math.round(b.width), w1: Math.round(h1.width), w2: Math.round(h2.width),
                      r0: [Math.round(b.left), Math.round(b.right)],
                      r1: [Math.round(h1.left), Math.round(h1.right)],
                      r2: [Math.round(h2.left), Math.round(h2.right)],
                      f0: [Math.round(fb.left), Math.round(fb.right)],
                      f1: [Math.round(f1.left), Math.round(f1.right)],
                      f2: [Math.round(f2.left), Math.round(f2.right)],
                      styleAfter: host.getAttribute("style") || ""
                    }
                  };
                }, 500);
              }, 450);
            }, 450);
          } catch (e) { state.pixelTrackCheck = { error: String(e) }; }
        }, 4600);
      }
      // Self-check: Control UI can keep collapsed 64px composer shells in the
      // footer (DOM order flips during route transitions). A tiny clone appended
      // after the real composer must not pull the scene onto itself (that would
      // collapse scale to 1 and pin the sprites to the bottom-left).
      if (HOST_OFFSCREEN && (TEST_PIXEL_PICK || qs.get("ocPixelPickCheck") === "1")) {
        setTimeout(function () {
          try {
            var foot = document.querySelector(".chat-footer") || document.body;
            var f = document.getElementById("oc-pixel-fisher");
            if (!f) { state.pixelPickCheck = { ok: false, reason: "no fisher" }; return; }
            var r0 = f.getBoundingClientRect();
            var s0 = f.getAttribute("data-oc-fisher-scale");
            var fake = document.createElement("div");
            fake.className = "agent-chat__composer-shell";
            fake.style.cssText = "position:absolute;left:0;bottom:0;width:64px;height:88px;";
            foot.appendChild(fake);
            setTimeout(function () {
              var r1 = f.getBoundingClientRect();
              var s1 = f.getAttribute("data-oc-fisher-scale");
              var stillThere = document.body.contains(fake);
              fake.remove();
              state.pixelPickCheck = {
                ok: stillThere && Math.abs(r1.left - r0.left) < 2 && s1 === s0 && Number(s1) > 1,
                left0: Math.round(r0.left), left1: Math.round(r1.left), s0: s0, s1: s1
              };
            }, 600);
          } catch (e) { state.pixelPickCheck = { ok: false, error: String(e) }; }
        }, 3800);
      }
      if (HOST_OFFSCREEN && qs.get("ocPixelMenuCheck") === "1") {
        setTimeout(function () {
          try {
            var inp = anchorEl("composerInput");
            var tank = document.getElementById("oc-pixel-tank");
            if (!inp || !tank) { state.pixelMenuCheck = { ok: false, reason: "no host or tank" }; return; }
            var m = document.createElement("div");
            m.className = "slash-menu";
            inp.appendChild(m);
            var hiddenV = getComputedStyle(tank).visibility;
            m.remove();
            var shownV = getComputedStyle(tank).visibility;
            state.pixelMenuCheck = { hidden: hiddenV, shown: shownV, ok: hiddenV === "hidden" && shownV === "visible" };
          } catch (e) { state.pixelMenuCheck = { error: String(e) }; }
        }, 3000);
      }
    } catch (e) {}
  }
  var COOK_W = 22, COOK_H = 16;
  var cookState = { mounted: false, rect: null, scale: 0 };
  window.__OC_EVOLUTION_COOK_STATE__ = cookState;
  var TANK_FISH_SIZE = { blue: [14,10], orange: [14,10], clown: [14,10], gold: [13,8], green: [14,7], puffer: [13,9], purple: [13,8], red: [14,8], yellow: [13,8], neon: [12,5], silver: [14,4], black: [13,8], flying: [14,8], eel: [15,6], koi: [14,8] };
  var TANK_FISH_KINDS = ["blue", "orange", "clown", "gold", "green", "puffer", "purple", "red", "yellow", "neon", "silver", "black", "flying", "eel", "koi"];
  var PET_SIZE = { crab: [15,7], lobster: [15,8], shrimp: [9,5] };
  var tankState = { mounted: false, rect: null, fish: [], rim: "cork", scale: 0, fishScale: 0, catches: 0, critters: [] };
  window.__OC_EVOLUTION_TANK_STATE__ = tankState;
  var tankTimer = null, tankCatchTimer = null, tankCatching = false, tankWater = null;
  var tankSwim = { raf: null, last: 0, agents: [] };

  function ensureTankStyle() {
    if (document.getElementById("oc-tank-style")) return;
    var st = document.createElement("style");
    st.id = "oc-tank-style";
    st.textContent = [
      "#oc-pixel-tank{position:fixed;left:0;top:0;z-index:2147481999;background-repeat:no-repeat;background-size:100% 100%;image-rendering:pixelated;cursor:pointer}",
      "#oc-pixel-tank .oc-tank-water{position:absolute;overflow:hidden;pointer-events:none}",
      "#oc-pixel-tank .oc-tank-fish,#oc-pixel-tank .oc-tank-critter{position:absolute;left:0;top:0;background-repeat:no-repeat;image-rendering:pixelated;will-change:transform;pointer-events:none}",

      "html[data-oc-anim=paused] :is(#oc-pixel-fisher,#oc-pixel-tank *, #oc-pixel-cook *, #oc-fish-water,#oc-fish-float,.oc-steam){animation-play-state:paused !important}",
      "#oc-tank-catch-fish{position:fixed;left:0;top:0;z-index:2147482002;pointer-events:none;background-repeat:no-repeat;image-rendering:pixelated;will-change:transform}",
      ".oc-tank-splash{position:fixed;border-radius:50%;background:#e9f6ff;pointer-events:none;z-index:2147482003}",
      "#oc-fish-line{position:fixed;z-index:2147482000;background:#5a6470;pointer-events:none}",
      "#oc-fish-water{position:fixed;z-index:2147482000;pointer-events:none;background-repeat:no-repeat;image-rendering:pixelated;animation:ocFishWave 1.1s steps(2) infinite}",
      "@keyframes ocFishWave{from{background-position:0 0}to{background-position:var(--oc-wave-shift,-32px) 0}}",
      "#oc-fish-float{position:fixed;z-index:2147482001;background-repeat:no-repeat;image-rendering:pixelated;pointer-events:none;animation:ocFloatBob 1.2s steps(2) infinite alternate}",
      "#oc-fish-float.oc-bite{animation:ocFloatBite .12s steps(2) infinite}",
      "@keyframes ocFloatBob{from{transform:translateY(0)}to{transform:translateY(-2px)}}",
      "@keyframes ocFloatBite{0%{transform:translateY(2px) translateX(-1px)}50%{transform:translateY(4px) translateX(1px)}100%{transform:translateY(2px) translateX(-1px)}}",
      ".oc-fly-fish{position:fixed;left:0;top:0;z-index:2147482002;pointer-events:none;background-repeat:no-repeat;image-rendering:pixelated;will-change:transform}",
      "#oc-pixel-cook .oc-pan-fish{position:absolute;background-repeat:no-repeat;image-rendering:pixelated;pointer-events:none;will-change:transform}",
      ".oc-steam{position:fixed;background:#ffffff;border-radius:50%;z-index:2147482004;pointer-events:none}"
    ].join("\n");
    (document.head || document.documentElement).appendChild(st);
  }

  function tankFishStore() {
    try {
      var raw = localStorage.getItem("oc.tank.fish.v2");
      var arr = raw ? JSON.parse(raw) : null;
      if (arr && arr.length) {
        var out = arr.filter(function (k) { return !!TANK_FISH_SIZE[k]; });
        if (out.length) return out;
      }
    } catch (e) {}
    return [];
  }
  function tankFishSave() {
    try { localStorage.setItem("oc.tank.fish.v2", JSON.stringify(tankState.fish)); } catch (e) {}
  }

  function tankSnapshot() {
    var el = document.getElementById("oc-pixel-tank");
    if (!el) return { mounted: false };
    var fishEls = el.querySelectorAll(".oc-tank-fish");
    var first = fishEls.length ? fishEls[0] : null;
    var anim = null;
    try { if (first) { var cs = getComputedStyle(first); anim = { name: cs.animationName, dur: cs.animationDuration, bg: cs.backgroundImage.slice(0, 30) }; } } catch (e) {}
    return {
      mounted: true, rim: tankState.rim, scale: tankState.scale, fishScale: tankState.fishScale,
      rect: tankState.rect, fish: tankState.fish.slice(), catches: tankState.catches,
      fishEls: fishEls.length, critters: tankState.critters.slice(),
      agents: tankSwim.agents.length,
      sample: tankSwim.agents.slice(0, 4).map(function (a) { return { k: a.kind, x: Math.round(a.x), y: Math.round(a.y), vx: Math.round(a.vx * 10) / 10, dir: a.dir, critter: !!a.critter }; }),
      fishAnim: anim
    };
  }

  function tankWaterSize() {
    var s = tankState.scale || 5;
    return { w: (TANK_W - 2) * s, h: 10 * s };
  }

  function refreshAgentBounds() {
    var s = tankState.scale || 5, fs = tankState.fishScale || 3;
    var ws = tankWaterSize();
    for (var i = 0; i < tankSwim.agents.length; i++) {
      var a = tankSwim.agents[i];
      if (!a.el || !a.el.isConnected) { tankSwim.agents.splice(i--, 1); continue; }
      a.w = a.nat[0] * fs;
      a.h = a.nat[1] * fs;
      a.el.style.width = a.w + "px";
      a.el.style.height = a.h + "px";
      if (a.critter) {
        a.maxX = Math.max(1, TANK_W * s - a.w - 2 * s);
        a.y = TANK_H * s - a.h - 2 * s;
      } else {
        a.maxX = Math.max(1, ws.w - a.w);
        a.maxY = Math.max(1, ws.h - a.h);
        if (a.y > a.maxY) a.y = a.maxY;
      }
      if (a.x > a.maxX) a.x = a.maxX;
      if (a.x < 0) a.x = 0;
    }
  }

  function makeAgent(el, kind, nat, critter) {
    var ws = tankWaterSize();
    var a = {
      el: el, kind: kind, nat: nat, critter: !!critter, w: 0, h: 0,
      x: 0, y: 0, vx: 0, vy: 0, dir: 1, speed: 10, nextAt: 0, phase: Math.random() * 6.28,
      maxX: 1, maxY: 1, targetX: 0, targetY: 0
    };
    if (critter) {
      a.speed = 3 + Math.random() * 5;
      a.x = Math.random() * 40;
    } else {
      a.speed = 8 + Math.random() * 16;
      a.x = Math.random() * Math.max(1, ws.w - nat[0] * (tankState.fishScale || 3));
      a.y = Math.random() * Math.max(1, ws.h - nat[1] * (tankState.fishScale || 3));
      a.targetX = a.x; a.targetY = a.y;
      a.dir = Math.random() < 0.5 ? 1 : -1;
    }
    tankSwim.agents.push(a);
    refreshAgentBounds();
    return a;
  }

  // One low-rate JS ticker drives all pixel sprite frames (fisher idle, fish wag,
  // cook flame) instead of infinite CSS animations, so the WebView compositor
  // stays idle (no 240Hz tick) when nothing on the page changes.
  var spriteTicker = null;
  function spriteTick(now) {
    if (document.hidden) return;
    var any = false;
    var f = document.getElementById("oc-pixel-fisher");
    if (f && fisherState.frameW) {
      any = true;
      var frame = Math.floor(now / 330) % 12;
      if (fisherState.frame !== frame) { fisherState.frame = frame; f.style.backgroundPosition = (-fisherState.frameW * frame) + "px 0"; }
    }
    var tankEl = document.getElementById("oc-pixel-tank");
    if (tankEl && tankWater) {
      var kids = tankWater.children;
      for (var i = 0; i < kids.length; i++) {
        var fe = kids[i];
        if (!fe.classList || !fe.classList.contains("oc-tank-fish") || !fe.__ocWagDur || !fe.__ocStripW) continue;
        any = true;
        var fw = fe.__ocStripW / 3;
        var seq = (((now / 1000) + fe.__ocWagPhase) % fe.__ocWagDur) / (fe.__ocWagDur / 3);
        var fi = Math.floor(seq) % 3;
        if (fe.__ocWagFrame !== fi) { fe.__ocWagFrame = fi; fe.style.backgroundPosition = (-fw * fi) + "px 0"; }
      }
    }
    var fl = document.querySelector("#oc-pixel-cook .oc-cook-flame");
    if (fl && fl.__ocStripW) {
      any = true;
      var f2 = Math.floor(now / 150) % 3;
      if (fl.__ocFlameFrame !== f2) { fl.__ocFlameFrame = f2; fl.style.backgroundPosition = (-(fl.__ocStripW / 3) * f2) + "px 0"; }
    }
    if (!any) {
      if (spriteTicker) { clearInterval(spriteTicker); spriteTicker = null; }
    }
  }
  function startSpriteTicker() {
    if (spriteTicker || document.hidden) return;
    spriteTicker = setInterval(function () { try { spriteTick(performance.now()); } catch (e) {} }, 110);
  }
  var TANK_SWIM_FRAME_MS = 50; // pixel art: ~20fps is plenty and 3x cheaper than 60fps
  function tankSwimTick(now) {
    if (!tankState.mounted || document.hidden) { tankSwim.raf = null; return; }
    if (tankSwim.last && now - tankSwim.last < TANK_SWIM_FRAME_MS) { tankSwim.raf = requestAnimationFrame(tankSwimTick); return; }
    var last = tankSwim.last || now;
    var dt = Math.min(0.12, (now - last) / 1000);
    tankSwim.last = now;
    var s = tankState.scale || 5;
    var t = now / 1000;
    for (var i = 0; i < tankSwim.agents.length; i++) {
      var a = tankSwim.agents[i];
      if (!a.el || !a.el.isConnected) { tankSwim.agents.splice(i--, 1); continue; }
      if (a.critter) {
        if (now >= a.nextAt) {
          a.targetX = Math.random() * Math.max(1, a.maxX);
          a.nextAt = now + 2500 + Math.random() * 5000;
        }
        var cdx = a.targetX - a.x;
        var cwant = Math.abs(cdx) < 1.5 ? 0 : (cdx > 0 ? 1 : -1) * a.speed;
        a.vx += (cwant - a.vx) * Math.min(1, dt * 3);
        a.x += a.vx * dt;
        if (a.x < 0) { a.x = 0; a.vx = Math.abs(a.vx); }
        if (a.x > a.maxX) { a.x = a.maxX; a.vx = -Math.abs(a.vx); }
        if (Math.abs(a.vx) > 0.3) a.dir = a.vx > 0 ? 1 : -1;
        var bobC = Math.sin(t * 2.4 + a.phase) * s * 0.2;
        var tc = "translate3d(" + Math.round(a.x) + "px," + Math.round(a.y + bobC) + "px,0) scaleX(" + a.dir + ")";
        if (a.lastT !== tc) { a.lastT = tc; a.el.style.transform = tc; }
        continue;
      }
      if (now >= a.nextAt) {
        a.targetX = Math.random() * Math.max(1, a.maxX);
        a.targetY = Math.random() * Math.max(1, a.maxY);
        a.nextAt = now + 1600 + Math.random() * 3400;
        a.speed = 7 + Math.random() * 16;
      }
      var tx = a.targetX, ty = a.targetY;
      var dx = tx - a.x, dy = ty - a.y;
      var dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      var wantVx = (dx / dist) * a.speed;
      var wantVy = (dy / dist) * a.speed * 0.45;
      a.vx += (wantVx - a.vx) * Math.min(1, dt * 2.4);
      a.vy += (wantVy - a.vy) * Math.min(1, dt * 2.4);
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      if (a.x <= 0) { a.x = 0; a.vx = Math.abs(a.vx); a.targetX = Math.random() * Math.max(1, a.maxX); }
      if (a.x >= a.maxX) { a.x = a.maxX; a.vx = -Math.abs(a.vx); a.targetX = Math.random() * Math.max(1, a.maxX); }
      if (a.y <= 0) { a.y = 0; a.vy = Math.abs(a.vy); a.targetY = Math.random() * Math.max(1, a.maxY); }
      if (a.y >= a.maxY) { a.y = a.maxY; a.vy = -Math.abs(a.vy); a.targetY = Math.random() * Math.max(1, a.maxY); }
      if (Math.abs(a.vx) > 1.0) a.dir = a.vx > 0 ? 1 : -1;
      var tf = "translate3d(" + Math.round(a.x) + "px," + Math.round(a.y) + "px,0) scaleX(" + a.dir + ")";
      if (a.lastT !== tf) { a.lastT = tf; a.el.style.transform = tf; }
    }
    tankSwim.raf = requestAnimationFrame(tankSwimTick);
  }

  function startTankSwim() {
    if (tankSwim.raf || document.hidden) return;
    tankSwim.last = 0;
    tankSwim.raf = requestAnimationFrame(tankSwimTick);
  }

  function pickTankScale() {
    if (TANK_SCALE > 0) return Math.max(2, Math.min(8, Math.round(TANK_SCALE)));
    return Math.max(1, Math.min(8, Math.round(decorScale() * TANK_SCALE_RATIO)));
  }

  function positionTank() {
    var el = document.getElementById("oc-pixel-tank");
    if (!el) return;
    var a = fisherAnchorEl();
    if (!a) { el.style.display = "none"; tankState.mounted = false; return; }
    var r = a.getBoundingClientRect();
    if (!r.width || !r.height) { el.style.display = "none"; return; }
    var scale = parseInt(el.getAttribute("data-oc-tank-scale") || "5", 10) || 5;
    var fs = Math.max(1, Math.round(scale * TANK_FISH_SCALE));
    var w = TANK_W * scale, h = TANK_H * scale;
    var fLeft = Math.round(r.right - 8 * scale - FISHER_SHIFT);
    var left = Math.round(fLeft - 8 - w);
    var top = Math.round(r.top - h);
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, top);
    el.style.display = "block";
    el.style.left = left + "px";
    el.style.top = top + "px";
    tankState.mounted = true;
    tankState.scale = scale;
    tankState.fishScale = fs;
    tankState.rect = {
      left: left, top: top, w: w, h: h,
      boxLeft: Math.round(r.left), boxRight: Math.round(r.right),
      boxTop: Math.round(r.top), boxW: Math.round(r.width), boxH: Math.round(r.height)
    };
    tankWater.style.left = scale + "px";
    tankWater.style.top = (3 * scale) + "px";
    tankWater.style.width = ((TANK_W - 2) * scale) + "px";
    tankWater.style.height = (10 * scale) + "px";
    var kids = tankWater.children;
    for (var i = 0; i < kids.length; i++) {
      var f = kids[i];
      var k = f.getAttribute("data-kind");
      var sz = TANK_FISH_SIZE[k] || [14, 10];
      var fw = sz[0] * fs, fh = sz[1] * fs;
      f.style.width = fw + "px";
      f.style.height = fh + "px";
      var stripW = fw * 3;
      f.style.backgroundSize = stripW + "px " + fh + "px";
      f.style.setProperty("--oc-wag", (-stripW) + "px");
      f.__ocStripW = stripW;
    }
    var crit = el.querySelectorAll(".oc-tank-critter");
    for (var j = 0; j < crit.length; j++) {
      var p = crit[j], pk = p.getAttribute("data-pet");
      var psz = PET_SIZE[pk] || [15, 7];
      var pw = psz[0] * fs, ph = psz[1] * fs;
      p.style.width = pw + "px";
      p.style.height = ph + "px";
      p.style.backgroundSize = pw + "px " + ph + "px";
    }
    refreshAgentBounds();
    startTankSwim();
  }

  function addTankFish(kind) {
    if (!tankWater) return;
    if (!TANK_FISH_SIZE[kind]) kind = TANK_FISH_KINDS[Math.floor(Math.random() * TANK_FISH_KINDS.length)];
    while (tankWater.children.length >= 8) tankWater.removeChild(tankWater.firstChild);
    var f = document.createElement("div");
    f.className = "oc-tank-fish";
    f.setAttribute("data-kind", kind);
    f.style.backgroundImage = 'url("' + (TANK_ART.fishStrip[kind] || TANK_ART.fish[kind]) + '")';
    f.__ocWagDur = 0.5 + Math.random() * 0.4;
    f.__ocWagPhase = Math.random() * 0.6;
    f.__ocWagFrame = -1;
    tankWater.appendChild(f);
    makeAgent(f, kind, TANK_FISH_SIZE[kind] || [14, 10], false);
    positionTank();
    tankState.fish = Array.prototype.map.call(tankWater.children, function (c) { return c.getAttribute("data-kind"); });
    tankFishSave();
  }

  function addTankCritter(kind) {
    var el = document.getElementById("oc-pixel-tank");
    if (!el || !pixelOn("critters")) return;
    if (el.querySelector('.oc-tank-critter[data-pet="' + kind + '"]')) return;
    var d = document.createElement("div");
    d.className = "oc-tank-critter";
    d.setAttribute("data-pet", kind);
    d.style.backgroundImage = 'url("' + TANK_ART.pet[kind] + '")';
    el.appendChild(d);
    makeAgent(d, kind, PET_SIZE[kind] || [15, 7], true);
    positionTank();
    tankState.critters = Array.prototype.map.call(el.querySelectorAll(".oc-tank-critter"), function (c) { return c.getAttribute("data-pet"); });
  }

  function tankSplash(x, y, scale) {
    for (var i = 0; i < 6; i++) {
      var d = document.createElement("div");
      d.className = "oc-tank-splash";
      var sz = Math.max(2, Math.round(scale * (i % 2 ? 0.8 : 1.2)));
      d.style.width = sz + "px";
      d.style.height = sz + "px";
      d.style.left = (x - sz / 2) + "px";
      d.style.top = (y - sz / 2) + "px";
      document.body.appendChild(d);
      (function (el, dx, dy, dur) {
        try {
          var anim = el.animate([
            { transform: "translate(0,0) scale(1)", opacity: 1 },
            { transform: "translate(" + dx + "px," + dy + "px) scale(.7)", opacity: 0 }
          ], { duration: dur, easing: "ease-out", fill: "forwards" });
          anim.onfinish = function () { try { el.remove(); } catch (e) {} };
        } catch (e) { setTimeout(function () { try { el.remove(); } catch (e2) {} }, 420); }
      })(d, Math.round(scale * (i - 2.5) * 2.2), -Math.round(scale * (2 + (i % 3))), 380 + i * 40);
    }
  }

  function runTankCatch(kind) {
    if (!tankState.mounted || tankCatching) return false;
    var fEl = document.getElementById("oc-pixel-fisher");
    var fr = fisherState.rect, tr = tankState.rect;
    if (!fEl || !fr || !tr) return false;
    tankCatching = true;
    var scale = tankState.scale || 5;
    var sx = fr.left + 18 * scale, sy = fr.top + 3 * scale;
    var ex = tr.left + tr.w * 0.5, ey = tr.top + 2 * scale;
    try {
      fEl.animate([
        { transform: "translateY(0px)" },
        { transform: "translateY(-" + (2 * scale) + "px)" },
        { transform: "translateY(0px)" }
      ], { duration: 420, easing: "ease-out" });
    } catch (e) {}
    var mw = 7 * scale, mh = 5 * scale;
    var fly = document.createElement("div");
    fly.id = "oc-tank-catch-fish";
    fly.style.width = mw + "px";
    fly.style.height = mh + "px";
    fly.style.backgroundImage = 'url("' + TANK_ART.mini + '")';
    fly.style.backgroundSize = mw + "px " + mh + "px";
    document.body.appendChild(fly);
    var frames = [];
    var N = 14;
    for (var i = 0; i <= N; i++) {
      var u = i / N;
      var x = sx + (ex - sx) * u;
      var y = sy + (ey - sy) * u - 4 * (3 * scale) * u * (1 - u);
      var rot = -40 + 80 * u;
      frames.push({ transform: "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) rotate(" + rot.toFixed(1) + "deg) scaleX(" + (u > 0.6 ? -1 : 1) + ")" });
    }
    var done = function () {
      try { fly.remove(); } catch (e) {}
      tankSplash(ex, ey, scale);
      var pick = (kind && TANK_FISH_SIZE[kind]) ? kind : TANK_FISH_KINDS[Math.floor(Math.random() * TANK_FISH_KINDS.length)];
      addTankFish(pick);
      tankState.catches = (tankState.catches || 0) + 1;
      tankCatching = false;
    };
    try {
      var anim = fly.animate(frames, { duration: 980, easing: "linear", fill: "forwards" });
      anim.onfinish = done;
    } catch (e) { done(); }
    return true;
  }


  function ensureCookStyle() {
    if (document.getElementById("oc-cook-style")) return;
    var st = document.createElement("style");
    st.id = "oc-cook-style";
    st.textContent = [
      "#oc-pixel-cook{position:fixed;left:0;top:0;z-index:2147481997;pointer-events:auto;cursor:pointer;background-repeat:no-repeat;background-size:100% 100%;image-rendering:pixelated}",
      "#oc-pixel-cook .oc-cook-flame{position:absolute;background-repeat:no-repeat;image-rendering:pixelated}"
    ].join("\n");
    (document.head || document.documentElement).appendChild(st);
  }

  function cookSnapshot() {
    var el = document.getElementById("oc-pixel-cook");
    if (!el) return { mounted: false };
    var f = el.querySelector(".oc-cook-flame");
    var anim = null;
    try { if (f) { var cs = getComputedStyle(f); anim = { name: cs.animationName, dur: cs.animationDuration }; } } catch (e) {}
    return { mounted: true, scale: cookState.scale, rect: cookState.rect, flame: anim };
  }

  function positionCook() {
    var el = document.getElementById("oc-pixel-cook");
    if (!el) return;
    var a = fisherAnchorEl();
    if (!a) { el.style.display = "none"; cookState.mounted = false; return; }
    var r = a.getBoundingClientRect();
    if (!r.width || !r.height) { el.style.display = "none"; return; }
    var scale = parseInt(el.getAttribute("data-oc-cook-scale") || "3", 10) || 3;
    var w = COOK_W * scale, h = COOK_H * scale;
    // 贴在鱼缸左侧
    var tankEl = document.getElementById("oc-pixel-tank");
    var tankLeft = tankEl ? (tankState.rect ? tankState.rect.left : r.right) : r.right;
    var left = Math.round(tankLeft - 8 - w);
    var top = Math.round(r.top - h);
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, top);
    el.style.display = "block";
    el.style.left = left + "px";
    el.style.top = top + "px";
    cookState.mounted = true;
    cookState.scale = scale;
    cookState.rect = { left: left, top: top, w: w, h: h, boxTop: Math.round(r.top), boxLeft: Math.round(r.left), boxRight: Math.round(r.right) };
    var fl = el.querySelector(".oc-cook-flame");
    if (fl) {
      var fw = 9 * scale, fh = 4 * scale;
      fl.style.width = fw + "px";
      fl.style.height = fh + "px";
      fl.style.backgroundSize = (fw * 3) + "px " + fh + "px";
      fl.style.left = Math.round(4.5 * scale) + "px";
      fl.style.top = Math.round(4.2 * scale) + "px";
      fl.style.setProperty("--oc-flame-shift", (-fw * 3) + "px");
      fl.__ocStripW = fw * 3;
      fl.__ocFlameFrame = -1;
    }
  }


  function palmSnapshot() {
    var el = document.getElementById("oc-pixel-palm");
    if (!el) return { mounted: false };
    return { mounted: true, scale: palmState.scale, rect: palmState.rect };
  }
  function positionPalm() {
    var el = document.getElementById("oc-pixel-palm");
    if (!el) return;
    var a = fisherAnchorEl();
    if (!a) { el.style.display = "none"; palmState.mounted = false; return; }
    var r = a.getBoundingClientRect();
    if (!r.width || !r.height) { el.style.display = "none"; return; }
    var scale = parseInt(el.getAttribute("data-oc-palm-scale") || "3", 10) || 3;
    var w = PALM_W * scale, h = PALM_H * scale;
    // 收进输入框上部以内（避开左上圆角外沿）
    var left = Math.round(r.left + 10 * scale);
    var top = Math.round(r.top - h);
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, top);
    el.style.display = "block";
    el.style.left = left + "px";
    el.style.top = top + "px";
    palmState.mounted = true;
    palmState.scale = scale;
    palmState.rect = { left: left, top: top, w: w, h: h, boxLeft: Math.round(r.left), boxTop: Math.round(r.top) };
  }
  function ensurePalm() {
    var onPage = !!decorHost();
    syncPixelHostAttr();
    var el = document.getElementById("oc-pixel-palm");
    if (!pixelOn("palm") || !onPage) {
      if (el) el.remove();
      palmState.mounted = false;
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-pixel-palm";
      el.setAttribute("aria-hidden", "true");
      el.style.backgroundImage = 'url("' + TANK_ART.palm + '")';
      document.body.appendChild(el);
    }
    var scale = decorScale();
    el.style.width = (PALM_W * scale) + "px";
    el.style.height = (PALM_H * scale) + "px";
    el.setAttribute("data-oc-palm-scale", String(scale));
    positionPalm();
  }

  function ensureCook() {
    var onPage = !!decorHost();
    syncPixelHostAttr();
    var el = document.getElementById("oc-pixel-cook");
    if (!pixelOn("cook") || !onPage) {
      if (el) el.remove();
      cookState.mounted = false;
      return;
    }
    ensureCookStyle();
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-pixel-cook";
      el.setAttribute("aria-hidden", "true");
      el.style.backgroundImage = 'url("' + TANK_ART.cook + '")';
      el.title = "Pan — click to cook";
      el.addEventListener("click", function () { onCookClick(); });
      var fl = document.createElement("div");
      fl.className = "oc-cook-flame";
      fl.style.backgroundImage = 'url("' + TANK_ART.flame13 + '")';
      el.appendChild(fl);
      document.body.appendChild(el);
    }
    startSpriteTicker();
    var scale = decorCookScale(decorScale());
    el.style.width = (COOK_W * scale) + "px";
    el.style.height = (COOK_H * scale) + "px";
    el.setAttribute("data-oc-cook-scale", String(scale));
    positionCook();
  }

  function ensureTank() {
    var onPage = !!decorHost();
    syncPixelHostAttr();
    var el = document.getElementById("oc-pixel-tank");
    if (!pixelOn("tank") || !onPage) {
      if (el) el.remove();
      tankState.mounted = false;
      if (tankTimer) { clearInterval(tankTimer); tankTimer = null; }
      if (tankSwim.raf) { cancelAnimationFrame(tankSwim.raf); tankSwim.raf = null; }
      tankSwim.agents = [];
      return;
    }
    ensureTankStyle();
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-pixel-tank";
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", "Fish tank");
      el.title = "Fish tank — click to fish";
      el.addEventListener("click", function () { onTankClick(); });
      var water = document.createElement("div");
      water.className = "oc-tank-water";
      el.appendChild(water);
      document.body.appendChild(el);
      tankSwim.agents = [];
    }
    tankWater = el.querySelector(".oc-tank-water");
    var rim = TANK_RIM === "white" ? "white" : "cork";
    tankState.rim = rim;
    var scale = pickTankScale();
    el.style.width = (TANK_W * scale) + "px";
    el.style.height = (TANK_H * scale) + "px";
    el.style.backgroundImage = 'url("' + TANK_ART["tank_" + rim] + '")';
    el.setAttribute("data-oc-tank-scale", String(scale));
    el.setAttribute("data-oc-tank-rim", rim);
    if (!tankWater.children.length) {
      var stored = tankFishStore();
      for (var i = 0; i < stored.length; i++) addTankFish(stored[i]);
    }
    if (pixelOn("critters")) {
      addTankCritter("crab");
      addTankCritter("lobster");
      addTankCritter("shrimp");
    }
    tankState.fish = Array.prototype.map.call(tankWater.children, function (c) { return c.getAttribute("data-kind"); });
    positionTank();

    if (TANK_INTERVAL > 0 && !tankCatchTimer) {
      tankCatchTimer = setInterval(function () {
        if (!document.hidden && tankState.mounted) runTankCatch();
      }, TANK_INTERVAL * 1000);
    }
  }


  // ===== W7-056 互动钓鱼 & 烹饪 =====
  var gameState = { fish: "idle", biteTimer: null, escapeTimer: null };
  var cookGame = { state: "empty", kind: "", clicksLeft: 0, fishEl: null };

  function gameSnapshot() {
    return { fish: gameState.fish, cook: cookGame.state, clicksLeft: cookGame.clicksLeft, panFish: !!cookGame.fishEl };
  }

  function rodTipPoint() {
    var fr = fisherState.rect;
    var s = fisherState.scale || 3;
    if (!fr) return null;
    return { x: fr.left + 19 * s, y: fr.top + 2 * s, s: s };
  }
  function floatAnchor() {
    var t = rodTipPoint();
    if (!t) return null;
    return { x: t.x - 1 * t.s, y: t.y + 15 * t.s, s: t.s };
  }
  function clearCastArtifacts() {
    var l = document.getElementById("oc-fish-line"), f = document.getElementById("oc-fish-float");
    if (l) l.remove();
    if (f) f.remove();
  }
  function clearWaterArtifacts() {
    var w = document.getElementById("oc-fish-water");
    if (w) w.remove();
  }
  function drawCastLine() {
    clearCastArtifacts();
    var t = rodTipPoint(), a = floatAnchor();
    if (!t || !a) return;
    var s = t.s;
    var line = document.createElement("div");
    line.id = "oc-fish-line";
    line.style.left = Math.round(t.x) + "px";
    line.style.top = Math.round(t.y) + "px";
    line.style.width = Math.max(1, Math.round(s / 2)) + "px";
    line.style.height = Math.max(2, Math.round(a.y - t.y)) + "px";
    document.body.appendChild(line);
    // 水面波纹
    var wv = document.createElement("div");
    wv.id = "oc-fish-water";
    var ww = 16 * s, wh = 3 * s;
    wv.style.width = ww + "px";
    wv.style.height = wh + "px";
    wv.style.backgroundImage = 'url("' + TANK_ART.water + '")';
    wv.style.backgroundSize = (ww * 2) + "px " + wh + "px";
    wv.style.left = Math.round(a.x - ww / 2) + "px";
    wv.style.top = Math.round(a.y + 1 * s) + "px";
    wv.style.setProperty("--oc-wave-shift", (-ww * 2) + "px");
    document.body.appendChild(wv);
    // 小浮标 + 钩
    var fl = document.createElement("div");
    fl.id = "oc-fish-float";
    var fw = 3 * s, fh = 4 * s;
    fl.style.width = fw + "px";
    fl.style.height = fh + "px";
    fl.style.backgroundImage = 'url("' + TANK_ART.floatSmall + '")';
    fl.style.backgroundSize = fw + "px " + fh + "px";
    fl.style.left = Math.round(a.x - fw / 2) + "px";
    fl.style.top = Math.round(a.y - fh / 2) + "px";
    document.body.appendChild(fl);
  }
  function fisherJerk(scale, dur) {
    var f = document.getElementById("oc-pixel-fisher");
    if (!f) return;
    try {
      f.animate([
        { transform: "translateY(0px)" },
        { transform: "translateY(-" + Math.round(2 * scale) + "px)" },
        { transform: "translateY(0px)" }
      ], { duration: dur || 300, easing: "ease-out" });
    } catch (e) {}
  }
  function cancelCast() {
    if (gameState.biteTimer) { clearTimeout(gameState.biteTimer); gameState.biteTimer = null; }
    if (gameState.escapeTimer) { clearTimeout(gameState.escapeTimer); gameState.escapeTimer = null; }
    gameState.fish = "idle";
    clearCastArtifacts();
    clearWaterArtifacts();
  }
  function startCast() {
    gameState.fish = "cast";
    drawCastLine();
    fisherJerk(fisherState.scale || 3, 280);
    var delay = 1500 + Math.random() * 2200;
    gameState.biteTimer = setTimeout(function () {
      gameState.biteTimer = null;
      if (gameState.fish !== "cast") return;
      gameState.fish = "bite";
      var fl = document.getElementById("oc-fish-float");
      if (fl) fl.classList.add("oc-bite");
      gameState.escapeTimer = setTimeout(function () {
        gameState.escapeTimer = null;
        if (gameState.fish === "bite") cancelCast();
      }, 6000);
    }, delay);
  }
  function onFisherClick() {
    if (!fisherState.mounted) return;
    if (gameState.fish === "idle") startCast();
    else if (gameState.fish === "bite") reelIn();
    else if (gameState.fish === "cast") cancelCast();
  }
  function reelIn() {
    if (gameState.fish !== "bite") return;
    if (gameState.biteTimer) { clearTimeout(gameState.biteTimer); gameState.biteTimer = null; }
    if (gameState.escapeTimer) { clearTimeout(gameState.escapeTimer); gameState.escapeTimer = null; }
    gameState.fish = "reel";
    var a = floatAnchor();
    clearCastArtifacts();
    clearWaterArtifacts();
    tankSplash(a.x, a.y + (a.s || 3), a.s || 3);
    var s = fisherState.scale || 3;
    fisherJerk(s, 300);
    var tr = tankState.rect;
    if (!a || !tr) { gameState.fish = "idle"; return; }
    var kind = TANK_FISH_KINDS[Math.floor(Math.random() * TANK_FISH_KINDS.length)];
    var fsz = Math.max(1, Math.round(s * 0.7));
    var sz = TANK_FISH_SIZE[kind], fw = sz[0] * fsz, fh = sz[1] * fsz;
    var fly = document.createElement("div");
    fly.className = "oc-fly-fish";
    fly.style.width = fw + "px";
    fly.style.height = fh + "px";
    fly.style.backgroundImage = 'url("' + TANK_ART.fish[kind] + '")';
    fly.style.backgroundSize = fw + "px " + fh + "px";
    document.body.appendChild(fly);
    var ex = tr.left + tr.w * 0.5, ey = tr.top + 2 * s;
    var frames = [];
    var N = 16;
    for (var i = 0; i <= N; i++) {
      var u = i / N;
      var x = a.x + (ex - a.x) * u;
      var y = a.y + (ey - a.y) * u - 4 * (12 * s) * u * (1 - u);
      frames.push({ transform: "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) rotate(" + (-30 + 60 * u).toFixed(1) + "deg) scaleX(" + (u > 0.5 ? -1 : 1) + ")" });
    }
    var finish = function () {
      try { fly.remove(); } catch (e) {}
      tankSplash(ex, ey, s);
      addTankFish(kind);
      tankState.catches = (tankState.catches || 0) + 1;
      gameState.fish = "idle";
    };
    try {
      var anim = fly.animate(frames, { duration: 900, easing: "linear", fill: "forwards" });
      anim.onfinish = finish;
    } catch (e) { finish(); }
  }

  function panCenterPoint() {
    var cr = cookState.rect;
    if (!cr) return null;
    var cs = cookState.scale || 2;
    return { x: cr.left + 9.5 * cs, y: cr.top + 3.0 * cs, cs: cs };
  }
  function showPanFish(cooked) {
    var el = document.getElementById("oc-pixel-cook");
    if (!el) return;
    var old = el.querySelector(".oc-pan-fish");
    if (old) old.remove();
    var cs = cookState.scale || 2;
    var fw = 8 * cs, fh = 3 * cs;
    var d = document.createElement("div");
    d.className = "oc-pan-fish";
    d.style.width = fw + "px";
    d.style.height = fh + "px";
    d.style.backgroundImage = 'url("' + (cooked ? TANK_ART.panCooked : TANK_ART.panRaw) + '")';
    d.style.backgroundSize = fw + "px " + fh + "px";
    d.style.left = Math.round(5.5 * cs) + "px";
    d.style.top = Math.round(1.8 * cs) + "px";
    el.appendChild(d);
    cookGame.fishEl = d;
  }
  function onTankClick() {
    if (cookGame.state !== "empty") return;
    if (!pixelOn("cook")) return;
    var cr = cookState.rect, tr = tankState.rect;
    if (!cr || !tr || !tankWater) return;
    var kids = tankWater.children;
    if (!kids.length) return;
    var fel = kids[Math.floor(Math.random() * kids.length)];
    var kind = fel.getAttribute("data-kind");
    var s = fisherState.scale || 3;
    var a = null;
    for (var i = 0; i < tankSwim.agents.length; i++) if (tankSwim.agents[i].el === fel) { a = tankSwim.agents[i]; break; }
    var sx = tr.left + (a ? a.x : 40) + 14 * s * 0.5;
    var sy = tr.top + (a ? a.y : 20);
    // 从缸里移除这条鱼
    if (a) {
      for (var j = tankSwim.agents.length - 1; j >= 0; j--) if (tankSwim.agents[j] === a) tankSwim.agents.splice(j, 1);
    }
    try { fel.remove(); } catch (e) {}
    tankState.fish = Array.prototype.map.call(tankWater.children, function (c) { return c.getAttribute("data-kind"); });
    tankFishSave();
    var pc = panCenterPoint();
    if (!pc) return;
    var fsz = Math.max(1, Math.round(s * 0.7));
    var fw = TANK_FISH_SIZE[kind][0] * fsz, fh = TANK_FISH_SIZE[kind][1] * fsz;
    var fly = document.createElement("div");
    fly.className = "oc-fly-fish";
    fly.style.width = fw + "px";
    fly.style.height = fh + "px";
    fly.style.backgroundImage = 'url("' + TANK_ART.fish[kind] + '")';
    fly.style.backgroundSize = fw + "px " + fh + "px";
    document.body.appendChild(fly);
    var frames = [];
    var N = 16;
    for (var k = 0; k <= N; k++) {
      var u = k / N;
      var x = sx + (pc.x - sx) * u;
      var y = sy + (pc.y - sy) * u - 4 * (9 * s) * u * (1 - u);
      frames.push({ transform: "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) rotate(" + (40 - 80 * u).toFixed(1) + "deg) scaleX(" + (u > 0.5 ? -1 : 1) + ")" });
    }
    var finish = function () {
      try { fly.remove(); } catch (e) {}
      cookGame.state = "raw";
      cookGame.kind = kind;
      cookGame.clicksLeft = 3 + Math.floor(Math.random() * 5);
      showPanFish(false);
      try {
        var ce = document.getElementById("oc-pixel-cook");
        if (ce) ce.animate([{ transform: "translateY(0)" }, { transform: "translateY(-3px)" }, { transform: "translateY(0)" }], { duration: 200, easing: "ease-out" });
      } catch (e) {}
    };
    try {
      var anim = fly.animate(frames, { duration: 850, easing: "linear", fill: "forwards" });
      anim.onfinish = finish;
    } catch (e) { finish(); }
  }
  function steamPuff() {
    var cr = cookState.rect;
    if (!cr) return;
    var cs = cookState.scale || 2;
    for (var i = 0; i < 4; i++) {
      (function (i) {
        var d = document.createElement("div");
        d.className = "oc-steam";
        var sz = Math.max(2, Math.round(cs));
        d.style.width = sz + "px";
        d.style.height = sz + "px";
        d.style.left = Math.round(cr.left + (6 + i * 1.5) * cs) + "px";
        d.style.top = Math.round(cr.top + 1.6 * cs) + "px";
        document.body.appendChild(d);
        try {
          var a = d.animate([
            { transform: "translate(0,0)", opacity: 0.85 },
            { transform: "translate(" + ((i - 1.5) * 4 * cs) + "px," + (-(8 + i) * cs) + "px)", opacity: 0 }
          ], { duration: 900 + i * 120, easing: "ease-out", fill: "forwards" });
          a.onfinish = function () { try { d.remove(); } catch (e) {} };
        } catch (e) { setTimeout(function () { try { d.remove(); } catch (e2) {} }, 900); }
      })(i);
    }
  }
  function finishCook() {
    if (cookGame.state !== "cooking") return;
    cookGame.state = "done";
    showPanFish(true);
    var el = cookGame.fishEl;
    steamPuff();
    var cs = cookState.scale || 2;
    var done = function () {
      try { if (el) el.remove(); } catch (e) {}
      cookGame.fishEl = null;
      cookGame.state = "empty";
      cookGame.kind = "";
      cookGame.clicksLeft = 0;
    };
    if (el) {
      try {
        var a = el.animate([
          { transform: "translateY(0)", opacity: 1 },
          { transform: "translateY(-" + Math.round(14 * cs) + "px)", opacity: 1, offset: 0.55 },
          { transform: "translateY(-" + Math.round(26 * cs) + "px)", opacity: 0 }
        ], { duration: 1500, easing: "ease-out", fill: "forwards" });
        a.onfinish = done;
      } catch (e) { done(); }
    } else { done(); }
  }
  function onCookClick() {
    if (cookGame.state === "empty" || cookGame.state === "done") return;
    if (cookGame.state === "raw") cookGame.state = "cooking";
    if (cookGame.state !== "cooking") return;
    if (cookGame.clicksLeft <= 0) return;
    cookGame.clicksLeft--;
    var ce = document.getElementById("oc-pixel-cook");
    if (ce) {
      try {
        ce.animate([
          { transform: "translate(0,0)" },
          { transform: "translate(-2px,-1px)" },
          { transform: "translate(2px,1px)" },
          { transform: "translate(-1px,1px)" },
          { transform: "translate(0,0)" }
        ], { duration: 260, easing: "ease-out" });
      } catch (e) {}
    }
    var fishEl = cookGame.fishEl;
    if (fishEl) {
      var cs = cookState.scale || 2;
      try {
        fishEl.animate([
          { transform: "translateY(0) rotate(0deg)" },
          { transform: "translateY(-" + Math.round(8 * cs) + "px) rotate(180deg)" },
          { transform: "translateY(0) rotate(360deg)" }
        ], { duration: 520, easing: "ease-out" });
      } catch (e) {}
    }
    if (cookGame.clicksLeft === 0) setTimeout(finishCook, 320);
  }

  // Offscreen perf probe (?ocPerfProbe=1): list running Web Animations and the
  // real rAF rate so we can tell which animation keeps the GPU/renderer busy.
  function runPerfProbe() {
    var out = state.perfProbe = { at: Math.round(performance.now()), anims: [] };
    try {
      var anims = document.getAnimations ? document.getAnimations() : [];
      out.animCount = anims.length;
      for (var i = 0; i < anims.length && out.anims.length < 40; i++) {
        var a = anims[i];
        if (a.playState !== "running") continue;
        var t = a.effect && a.effect.target;
        var tid = "";
        if (t) tid = t.id || ((t.className && typeof t.className === "string") ? t.className : (t.tagName || ""));
        var timing = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
        out.anims.push({ n: a.animationName || a.transitionProperty || (a.constructor && a.constructor.name) || "?", t: String(tid).slice(0, 60), d: timing ? timing.duration : 0, it: timing ? timing.iterations : 1 });
      }
    } catch (e) { out.animErr = String(e); }
    out.raf = 0;
    var t0 = 0;
    function tick(now) {
      if (!t0) t0 = now;
      out.raf += 1;
      if (now - t0 < 1000) requestAnimationFrame(tick);
      else { out.rafHz = out.raf; out.done = true; }
    }
    requestAnimationFrame(tick);
  }
  var DIAG_GAME = __OC_EVOLUTION_DIAG_GAME__;
  function diagGameRun() {
    if (!DIAG_GAME) return;
    var started = false, tankDone = false, t0 = Date.now();
    setTimeout(function () { onFisherClick(); started = true; }, 2500);
    var iv = setInterval(function () {
      if (Date.now() - t0 > 30000) { clearInterval(iv); return; }
      if (gameState.fish === "bite") onFisherClick();
      else if (gameState.fish === "idle" && started && !tankDone) { tankDone = true; onTankClick(); }
      else if (cookGame.state === "raw" || cookGame.state === "cooking") onCookClick();
    }, 350);
  }

  function boot() {
    ensureCrispOverlayStyle();
    ensureFxStyle();
    ensureThemeBubbleStyle();
    setupWindowChrome();
    ensureThemeCodeStyle();
    ensureThemeSelectionStyle();
    applyOcTheme();
    applyFxPrefs();
    setupOcThemeSetting();
    setupWindowLayoutSetting();
    setupCloseBehaviorSetting();
    setupUpdateSetting();
    setupEvolutionPage();
    setupSplashSetting();
    setupQuotaSetting();
    setupLanguageSetting();
    scheduleLocaleReconcile();
    diagGameRun();
    try {
      var pq = new URLSearchParams(location.search);
      if (HOST_OFFSCREEN && pq.get("ocPerfProbe") === "1") setTimeout(runPerfProbe, 2200);
      if (HOST_OFFSCREEN && pq.get("ocEmojiIconCheck") === "1") {
        setTimeout(function () {
          try {
            var emoji = pq.get("ocEmoji") || "🔧";
            var url256 = drawEmojiPng(emoji, 256);
            var url48 = drawEmojiPng(emoji, 48);
            state.emojiIconCheck = {
              emoji: emoji,
              ok: !!(url256 && url48 && url256.indexOf("data:image/png") === 0 && url48.indexOf("data:image/png") === 0),
              bytes256: url256.length,
              png256: url256
            };
            var av = document.createElement("span");
            av.className = "identity-avatar--agent is-fallback";
            var fb = document.createElement("span");
            fb.className = "identity-avatar__fallback";
            var tx = document.createElement("span");
            tx.className = "identity-avatar__text";
            tx.setAttribute("data-avatar", emoji);
            fb.appendChild(tx);
            av.appendChild(fb);
            var main = document.createElement("div");
            main.className = "sidebar-agent-card__main";
            main.setAttribute("aria-label", "emoji probe");
            var mock = document.createElement("div");
            mock.appendChild(av);
            mock.appendChild(main);
            document.body.appendChild(mock);
            var before = iconState.sent;
            sendAgentIcon(mock);
            mock.remove();
            state.emojiIconCheck.posted = iconState.sent > before;
            state.emojiIconCheck.source = iconState.lastSource || "";
            state.emojiIconCheck.iconError = iconState.lastError || null;
          } catch (e) {
            state.emojiIconCheck = { ok: false, error: String(e) };
          }
        }, 1200);
      }
      if (HOST_OFFSCREEN && pq.get("ocAgentSwitchCheck")) {
        setTimeout(function () {
          try {
            var want = pq.get("ocAgentSwitchCheck") || "";
            function activeFaceIdNow() {
              var fs = anchorAll("agentArcFace");
              for (var i = 0; i < fs.length; i++) {
                var fl = fs[i].getAttribute("aria-label") || "";
                if (fl.indexOf("智能体:") === 0 || fl.indexOf("Agent:") === 0) {
                  return (fs[i].getAttribute("data-agent-id") || "").trim();
                }
              }
              return "";
            }
            var before = activeFaceIdNow();
            var faces = anchorAll("agentArcFace");
            var target = null;
            for (var i = 0; i < faces.length; i++) {
              if ((faces[i].getAttribute("data-agent-id") || "").trim() === want) target = faces[i];
            }
            if (!target) {
              state.agentSwitchCheck = { ok: false, reason: "no target face", before: before };
              return;
            }
            target.click();
            setTimeout(function () {
              try {
                var after = activeFaceIdNow();
                state.agentSwitchCheck = {
                  ok: true,
                  want: want,
                  before: before,
                  after: after,
                  card: currentAgentName(),
                  agentId: currentAgentId(),
                  storedId: readStoredAgentId(),
                  lastAgentId: readLastAgent().id || "",
                  iconSource: (state.windowIcon || {}).source || "",
                  iconLabel: (state.windowIcon || {}).label || ""
                };
                if (after === want && before && before !== want) {
                  var fs2 = anchorAll("agentArcFace");
                  for (var k = 0; k < fs2.length; k++) {
                    if ((fs2[k].getAttribute("data-agent-id") || "").trim() === before) {
                      fs2[k].click();
                      break;
                    }
                  }
                }
              } catch (e) {
                state.agentSwitchCheck = { ok: false, error: String(e) };
              }
            }, 5200);
          } catch (e) {
            state.agentSwitchCheck = { ok: false, error: String(e) };
          }
        }, 2500);
      }
      if (HOST_OFFSCREEN && pq.get("ocSidebarMenuCheck") === "1") {
        setTimeout(function () {
          try {
            var card = findAgentCard();
            var main = card && anchorEl("sidebarCardMain", card);
            if (!main) { state.sidebarMenuCheck = { ok: false, reason: "no sidebar main" }; return; }
            main.click();
            setTimeout(function () {
              try {
                var nodes = document.querySelectorAll('[role="menuitem"],[role="option"],[role="menuitemradio"],[data-agent-id]');
                var items = [];
                for (var i = 0; i < nodes.length && items.length < 12; i++) {
                  var n = nodes[i];
                  items.push({
                    tag: n.tagName,
                    cls: String(n.className || "").slice(0, 80),
                    role: n.getAttribute("role") || "",
                    label: n.getAttribute("aria-label") || "",
                    text: String(n.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
                    agentId: n.getAttribute("data-agent-id") || ""
                  });
                }
                state.sidebarMenuCheck = { ok: true, count: items.length, items: items };
                var pick = pq.get("ocSidebarMenuPick") || "";
                if (pick) {
                  var mitems = document.querySelectorAll('[role="menuitem"]');
                  var picked = false;
                  for (var j = 0; j < mitems.length; j++) {
                    var tx = String(mitems[j].textContent || "").trim();
                    if (tx.indexOf(pick) >= 0) { mitems[j].click(); picked = true; break; }
                  }
                  setTimeout(function () {
                    state.sidebarMenuPickCheck = {
                      picked: picked,
                      card: currentAgentName(),
                      id: currentAgentId(),
                      lastAgentId: readLastAgent().id || "",
                      iconLabel: (state.windowIcon || {}).label || "",
                      iconSource: (state.windowIcon || {}).source || ""
                    };
                  }, 2200);
                }
              } catch (e) { state.sidebarMenuCheck = { ok: false, error: "inner " + String(e) }; }
            }, 900);
          } catch (e) { state.sidebarMenuCheck = { ok: false, error: String(e) }; }
        }, 2200);
      }
    } catch (e) {}
    setupGreetingSetting();
    setupPixelSetting();
    setupFxSetting();
    setupAppearancePreview();
    setupLastAgentMemo();
    [1600, 3000, 5000].forEach(function (ms) { setTimeout(restoreLastAgent, ms); });
    setupUsageCard();
    setupAudioRail();
    setTimeout(reportAuthState, 1500);
    setTimeout(reportAuthState, 4000);
    setTimeout(reportAuthState, 8000);
    setTimeout(function () {
      reportAppTheme(appThemeMode());
    }, 600);
    if (HOST_OFFSCREEN && !SPLASH_TEST) {
      setTimeout(function () { splashPreviewProbe(0); }, 2500);
    }
    try {
      var persistentThemeObserver = new MutationObserver(function () {
        var live = appThemeMode();
        if (live) reportAppTheme(live);
      });
      persistentThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    } catch (e) {}
    setTimeout(function () { reportAppTheme(appThemeMode()); }, 2500);
    if (ICON_FOLLOW) setupWindowIconFollower();
    setupDesktopNotify();
    try {
      // Offscreen diagnostics: ?ocDiagOpenUsage=1 opens the context-usage popover.
      if (DIAG_OPEN_USAGE || new URLSearchParams(location.search).get("ocDiagOpenUsage") === "1") {
        var diagTries = 0;
        var diagTimer = setInterval(function () {
          diagTries += 1;
          var details = document.querySelector(".context-usage details");
          if (details) {
            details.open = true;
            clearInterval(diagTimer);
          }
          if (diagTries > 60) clearInterval(diagTimer);
        }, 250);
      }
    } catch (eDiag) {}
    ping();
    post({ type: "query-window-state" });
    var attempts = 0;
    pingTimer = setInterval(function () {
      if (state.bridgeReady || attempts >= 8) {
        clearInterval(pingTimer);
        pingTimer = null;
        return;
      }
      attempts += 1;
      ping();
    }, 750);
    setTimeout(sendSelftest, SETTLE_MS);
  }

  // A one-time bootstrap token in the hash is consumed on first use; keeping it
  // makes every later launch flash the Control UI's gateway login screen. Once
  // this profile has a device credential we drop the token before the app boots.
  function stripStaleBootstrapToken() {
    try {
      if (location.protocol !== "http:" && location.protocol !== "https:") return;
      var hash = location.hash || "";
      if (hash.indexOf("bootstrapToken") < 0) return;
      var hasDeviceAuth = false;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("openclaw.device.auth.v1") === 0) { hasDeviceAuth = true; break; }
      }
      if (!hasDeviceAuth) return;
      var params = new URLSearchParams(hash.slice(1));
      params.delete("bootstrapToken");
      params.delete("bootstrapProfile");
      var rest = params.toString();
      var url = location.pathname + location.search + (rest ? "#" + rest : "");
      history.replaceState(history.state, "", url);
    } catch (e) {}
  }

  function bootSplash() {
    try {
      showSplash({});
    } catch (e) {
      splashState.error = String((e && e.message) || e);
    }
  }
  stripStaleBootstrapToken();
  if (document.documentElement) {
    bootSplash();
  } else {
    document.addEventListener("readystatechange", function () {
      if (document.documentElement) bootSplash();
    }, { once: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
  window.addEventListener(
    "load",
    function () {
      if (!state.bridgeReady) ping();
      post({ type: "query-window-state" });
    },
    { once: true }
  );
})();
