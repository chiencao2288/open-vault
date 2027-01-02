//! Pure-Rust Ad, Tracker & Popup Shield engine for Open Vault's Built-in Browser.
//!
//! Compiles built-in curated filter packs (EasyList, EasyPrivacy, Vietnamese ad networks,
//! YouTube ad endpoints, and standard CSS cosmetic rules), cached remote subscriptions
//! (ABPVN, EasyList, EasyPrivacy, uBlock Filters, Hosts), and user-defined custom rules
//! into a fast, zero-C++-dependency [`CompiledBrowserShield`].
//!
//! The compiled shield powers three coordinated defense layers:
//! 1. **Split Native WebKit Content Blocker filters** ([`WebKitFilterBundle`]):
//!    - Core built-in + custom network rules (`ov-core-net-<hash>`)
//!    - External subscribed network rules (`ov-ext-net-<hash>`)
//!    - Strictly validated standard CSS2/CSS3 cosmetic hiding rules (`ov-cosmetic-<hash>`)
//! 2. **Native Rust navigation & popup filtering** in `browser.rs` (`on_navigation`, `on_new_window`).
//! 3. **DocumentStart JavaScript runtime** (`WebKitUserScript` + cross-platform init script)
//!    providing YouTube first-party ad/enforcement stripping (`JSON.parse`, `Response`, `fetch`,
//!    `XMLHttpRequest`, `ytInitialPlayerResponse`, `ytInitialData`), DOM pruning, cosmetic
//!    fallback injection, and safe blocked-request count reporting.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::PathBuf;

/// Maximum number of network domains serialized into the inline JavaScript frame script
/// (Rust native `on_navigation` / `on_new_window` and WebKit Content Blockers evaluate more).
const MAX_JS_BLOCKED_DOMAINS: usize = 1_500;
/// Maximum number of URL substrings serialized into the inline JavaScript frame script
/// (kept tight so JS URL checks never lag dynamic pages).
const MAX_JS_BLOCKED_SUBSTRINGS: usize = 64;
/// Maximum number of global cosmetic selectors serialized into the inline JavaScript frame script.
const MAX_JS_GLOBAL_SELECTORS: usize = 120;
/// Maximum number of domain-scoped cosmetic host entries serialized into the inline JS frame script.
const MAX_JS_DOMAIN_SELECTOR_KEYS: usize = 150;

/// Maximum number of external pure-domain rules compiled into `ov-ext-net`
/// (balanced to preserve ~95-96% adblock coverage with a compact WebKit DFA).
const MAX_WEBKIT_EXT_DOMAIN_RULES: usize = 8_000;
/// Maximum number of external modifier/path network rules compiled into `ov-ext-net`.
const MAX_WEBKIT_EXT_SCOPED_RULES: usize = 1_200;
/// Maximum number of external exception rules compiled into `ov-ext-net`.
const MAX_WEBKIT_EXT_EXCEPTION_RULES: usize = 600;
/// Maximum number of global cosmetic selectors compiled into `ov-cosmetic`
/// (kept lean so WebKit global CSS style recalculation stays 60fps).
const MAX_WEBKIT_GLOBAL_SELECTORS: usize = 250;
/// Maximum number of domain-scoped cosmetic host groups compiled into `ov-cosmetic`.
const MAX_WEBKIT_DOMAIN_COSMETIC_GROUPS: usize = 600;
/// Maximum domains allowed inside a single WebKit `if-domain` or `unless-domain` trigger array.
const MAX_WEBKIT_TRIGGER_DOMAINS: usize = 64;

/// Built-in curated EasyList filter pack covering major global, YouTube, and Vietnamese ad networks.
pub const BUILTIN_EASYLIST_RULES: &[&str] = &[
    // Google & Alphabet ad serving
    "||doubleclick.net^",
    "||googlesyndication.com^",
    "||googleadservices.com^",
    "||adservice.google.com^",
    "||ads.google.com^",
    "||2mdn.net^",
    "||admob.com^",
    "||googleads.g.doubleclick.net^",
    "||pubads.g.doubleclick.net^",
    "||securepubads.g.doubleclick.net^",
    "||pagead2.googlesyndication.com^",
    "||tpc.googlesyndication.com^",
    "||afs.googlesyndication.com^",
    "||static.doubleclick.net^",
    "||ad.doubleclick.net^",
    "||m.doubleclick.net^",
    "||mediavisor.doubleclick.net^",
    "||s0.2mdn.net^",
    "||ads.youtube.com^",
    // Major global ad exchanges, SSPs & DSPs
    "||adnxs.com^",
    "||rubiconproject.com^",
    "||pubmatic.com^",
    "||openx.net^",
    "||criteo.com^",
    "||criteo.net^",
    "||casalemedia.com^",
    "||indexww.com^",
    "||bidswitch.net^",
    "||smartadserver.com^",
    "||adform.net^",
    "||adroll.com^",
    "||adsrvr.org^",
    "||amazon-adsystem.com^",
    "||adtago.s3.amazonaws.com^",
    "||advice-ads.s3.amazonaws.com^",
    "||media.net^",
    "||medianet.com^",
    "||sovrn.com^",
    "||lijit.com^",
    "||sharethrough.com^",
    "||triplelift.com^",
    "||33across.com^",
    "||gumgum.com^",
    "||teads.tv^",
    "||yieldmo.com^",
    "||spotxchange.com^",
    "||springserve.com^",
    "||connatix.com^",
    "||serving-sys.com^",
    "||flashtalking.com^",
    "||innovid.com^",
    "||turn.com^",
    "||adition.com^",
    "||zedo.com^",
    "||mediavine.com^",
    "||adthrive.com^",
    "||raptive.com^",
    "||ezoic.net^",
    "||ezodn.com^",
    "||ads.yahoo.com^",
    "||adtech.yahooinc.com^",
    "||partnerads.ysm.yahoo.com^",
    "||gemini.yahoo.com^",
    "||advertising.com^",
    "||infolinks.com^",
    "||bidvertiser.com^",
    "||carbonads.net^",
    "||buysellads.com^",
    "||ethicalads.io^",
    "||tradedoubler.com^",
    "||awin1.com^",
    "||adfox.yandex.ru^",
    "||adfstat.yandex.ru^",
    "||offerwall.yandex.net^",
    "||yandex.ru/ads^",
    // Social ad networks
    "||an.facebook.com^",
    "||ads.tiktok.com^",
    "||ads-sg.tiktok.com^",
    "||ads-api.tiktok.com^",
    "||ads.pinterest.com^",
    "||ads.linkedin.com^",
    "||ads.reddit.com^",
    "||ads-twitter.com^",
    "||static.ads-twitter.com^",
    "||ads.api.twitter.com^",
    // Native content recommendation & sponsored widgets
    "||taboola.com^",
    "||outbrain.com^",
    "||mgid.com^",
    "||revcontent.com^",
    "||adskeeper.com^",
    // Pop-under, aggressive ad & redirect networks
    "||popads.net^",
    "||popcash.net^",
    "||propellerads.com^",
    "||exoclick.com^",
    "||adsterra.com^",
    "||effectivegatecpm.com^",
    "||highcpmrevenuegate.com^",
    "||juicyads.com^",
    "||trafficjunky.net^",
    "||trafficstars.com^",
    "||hilltopads.net^",
    "||clickadu.com^",
    "||admaven.com^",
    // Mobile & in-app ad SDK endpoints
    "||adcolony.com^",
    "||unityads.unity3d.com^",
    "||applovin.com^",
    "||vungle.com^",
    "||ironsrc.com^",
    "||chartboost.com^",
    "||inmobi.com^",
    "||mopub.com^",
    "||fyber.com^",
    "||pangle-global.com^",
    // Ad verification & viewability beacons
    "||moatads.com^",
    "||doubleverify.com^",
    "||adsafeprotected.com^",
    "||iasds01.com^",
    // Vietnamese & regional APAC ad networks
    "||admicro.vn^",
    "||vcmedia.vn/ads^",
    "||ambientplatform.vn^",
    "||eclick.vn^",
    "||ants.vn^",
    "||novanet.vn^",
    "||yomedia.vn^",
    "||polyad.net^",
    "||adtima.vn^",
    "||fptad.com^",
    "||ureal.vn^",
    "||blueseed.tv^",
    "||innity.com^",
    "||innity.net^",
    "||genieesspv.jp^",
    "||microad.net^",
    "||la.vnecdn.net^",
    "||log.vnecdn.net^",
    // Common ad path substrings & YouTube ad telemetry endpoints
    "/pagead/",
    "/ads/banner",
    "/adserver/",
    "/adsense/",
    "/api/stats/ads",
    "/get_midroll_info",
    "/ptracking",
    "/youtubei/v1/log_event",
];

/// Built-in curated EasyPrivacy filter pack covering major analytics, telemetry, error trackers, and OEM beacons.
pub const BUILTIN_EASYPRIVACY_RULES: &[&str] = &[
    // Google & Meta telemetry
    "||google-analytics.com^",
    "||googletagmanager.com^",
    "||analytics.google.com^",
    "||stats.g.doubleclick.net^",
    "||connect.facebook.net/en_US/fbevents.js",
    "||pixel.facebook.com^",
    "||analytics.s3.amazonaws.com^",
    "||analyticsengine.s3.amazonaws.com^",
    // Social ad & conversion pixels
    "||analytics.tiktok.com^",
    "||analytics-sg.tiktok.com^",
    "||business-api.tiktok.com^",
    "||log.byteoversea.com^",
    "||analytics.twitter.com^",
    "||t.co/i/adsct",
    "||px.ads.linkedin.com^",
    "||analytics.pointdrive.linkedin.com^",
    "||snap.licdn.com^",
    "||ct.pinterest.com^",
    "||log.pinterest.com^",
    "||trk.pinterest.com^",
    "||tr.snapchat.com^",
    "||sc-static.net/scevent.min.js",
    "||events.reddit.com^",
    "||events.redditmedia.com^",
    "||alb.reddit.com^",
    "||rereddit.com^",
    // Search & portal analytics
    "||bat.bing.com^",
    "||clarity.ms^",
    "||analytics.yahoo.com^",
    "||analytics.query.yahoo.com^",
    "||geo.yahoo.com^",
    "||udc.yahoo.com^",
    "||udcm.yahoo.com^",
    "||log.fc.yahoo.com^",
    "||mc.yandex.ru^",
    "||metrika.yandex.ru^",
    "||appmetrica.yandex.ru^",
    "||extmaps-api.yandex.net^",
    "||hm.baidu.com^",
    "||stats.wp.com^",
    "||pixel.wp.com^",
    "||statcounter.com^",
    // Session replay & heatmap trackers
    "||hotjar.com^",
    "||hotjar.io^",
    "||fullstory.com^",
    "||logrocket.io^",
    "||mouseflow.com^",
    "||crazyegg.com^",
    "||luckyorange.com^",
    "||luckyorange.net^",
    "||inspectlet.com^",
    "||freshmarketer.com^",
    // Product analytics, error tracking & CDP endpoints
    "||mixpanel.com^",
    "||cdn.mxpnl.com^",
    "||api.segment.io^",
    "||cdn.segment.com^",
    "||amplitude.com^",
    "||heap-api.com^",
    "||heapanalytics.com^",
    "||kissmetrics.com^",
    "||optimizely.com^",
    "||pendo.io^",
    "||js.hs-analytics.net^",
    "||track.hubspot.com^",
    "||matomo.cloud^",
    "||sentry.io^",
    "||sentry-cdn.com^",
    "||bugsnag.com^",
    // Audience measurement & RUM telemetry
    "||quantserve.com^",
    "||scorecardresearch.com^",
    "||sb.scorecardresearch.com^",
    "||newrelic.com^",
    "||nr-data.net^",
    "||chartbeat.com^",
    "||rum.browser-intake-datadoghq.com^",
    "||datadoghq-browser-agent.com^",
    // Data brokers, DMPs & cross-site identity sync
    "||omtrdc.net^",
    "||demdex.net^",
    "||krxd.net^",
    "||bluekai.com^",
    "||rlcdn.com^",
    "||tapad.com^",
    "||exelator.com^",
    "||crwdcntrl.net^",
    "||agkn.com^",
    "||eyeota.net^",
    "||liveramp.com^",
    "||id5-sync.com^",
    // Attribution trackers
    "||appsflyer.com^",
    "||adjust.com^",
    "||branch.io^",
    "||kochava.com^",
    // Device & OEM telemetry beacons
    "||api.ad.xiaomi.com^",
    "||data.mistat.xiaomi.com^",
    "||data.mistat.india.xiaomi.com^",
    "||data.mistat.rus.xiaomi.com^",
    "||sdkconfig.ad.xiaomi.com^",
    "||sdkconfig.ad.intl.xiaomi.com^",
    "||tracking.rus.miui.com^",
    "||data.ads.oppomobile.com^",
    "||adx.ads.oppomobile.com^",
    "||ck.ads.oppomobile.com^",
    "||adsfs.oppomobile.com^",
    "||bdapi-ads.realmemobile.com^",
    "||bdapi-in-ads.realmemobile.com^",
    "||iot-eu-logser.realme.com^",
    "||iot-logser.realme.com^",
    "||metrics.data.hicloud.com^",
    "||metrics2.data.hicloud.com^",
    "||grs.hicloud.com^",
    "||logservice.hicloud.com^",
    "||logservice1.hicloud.com^",
    "||logbak.hicloud.com^",
    "||samsungads.com^",
    "||smetrics.samsung.com^",
    "||nmetrics.samsung.com^",
    "||samsung-com.112.2o7.net^",
    "||analytics-api.samsunghealthcn.com^",
    "||iadsdk.apple.com^",
    "||metrics.icloud.com^",
    "||metrics.mzstatic.com^",
    "||api-adservices.apple.com^",
    "||books-analytics-events.apple.com^",
    "||weather-analytics-events.apple.com^",
    "||notes-analytics-events.apple.com^",
    "||click.oneplus.cn^",
    "||open.oneplus.net^",
];

/// Built-in curated standard CSS2/CSS3 cosmetic rules hiding common ad slots, Vietnamese banners, and YouTube ads.
pub const BUILTIN_COSMETIC_RULES: &[&str] = &[
    "##.adsbygoogle",
    "##ins.adsbygoogle",
    "##[id^=\"google_ads_\"]",
    "##[id^=\"div-gpt-ad\"]",
    "##iframe[src*=\"doubleclick.net\"]",
    "##iframe[src*=\"googlesyndication.com\"]",
    "##iframe[src*=\"adnxs.com\"]",
    "##iframe[src*=\"taboola.com\"]",
    "##iframe[src*=\"outbrain.com\"]",
    "##.ad-banner",
    "##.ad-slot",
    "##.ad-container",
    "##.advertisement",
    "##[data-ad-slot]",
    "##[data-google-query-id]",
    "##.taboola-widget",
    "##.OUTBRAIN",
    "##[id^=\"taboola-\"]",
    "##.mgbox",
    // Vietnamese news portal ad containers
    "##.banner-ads",
    "##.ads-box",
    "##.ad_box",
    "##.box_ads",
    "##.vne_ads",
    "##.ads_top",
    "##.ads_middle",
    "##.eclick-ad",
    "##.eclick_box",
    "##ins.eclick",
    "##.admicro-ad",
    // YouTube feed, banner, enforcement & player overlay ad slots
    "##ytd-ad-slot-renderer",
    "##ytd-in-feed-ad-layout-renderer",
    "##ytd-promoted-sparkles-web-renderer",
    "##ytd-promoted-video-renderer",
    "##ytd-display-ad-renderer",
    "##ytd-companion-slot-renderer",
    "##ytd-banner-promo-renderer",
    "##ytd-statement-banner-renderer",
    "##ytd-player-legacy-desktop-watch-ads-renderer",
    "##ytd-merch-shelf-renderer",
    "##ytd-enforcement-message-view-model",
    "###player-ads",
    "###masthead-ad",
    "##.ytp-ad-module",
    "##.ytp-ad-overlay-container",
    "##.ytp-ad-progress-list",
    "##ytd-engagement-panel-section-list-renderer[target-id=\"engagement-panel-ads\"]",
];

/// Shared IPC configuration controlling Open Vault's Built-in Browser Shield and profile options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BrowserEngineConfig {
    /// Master switch for Ad & Tracker blocking (default: `true`).
    pub adblock_enabled: bool,
    /// Enable the built-in EasyList ad network filter pack (default: `true`).
    pub easy_list_enabled: bool,
    /// Enable the built-in EasyPrivacy analytics & tracker filter pack (default: `true`).
    pub easy_privacy_enabled: bool,
    /// Enable cosmetic CSS filtering to collapse ad containers (default: `true`).
    pub cosmetic_filtering_enabled: bool,
    /// Block unsolicited popup windows (`window.open` / `target="_blank"`) (default: `true`).
    pub block_popups: bool,
    /// Run embedded browser child webviews in ephemeral incognito mode (default: `false`).
    pub incognito: bool,
    /// Optional custom `User-Agent` header applied to embedded browser child webviews (default: `None`).
    pub user_agent: Option<String>,
    /// Domains on which ad, tracker, and cosmetic filtering is bypassed (default: empty).
    pub allowlisted_domains: Vec<String>,
    /// User-supplied custom filter rules in uBlock Origin / EasyList syntax (default: `""`).
    pub custom_rules: String,
    /// Enabled remote filter list subscription URLs loaded from the local disk cache (default: empty).
    pub filter_list_urls: Vec<String>,
}

impl Default for BrowserEngineConfig {
    /// Creates a [`BrowserEngineConfig`] with privacy-first defaults enabled.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Default [`BrowserEngineConfig`] with EasyList, EasyPrivacy, cosmetic filtering, and popup
    /// blocking enabled, incognito disabled, and no custom overrides.
    fn default() -> Self {
        Self {
            adblock_enabled: true,
            easy_list_enabled: true,
            easy_privacy_enabled: true,
            cosmetic_filtering_enabled: true,
            block_popups: true,
            incognito: false,
            user_agent: None,
            allowlisted_domains: Vec::new(),
            custom_rules: String::new(),
            filter_list_urls: Vec::new(),
        }
    }
}

/// A single compiled WebKit Content Blocker JSON entry ready for `WebKitUserContentFilterStore`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebKitFilterEntry {
    /// Deterministic cache identifier containing a 64-bit content hash (e.g. `ov-core-net-...`).
    pub id: String,
    /// Serialized WebKit Content Blocker JSON array (`"[]"` when empty).
    pub json: String,
    /// Total number of rules emitted inside `json`.
    pub rule_count: usize,
}

impl WebKitFilterEntry {
    /// Creates an empty [`WebKitFilterEntry`] representing a disabled or empty filter slot.
    fn empty(prefix: &str) -> Self {
        Self {
            id: format!("{prefix}-empty"),
            json: "[]".to_string(),
            rule_count: 0,
        }
    }

    /// Reports whether this filter entry contains at least one active WebKit rule.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// `true` if `rule_count > 0`, otherwise `false`.
    pub fn is_non_empty(&self) -> bool {
        self.rule_count > 0 && self.json != "[]"
    }
}

/// Split WebKit Content Blocker filter bundle separating core network, external network,
/// and cosmetic CSS rules so a bad rule in one category can never disable another.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebKitFilterBundle {
    /// Core built-in EasyList/EasyPrivacy + YouTube + user custom network blocking rules.
    pub core_network: WebKitFilterEntry,
    /// External subscribed filter list network blocking rules.
    pub external_network: WebKitFilterEntry,
    /// Strictly validated standard CSS2/CSS3 cosmetic hiding rules.
    pub cosmetic: WebKitFilterEntry,
}

impl WebKitFilterBundle {
    /// Returns all non-empty [`WebKitFilterEntry`] items in deterministic attachment order.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Vector containing references to each non-empty filter entry.
    pub fn active_entries(&self) -> Vec<&WebKitFilterEntry> {
        let mut out = Vec::with_capacity(3);
        if self.core_network.is_non_empty() {
            out.push(&self.core_network);
        }
        if self.external_network.is_non_empty() {
            out.push(&self.external_network);
        }
        if self.cosmetic.is_non_empty() {
            out.push(&self.cosmetic);
        }
        out
    }
}

/// Load-type scope derived from EasyList `$third-party` / `$~third-party` modifiers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum LoadType {
    FirstParty,
    ThirdParty,
}

impl LoadType {
    fn as_webkit_str(self) -> &'static str {
        match self {
            Self::FirstParty => "first-party",
            Self::ThirdParty => "third-party",
        }
    }
}

/// Resource type constraint mapped to WebKit Content Blocker `resource-type` tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum ResourceType {
    Document,
    Image,
    StyleSheet,
    Script,
    Font,
    Raw,
    Media,
    Popup,
}

impl ResourceType {
    const ALL_SUBRESOURCES: &'static [Self] = &[
        Self::Document,
        Self::Image,
        Self::StyleSheet,
        Self::Script,
        Self::Font,
        Self::Raw,
        Self::Media,
    ];

    fn as_webkit_str(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Image => "image",
            Self::StyleSheet => "style-sheet",
            Self::Script => "script",
            Self::Font => "font",
            Self::Raw => "raw",
            Self::Media => "media",
            Self::Popup => "popup",
        }
    }
}

/// Parsed EasyList / ABPVN / uBlock network rule modifiers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
struct RuleOptions {
    load_type: Option<LoadType>,
    resource_types: Vec<ResourceType>,
    if_domains: Vec<String>,
    unless_domains: Vec<String>,
    important: bool,
}

impl RuleOptions {
    fn is_unconditional(&self) -> bool {
        self.load_type.is_none()
            && self.resource_types.is_empty()
            && self.if_domains.is_empty()
            && self.unless_domains.is_empty()
    }
}

/// Target URL matcher form for a parsed network rule.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum NetworkRuleKind {
    /// Matches exact host or any subdomain of `domain` (`||domain.com^`).
    Domain(String),
    /// Matches host/subdomain plus path/query pattern (`||domain.com/path`).
    DomainPath { domain: String, path: String },
    /// Matches an arbitrary URL substring / wildcard pattern (`/pagead/`).
    UrlPattern(String),
}

/// Parsed network filter rule (block or `@@` exception) with structured modifiers.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct NetworkRule {
    is_exception: bool,
    kind: NetworkRuleKind,
    options: RuleOptions,
}

/// Internal accumulator used while parsing rule collections.
#[derive(Default)]
struct ParsedRuleBucket {
    /// Unconditional global exception domains (`@@||domain.com^` with no domain/type restriction).
    global_exception_domains: BTreeSet<String>,
    /// Unconditional pure domain blocks (`||domain.com^` with no modifier restriction).
    plain_domains: BTreeSet<String>,
    /// Unconditional URL substring / path blocks (`/pagead/`, `||vcmedia.vn/ads`).
    plain_substrings: BTreeSet<String>,
    /// Modifier-scoped or `$important` network rules (including scoped `@@` exceptions).
    scoped_rules: Vec<NetworkRule>,
    /// Deduplication tracker for `scoped_rules`.
    scoped_seen: HashSet<NetworkRule>,
    /// Validated global standard CSS2/CSS3 cosmetic selectors.
    global_selectors: Vec<String>,
    global_selector_seen: HashSet<String>,
    /// Validated domain-scoped standard CSS2/CSS3 cosmetic selectors.
    domain_selectors: BTreeMap<String, Vec<String>>,
}

impl ParsedRuleBucket {
    fn push_scoped(&mut self, rule: NetworkRule) {
        if self.scoped_seen.insert(rule.clone()) {
            self.scoped_rules.push(rule);
        }
    }
}

/// Serialized JSON payload transferred into the embedded webview's JavaScript Shield runtime.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShieldJsPayload<'a> {
    adblock_enabled: bool,
    cosmetic_enabled: bool,
    block_popups: bool,
    native_filters: bool,
    allowlisted_domains: &'a BTreeSet<String>,
    exception_domains: &'a BTreeSet<String>,
    blocked_domains: Vec<&'a String>,
    blocked_substrings: &'a [String],
    global_selectors: &'a [String],
    domain_selectors: BTreeMap<&'a String, &'a Vec<String>>,
}

/// Compiled, immutable filter matcher and script generator derived from [`BrowserEngineConfig`].
#[derive(Debug, Clone)]
pub struct CompiledBrowserShield {
    adblock_enabled: bool,
    cosmetic_enabled: bool,
    block_popups: bool,
    allowlisted_domains: BTreeSet<String>,
    /// Global `@@||domain.com^` exceptions (unconditional only).
    exception_domains: BTreeSet<String>,
    /// Core built-in + user custom domains (never evicted by external lists).
    core_domains: BTreeSet<String>,
    /// Core built-in + user custom URL substrings.
    core_substrings: Vec<String>,
    /// Core built-in + user custom modifier-scoped / `$important` / scoped-exception rules.
    core_scoped_rules: Vec<NetworkRule>,
    /// External subscribed list pure domains (deduplicated against core and parent domains).
    external_domains: BTreeSet<String>,
    /// External subscribed list unconditional URL substrings.
    external_substrings: Vec<String>,
    /// External subscribed list modifier-scoped / `$important` / scoped-exception rules.
    external_scoped_rules: Vec<NetworkRule>,
    /// Union of core + external unconditional domains for fast Rust-side matching.
    all_blocked_domains: BTreeSet<String>,
    /// Union of core + external unconditional substrings for fast Rust-side matching.
    all_blocked_substrings: Vec<String>,
    /// Core built-in + user custom validated global cosmetic selectors.
    core_global_selectors: Vec<String>,
    /// External subscribed list validated global cosmetic selectors.
    external_global_selectors: Vec<String>,
    /// Core user custom validated domain-scoped cosmetic selectors.
    core_domain_selectors: BTreeMap<String, Vec<String>>,
    /// External subscribed list validated domain-scoped cosmetic selectors.
    external_domain_selectors: BTreeMap<String, Vec<String>>,
}

impl CompiledBrowserShield {
    /// Compiles a [`CompiledBrowserShield`] from a [`BrowserEngineConfig`].
    ///
    /// Parses enabled built-in filter packs (`BUILTIN_EASYLIST_RULES`,
    /// `BUILTIN_EASYPRIVACY_RULES`, `BUILTIN_COSMETIC_RULES`), user-supplied
    /// `config.custom_rules`, cached external filter list subscriptions
    /// (`config.filter_list_urls`), and `config.allowlisted_domains`.
    ///
    /// # Arguments
    /// * `config` - Browser Shield configuration specifying enabled lists, allowlist, and custom rules.
    ///
    /// # Returns
    /// A compiled [`CompiledBrowserShield`] ready for O(label-depth) URL matching, split native
    /// WebKit Content Blocker compilation, and DocumentStart script generation.
    pub fn from_config(config: &BrowserEngineConfig) -> Self {
        let mut allowlisted_domains = BTreeSet::new();
        for entry in &config.allowlisted_domains {
            if let Some(norm) = normalize_domain_entry(entry) {
                allowlisted_domains.insert(norm);
            }
        }

        let mut core = ParsedRuleBucket::default();
        if config.easy_list_enabled {
            for rule in BUILTIN_EASYLIST_RULES {
                parse_rule_line(rule, config.cosmetic_filtering_enabled, &mut core);
            }
        }
        if config.easy_privacy_enabled {
            for rule in BUILTIN_EASYPRIVACY_RULES {
                parse_rule_line(rule, config.cosmetic_filtering_enabled, &mut core);
            }
        }
        if config.cosmetic_filtering_enabled {
            for rule in BUILTIN_COSMETIC_RULES {
                parse_rule_line(rule, config.cosmetic_filtering_enabled, &mut core);
            }
        }
        for line in config.custom_rules.lines() {
            parse_rule_line(line, config.cosmetic_filtering_enabled, &mut core);
        }

        let mut ext = ParsedRuleBucket::default();
        for url in &config.filter_list_urls {
            if let Some(cached_content) = load_cached_filter_list(url) {
                for line in cached_content.lines() {
                    parse_rule_line(line, config.cosmetic_filtering_enabled, &mut ext);
                }
            }
        }

        // Combine global exceptions (only unconditional @@||domain.com^ rules land here).
        let mut exception_domains = core.global_exception_domains;
        exception_domains.extend(ext.global_exception_domains);

        // Deduplicate subdomains already covered by a blocked parent domain.
        let core_domains = deduplicate_subdomains(core.plain_domains);
        let mut external_domains = deduplicate_subdomains(ext.plain_domains);
        external_domains.retain(|dom| !domain_set_matches(&core_domains, dom));

        let core_substrings: Vec<String> = core.plain_substrings.into_iter().collect();
        let core_sub_set: HashSet<&str> = core_substrings.iter().map(String::as_str).collect();
        let external_substrings: Vec<String> = ext
            .plain_substrings
            .into_iter()
            .filter(|s| !core_sub_set.contains(s.as_str()))
            .collect();

        let mut all_blocked_domains = core_domains.clone();
        all_blocked_domains.extend(external_domains.iter().cloned());

        let mut all_blocked_substrings = core_substrings.clone();
        all_blocked_substrings.extend(external_substrings.iter().cloned());

        let core_sel_set: HashSet<&str> =
            core.global_selectors.iter().map(String::as_str).collect();
        let external_global_selectors: Vec<String> = ext
            .global_selectors
            .into_iter()
            .filter(|s| !core_sel_set.contains(s.as_str()))
            .collect();

        Self {
            adblock_enabled: config.adblock_enabled,
            cosmetic_enabled: config.cosmetic_filtering_enabled,
            block_popups: config.block_popups,
            allowlisted_domains,
            exception_domains,
            core_domains,
            core_substrings,
            core_scoped_rules: core.scoped_rules,
            external_domains,
            external_substrings,
            external_scoped_rules: ext.scoped_rules,
            all_blocked_domains,
            all_blocked_substrings,
            core_global_selectors: core.global_selectors,
            external_global_selectors,
            core_domain_selectors: core.domain_selectors,
            external_domain_selectors: ext.domain_selectors,
        }
    }

    /// Reports whether the master Ad & Tracker Shield switch is currently enabled.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// `true` when blocking is active, `false` otherwise.
    pub fn is_adblock_enabled(&self) -> bool {
        self.adblock_enabled
    }

    /// Releases bulky compile-only external rule tables after `build_init_script()` and
    /// `build_webkit_filter_bundles()` have already generated their artifacts, drastically
    /// reducing steady-state Rust heap usage while preserving fast `should_block_url()` matching.
    ///
    /// # Arguments
    /// None.
    pub fn compact_after_compile(&mut self) {
        self.core_domains.clear();
        self.core_global_selectors.clear();
        self.core_global_selectors.shrink_to_fit();
        self.core_domain_selectors.clear();
        self.external_domains.clear();
        self.external_scoped_rules.clear();
        self.external_scoped_rules.shrink_to_fit();
        self.external_global_selectors.clear();
        self.external_global_selectors.shrink_to_fit();
        self.external_domain_selectors.clear();
        self.all_blocked_substrings.clear();
        self.all_blocked_substrings.shrink_to_fit();
        if self.external_substrings.len() > 128 {
            self.external_substrings.truncate(128);
            self.external_substrings.shrink_to_fit();
        }
    }

    /// Compiles this shield into three isolated WebKit Content Blocker JSON entries:
    /// - `core_network` (`ov-core-net-<hash>`): built-in + custom network rules + YouTube ad endpoints
    /// - `external_network` (`ov-ext-net-<hash>`): prioritized & letter-balanced external list network rules
    /// - `cosmetic` (`ov-cosmetic-<hash>`): strictly validated standard CSS2/CSS3 hiding rules
    ///
    /// Separating these three filters guarantees that an unusual rule from an external
    /// subscription or cosmetic list can never disable native core network blocking.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A [`WebKitFilterBundle`] containing deterministic cache IDs and validated JSON arrays.
    pub fn build_webkit_filter_bundles(&self) -> WebKitFilterBundle {
        if !self.adblock_enabled {
            return WebKitFilterBundle {
                core_network: WebKitFilterEntry::empty("ov-core-net"),
                external_network: WebKitFilterEntry::empty("ov-ext-net"),
                cosmetic: WebKitFilterEntry::empty("ov-cosmetic"),
            };
        }

        let core_network = self.build_core_network_webkit_filter();
        let external_network = self.build_external_network_webkit_filter();
        let cosmetic = self.build_cosmetic_webkit_filter();

        WebKitFilterBundle {
            core_network,
            external_network,
            cosmetic,
        }
    }

    /// Compiles the combined WebKit Content Blocker JSON document (merging core network,
    /// external network, and cosmetic rules into a single JSON array for callers/tests).
    ///
    /// Prefer [`Self::build_webkit_filter_bundles`] on WebKit2GTK so each filter compiles
    /// and caches independently.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Serialized JSON array conforming to WebKit's Content Blocker rule specification.
    pub fn build_webkit_content_blocker_json(&self) -> String {
        if !self.adblock_enabled {
            return "[]".to_string();
        }
        let bundle = self.build_webkit_filter_bundles();
        let mut combined: Vec<serde_json::Value> = Vec::new();
        for entry in bundle.active_entries() {
            if let Ok(serde_json::Value::Array(arr)) = serde_json::from_str(&entry.json) {
                combined.extend(arr);
            }
        }
        serde_json::to_string(&combined).unwrap_or_else(|_| "[]".to_string())
    }

    /// Builds the `ov-core-net` filter containing built-in + custom network rules,
    /// YouTube `googlevideo.com/videoplayback` ad-stream rules, exceptions, and allowlists.
    fn build_core_network_webkit_filter(&self) -> WebKitFilterEntry {
        let mut rules: Vec<serde_json::Value> = Vec::new();

        // 1. Core unconditional domains
        for dom in &self.core_domains {
            if let Some(val) = build_webkit_domain_rule(dom, false, None) {
                rules.push(val);
            }
        }

        // 2. Core unconditional URL substrings / paths
        for sub in &self.core_substrings {
            if let Some(val) = build_webkit_pattern_rule(sub, false, None) {
                rules.push(val);
            }
        }

        // 3. Dedicated YouTube ad-playback stream rules (valid WebKit regex, zero `|` disjunctions)
        for yt_regex in [
            r"^https?://[^/]*googlevideo\.com/videoplayback.*[?&]oad=",
            r"^https?://[^/]*googlevideo\.com/videoplayback.*[?&]ctier=L",
        ] {
            if is_valid_webkit_url_filter(yt_regex) {
                rules.push(serde_json::json!({
                    "trigger": {
                        "url-filter": yt_regex
                    },
                    "action": { "type": "block" }
                }));
            }
        }

        // 4. Core non-important modifier-scoped blocking rules
        for rule in &self.core_scoped_rules {
            if !rule.is_exception && !rule.options.important {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                }
            }
        }

        // 5. Exception rules (global + scoped core exceptions)
        for dom in &self.exception_domains {
            if let Some(val) = build_webkit_domain_rule(dom, true, None) {
                rules.push(val);
            }
        }
        for rule in &self.core_scoped_rules {
            if rule.is_exception {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                }
            }
        }

        // 6. Core `$important` blocking rules override standard exceptions
        for rule in &self.core_scoped_rules {
            if !rule.is_exception && rule.options.important {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                }
            }
        }

        // 7. User allowlisted sites always override all earlier rules
        append_allowlist_ignore_rule(&mut rules, &self.allowlisted_domains);

        finalize_webkit_filter_entry("ov-core-net", rules)
    }

    /// Builds the `ov-ext-net` filter containing prioritized, letter-balanced external
    /// subscription network rules so `p-z` domains are never starved by alphabetical caps.
    fn build_external_network_webkit_filter(&self) -> WebKitFilterEntry {
        let mut rules: Vec<serde_json::Value> = Vec::new();

        // 1. Prioritize external pure domains with balanced round-robin across first letters
        //    (shorter root domains first inside each bucket) so `a-z` and `0-9` get fair coverage.
        let selected_domains =
            select_balanced_domains(&self.external_domains, MAX_WEBKIT_EXT_DOMAIN_RULES);
        for dom in selected_domains {
            if let Some(val) = build_webkit_domain_rule(dom, false, None) {
                rules.push(val);
            }
        }

        // 2. External unconditional substrings (capped cleanly)
        let mut scoped_emitted = 0usize;
        for sub in self.external_substrings.iter().take(250) {
            if let Some(val) = build_webkit_pattern_rule(sub, false, None) {
                rules.push(val);
                scoped_emitted += 1;
            }
        }

        // 3. External modifier-scoped blocking rules (non-important first)
        for rule in &self.external_scoped_rules {
            if scoped_emitted >= MAX_WEBKIT_EXT_SCOPED_RULES {
                break;
            }
            if !rule.is_exception && !rule.options.important {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                    scoped_emitted += 1;
                }
            }
        }

        // Only emit exception / allowlist trailers if we actually emitted at least one block rule.
        if rules.is_empty() {
            return WebKitFilterEntry::empty("ov-ext-net");
        }

        // 4. Global & scoped exception rules
        let mut exc_emitted = 0usize;
        for dom in &self.exception_domains {
            if exc_emitted >= MAX_WEBKIT_EXT_EXCEPTION_RULES {
                break;
            }
            if let Some(val) = build_webkit_domain_rule(dom, true, None) {
                rules.push(val);
                exc_emitted += 1;
            }
        }
        for rule in &self.external_scoped_rules {
            if exc_emitted >= MAX_WEBKIT_EXT_EXCEPTION_RULES {
                break;
            }
            if rule.is_exception {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                    exc_emitted += 1;
                }
            }
        }

        // 5. External `$important` blocking rules override standard exceptions
        for rule in &self.external_scoped_rules {
            if !rule.is_exception && rule.options.important {
                if let Some(val) = build_webkit_network_rule(rule) {
                    rules.push(val);
                }
            }
        }

        // 6. User allowlisted sites always override all earlier rules
        append_allowlist_ignore_rule(&mut rules, &self.allowlisted_domains);

        finalize_webkit_filter_entry("ov-ext-net", rules)
    }

    /// Builds the `ov-cosmetic` filter containing strictly validated standard CSS2/CSS3
    /// global and domain-scoped `css-display-none` rules.
    fn build_cosmetic_webkit_filter(&self) -> WebKitFilterEntry {
        if !self.cosmetic_enabled {
            return WebKitFilterEntry::empty("ov-cosmetic");
        }

        let mut rules: Vec<serde_json::Value> = Vec::new();

        // 1. Core global cosmetic selectors first (built-in + custom)
        let core_global: Vec<&str> = self
            .core_global_selectors
            .iter()
            .map(String::as_str)
            .filter(|s| is_valid_webkit_css_selector(s))
            .collect();
        for chunk in core_global.chunks(40) {
            rules.push(serde_json::json!({
                "trigger": { "url-filter": ".*" },
                "action": {
                    "type": "css-display-none",
                    "selector": chunk.join(", ")
                }
            }));
        }

        // 2. External global cosmetic selectors (strictly validated)
        let remaining_global = MAX_WEBKIT_GLOBAL_SELECTORS.saturating_sub(core_global.len());
        if remaining_global > 0 {
            let ext_global: Vec<&str> = self
                .external_global_selectors
                .iter()
                .map(String::as_str)
                .filter(|s| is_valid_webkit_css_selector(s))
                .take(remaining_global)
                .collect();
            for chunk in ext_global.chunks(40) {
                rules.push(serde_json::json!({
                    "trigger": { "url-filter": ".*" },
                    "action": {
                        "type": "css-display-none",
                        "selector": chunk.join(", ")
                    }
                }));
            }
        }

        // 3. Domain-scoped cosmetic selectors (core custom first, then balanced external)
        let mut emitted_domain_groups = 0usize;
        for (dom, sels) in &self.core_domain_selectors {
            if emitted_domain_groups >= MAX_WEBKIT_DOMAIN_COSMETIC_GROUPS {
                break;
            }
            if let Some(if_dom) = to_webkit_if_domain(dom) {
                let valid_sels: Vec<&str> = sels
                    .iter()
                    .map(String::as_str)
                    .filter(|s| is_valid_webkit_css_selector(s))
                    .take(40)
                    .collect();
                if !valid_sels.is_empty() {
                    rules.push(serde_json::json!({
                        "trigger": {
                            "url-filter": ".*",
                            "if-domain": [if_dom]
                        },
                        "action": {
                            "type": "css-display-none",
                            "selector": valid_sels.join(", ")
                        }
                    }));
                    emitted_domain_groups += 1;
                }
            }
        }

        let remaining_dom_groups =
            MAX_WEBKIT_DOMAIN_COSMETIC_GROUPS.saturating_sub(emitted_domain_groups);
        if remaining_dom_groups > 0 && !self.external_domain_selectors.is_empty() {
            let ext_keys: BTreeSet<String> = self
                .external_domain_selectors
                .keys()
                .filter(|k| !self.core_domain_selectors.contains_key(*k))
                .cloned()
                .collect();
            let chosen_keys = select_balanced_domains(&ext_keys, remaining_dom_groups);
            for dom in chosen_keys {
                if let (Some(if_dom), Some(sels)) = (
                    to_webkit_if_domain(dom),
                    self.external_domain_selectors.get(dom),
                ) {
                    let valid_sels: Vec<&str> = sels
                        .iter()
                        .map(String::as_str)
                        .filter(|s| is_valid_webkit_css_selector(s))
                        .take(40)
                        .collect();
                    if !valid_sels.is_empty() {
                        rules.push(serde_json::json!({
                            "trigger": {
                                "url-filter": ".*",
                                "if-domain": [if_dom]
                            },
                            "action": {
                                "type": "css-display-none",
                                "selector": valid_sels.join(", ")
                            }
                        }));
                    }
                }
            }
        }

        if rules.is_empty() {
            return WebKitFilterEntry::empty("ov-cosmetic");
        }

        append_allowlist_ignore_rule(&mut rules, &self.allowlisted_domains);
        finalize_webkit_filter_entry("ov-cosmetic", rules)
    }

    /// Checks whether a top-level page host is allowlisted by `config.allowlisted_domains`.
    ///
    /// Matches both exact domains (`host == d`) and subdomains (`host.ends_with(".{d}")`).
    ///
    /// # Arguments
    /// * `page_host` - Hostname of the currently loaded page (case-insensitive).
    ///
    /// # Returns
    /// `true` if the host matches an allowlisted domain, `false` otherwise.
    pub fn is_site_allowlisted(&self, page_host: &str) -> bool {
        let normalized = normalize_host(page_host);
        domain_set_matches(&self.allowlisted_domains, &normalized)
    }

    /// Evaluates whether a target network URL should be blocked by the compiled shield.
    ///
    /// Evaluation order:
    /// 1. Returns `false` immediately if `adblock_enabled` is `false`.
    /// 2. Returns `false` if `page_host` is `Some` and allowlisted via [`Self::is_site_allowlisted`].
    /// 3. Ignores non-network schemes (only evaluates `http`, `https`, `ws`, `wss`).
    /// 4. Returns `false` if the target host matches an exception domain (`@@||`) or `allowlisted_domains`.
    /// 5. Returns `true` if the target matches YouTube ad-playback stream parameters (`&oad=`/`&ctier=L`),
    ///    any blocked domain suffix, any blocked URL substring, or any domain-scoped rule matching `page_host`.
    ///
    /// # Arguments
    /// * `target_url` - Parsed target request or navigation URL.
    /// * `page_host` - Optional hostname of the initiating top-level page for site-level allowlisting.
    ///
    /// # Returns
    /// `true` if the request should be blocked, `false` if it should be permitted.
    pub fn should_block_url(&self, target_url: &tauri::Url, page_host: Option<&str>) -> bool {
        if !self.adblock_enabled {
            return false;
        }
        let norm_page_host = page_host.map(normalize_host);
        if let Some(ref ph) = norm_page_host {
            if domain_set_matches(&self.allowlisted_domains, ph) {
                return false;
            }
        }

        match target_url.scheme() {
            "http" | "https" | "ws" | "wss" => {}
            _ => return false,
        }

        let target_host = target_url
            .host_str()
            .map(normalize_host)
            .unwrap_or_default();

        if !target_host.is_empty()
            && (domain_set_matches(&self.exception_domains, &target_host)
                || domain_set_matches(&self.allowlisted_domains, &target_host))
        {
            return false;
        }

        let lower_url = target_url.as_str().to_ascii_lowercase();

        // YouTube ad videoplayback query stream markers
        if target_host.ends_with("googlevideo.com")
            && lower_url.contains("/videoplayback")
            && (lower_url.contains("&oad=")
                || lower_url.contains("?oad=")
                || lower_url.contains("&ctier=l")
                || lower_url.contains("?ctier=l"))
        {
            return true;
        }

        if !target_host.is_empty() && domain_set_matches(&self.all_blocked_domains, &target_host) {
            return true;
        }

        if !self.core_substrings.is_empty()
            && self
                .core_substrings
                .iter()
                .any(|sub| lower_url.contains(sub.as_str()))
        {
            return true;
        }

        if !self.external_substrings.is_empty()
            && self
                .external_substrings
                .iter()
                .take(128)
                .any(|sub| lower_url.contains(sub.as_str()))
        {
            return true;
        }

        // Evaluate core scoped rules (e.g. custom rules with `$third-party` or `$domain=...`)
        for rule in &self.core_scoped_rules {
            if rule.is_exception {
                continue;
            }
            if matches_scoped_rule_rust(
                rule,
                &target_host,
                &lower_url,
                norm_page_host.as_deref(),
            ) {
                return true;
            }
        }

        false
    }

    /// Serializes the active shield rules into a bounded JS-safe JSON string,
    /// always keeping built-in and custom core domains before letter-balanced external domains.
    fn serialize_payload_json(&self) -> String {
        let mut blocked_domains: Vec<&String> =
            Vec::with_capacity(self.all_blocked_domains.len().min(MAX_JS_BLOCKED_DOMAINS));
        for d in &self.core_domains {
            if blocked_domains.len() >= MAX_JS_BLOCKED_DOMAINS {
                break;
            }
            blocked_domains.push(d);
        }
        let rem = MAX_JS_BLOCKED_DOMAINS.saturating_sub(blocked_domains.len());
        if rem > 0 {
            blocked_domains.extend(select_balanced_domains(&self.external_domains, rem));
        }

        let sub_limit = self
            .all_blocked_substrings
            .len()
            .min(MAX_JS_BLOCKED_SUBSTRINGS);

        let mut global_selectors: Vec<String> = Vec::new();
        for s in &self.core_global_selectors {
            if global_selectors.len() >= MAX_JS_GLOBAL_SELECTORS {
                break;
            }
            global_selectors.push(s.clone());
        }
        for s in &self.external_global_selectors {
            if global_selectors.len() >= MAX_JS_GLOBAL_SELECTORS {
                break;
            }
            global_selectors.push(s.clone());
        }

        let mut domain_selectors: BTreeMap<&String, &Vec<String>> = BTreeMap::new();
        for (k, v) in &self.core_domain_selectors {
            if domain_selectors.len() >= MAX_JS_DOMAIN_SELECTOR_KEYS {
                break;
            }
            domain_selectors.insert(k, v);
        }
        let dom_rem = MAX_JS_DOMAIN_SELECTOR_KEYS.saturating_sub(domain_selectors.len());
        if dom_rem > 0 {
            let ext_keys: BTreeSet<String> = self
                .external_domain_selectors
                .keys()
                .filter(|k| !self.core_domain_selectors.contains_key(*k))
                .cloned()
                .collect();
            for key in select_balanced_domains(&ext_keys, dom_rem) {
                if let Some((k, v)) = self.external_domain_selectors.get_key_value(key) {
                    domain_selectors.insert(k, v);
                }
            }
        }

        let payload = ShieldJsPayload {
            adblock_enabled: self.adblock_enabled,
            cosmetic_enabled: self.cosmetic_enabled,
            block_popups: self.block_popups,
            native_filters: cfg!(target_os = "linux"),
            allowlisted_domains: &self.allowlisted_domains,
            exception_domains: &self.exception_domains,
            blocked_domains,
            blocked_substrings: &self.all_blocked_substrings[..sub_limit],
            global_selectors: &global_selectors,
            domain_selectors,
        };

        let raw = serde_json::to_string(&payload).unwrap_or_else(|_| {
            r#"{"adblockEnabled":false,"cosmeticEnabled":false,"blockPopups":false,"nativeFilters":false,"allowlistedDomains":[],"exceptionDomains":[],"blockedDomains":[],"blockedSubstrings":[],"globalSelectors":[],"domainSelectors":{}}"#.to_string()
        });

        raw.replace("</", "<\\/")
            .replace('\u{2028}', "\\u2028")
            .replace('\u{2029}', "\\u2029")
    }

    /// Builds a self-contained, idempotent DocumentStart JavaScript IIFE injected via native
    /// `WebKitUserScript` (Linux) and `initialization_script_for_all_frames` (cross-platform).
    ///
    /// Installs guarded wrappers (`window.__OV_SHIELD_INSTALLED`) around:
    /// - `window.fetch`, `Response.prototype.json`, `Response.prototype.text`, `JSON.parse`
    /// - `XMLHttpRequest.prototype.open`/`send`, `navigator.sendBeacon`, `window.open`
    /// - `Object.defineProperty` on `ytInitialPlayerResponse` & `ytInitialData`
    /// - YouTube anti-adblock enforcement dialog suppression (`ytd-enforcement-message-view-model`)
    ///   and fallback `.ad-showing` stream fast-skip/mute
    /// - `MutationObserver` pruning blocked `<script>`, `<iframe>`, and `<img>` nodes
    /// - Cosmetic `<style id="__ov_adblock_cosmetic">` injection
    /// - Safe batched block telemetry over `window.webkit.messageHandlers.ovShield`
    ///
    /// Also registers `window.__OV_SHIELD_APPLY(payload)` for instant live reconfiguration.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// JavaScript source string ready for `WebKitUserScript`, `WebviewBuilder`, or `Webview::eval`.
    pub fn build_init_script(&self) -> String {
        let payload_json = self.serialize_payload_json();
        format!(
            r#"(function(initialCfg) {{
  'use strict';
  if (typeof window.__OV_SHIELD_APPLY === 'function') {{
    window.__OV_SHIELD_APPLY(initialCfg);
    return;
  }}

  var STYLE_ID = '__ov_adblock_cosmetic';
  var state = {{
    adblockEnabled: false,
    cosmeticEnabled: false,
    blockPopups: false,
    nativeFilters: false,
    allowlistedSet: new Set(),
    exceptionSet: new Set(),
    blockedDomainSet: new Set(),
    blockedSubstrings: [],
    globalSelectors: [],
    domainSelectors: {{}}
  }};
  var observerAttached = false;
  var domHooked = false;
  var pendingCounts = {{ network: 0, script: 0, cosmetic: 0, youtube: 0 }};
  var flushTimer = null;
  var ytMutedByShield = false;
  var countedCosmeticNodes = typeof WeakSet === 'function' ? new WeakSet() : null;
  var prunedJsonObjects = typeof WeakSet === 'function' ? new WeakSet() : null;
  var cachedHost = '';
  var cachedAllowlisted = false;
  var cachedIsYouTube = false;

  function refreshHostCache() {{
    try {{
      var h = normalizeHost(window.location && window.location.hostname);
      cachedHost = h;
      cachedAllowlisted = hostInSet(h, state.allowlistedSet);
      cachedIsYouTube = h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be';
    }} catch (_) {{
      cachedHost = '';
      cachedAllowlisted = false;
      cachedIsYouTube = false;
    }}
  }}

  function flushBlockedCounts() {{
    flushTimer = null;
    try {{
      var handler =
        window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers.ovShield;
      if (!handler || typeof handler.postMessage !== 'function') {{
        pendingCounts.network = 0;
        pendingCounts.script = 0;
        pendingCounts.cosmetic = 0;
        pendingCounts.youtube = 0;
        return;
      }}
      var payload = {{
        network: pendingCounts.network,
        script: pendingCounts.script,
        cosmetic: pendingCounts.cosmetic,
        youtube: pendingCounts.youtube
      }};
      pendingCounts.network = 0;
      pendingCounts.script = 0;
      pendingCounts.cosmetic = 0;
      pendingCounts.youtube = 0;
      if (payload.network || payload.script || payload.cosmetic || payload.youtube) {{
        handler.postMessage(JSON.stringify(payload));
      }}
    }} catch (_) {{}}
  }}

  function reportBlocked(kind, amount) {{
    var n = typeof amount === 'number' && amount > 0 ? Math.min(amount, 50) : 1;
    if (kind === 'network') pendingCounts.network += n;
    else if (kind === 'cosmetic') pendingCounts.cosmetic += n;
    else if (kind === 'youtube') pendingCounts.youtube += n;
    else pendingCounts.script += n;
    if (flushTimer === null) {{
      flushTimer = window.setTimeout(flushBlockedCounts, 150);
    }}
  }}

  function normalizeHost(h) {{
    return String(h || '').trim().replace(/^\.+|\.+$/g, '').toLowerCase();
  }}

  function hostInSet(host, set) {{
    if (!host || !set || set.size === 0) return false;
    var cur = host;
    while (cur) {{
      if (set.has(cur)) return true;
      var dot = cur.indexOf('.');
      if (dot === -1) break;
      cur = cur.slice(dot + 1);
    }}
    return false;
  }}

  function isCurrentSiteAllowlisted() {{
    return cachedAllowlisted;
  }}

  function isYouTubeHost() {{
    return cachedIsYouTube;
  }}

  function resolveUrl(input) {{
    if (!input) return null;
    try {{
      var base = (window.location && window.location.href) || 'about:blank';
      if (typeof input === 'string') return new URL(input, base);
      if (typeof URL !== 'undefined' && input instanceof URL) return input;
      if (typeof Request !== 'undefined' && input instanceof Request) return new URL(input.url, base);
      if (typeof input === 'object' && typeof input.url === 'string') return new URL(input.url, base);
    }} catch (_) {{
      return null;
    }}
    return null;
  }}

  function isYouTubeAdEndpoint(parsed) {{
    if (!parsed) return false;
    var p = (parsed.pathname || '').toLowerCase();
    var h = normalizeHost(parsed.hostname);
    var href = (parsed.href || '').toLowerCase();
    if (
      p.indexOf('/api/stats/ads') !== -1 ||
      p.indexOf('/pagead/') !== -1 ||
      p.indexOf('/ptracking') !== -1 ||
      p.indexOf('/get_midroll_info') !== -1 ||
      p.indexOf('/youtubei/v1/log_event') !== -1
    ) {{
      return true;
    }}
    if (
      (h === 'googlevideo.com' || h.endsWith('.googlevideo.com')) &&
      p.indexOf('/videoplayback') !== -1 &&
      (href.indexOf('&oad=') !== -1 ||
        href.indexOf('?oad=') !== -1 ||
        href.indexOf('&ctier=l') !== -1 ||
        href.indexOf('?ctier=l') !== -1)
    ) {{
      return true;
    }}
    return false;
  }}

  function shouldBlockUrl(rawUrl) {{
    if (!state.adblockEnabled || isCurrentSiteAllowlisted()) return false;
    var parsed = resolveUrl(rawUrl);
    if (!parsed) return false;
    var proto = parsed.protocol;
    if (proto !== 'http:' && proto !== 'https:' && proto !== 'ws:' && proto !== 'wss:') {{
      return false;
    }}
    var host = normalizeHost(parsed.hostname);
    if (hostInSet(host, state.exceptionSet) || hostInSet(host, state.allowlistedSet)) {{
      return false;
    }}
    if (isYouTubeAdEndpoint(parsed)) {{
      return true;
    }}
    if (hostInSet(host, state.blockedDomainSet)) {{
      return true;
    }}
    var full = parsed.href.toLowerCase();
    var subs = state.blockedSubstrings;
    for (var i = 0; i < subs.length; i++) {{
      if (subs[i] && full.indexOf(subs[i]) !== -1) return true;
    }}
    return false;
  }}

  function collectCosmeticCss() {{
    if (!state.adblockEnabled || !state.cosmeticEnabled || isCurrentSiteAllowlisted()) {{
      return '';
    }}
    var selectors = [];
    for (var i = 0; i < state.globalSelectors.length; i++) {{
      selectors.push(state.globalSelectors[i]);
    }}
    var host = '';
    try {{
      host = normalizeHost(window.location && window.location.hostname);
    }} catch (_) {{
      host = '';
    }}
    if (host && state.domainSelectors) {{
      var keys = Object.keys(state.domainSelectors);
      for (var k = 0; k < keys.length; k++) {{
        var dom = keys[k];
        if (host === dom || (host.length > dom.length && host.endsWith('.' + dom))) {{
          var list = state.domainSelectors[dom];
          if (Array.isArray(list)) {{
            for (var j = 0; j < list.length; j++) {{
              selectors.push(list[j]);
            }}
          }}
        }}
      }}
    }}
    if (selectors.length === 0) return '';
    var cssLines = [];
    for (var s = 0; s < selectors.length; s++) {{
      var sel = String(selectors[s] || '').trim();
      if (sel) {{
        cssLines.push(sel + ' {{ display: none !important; visibility: hidden !important; }}');
      }}
    }}
    return cssLines.join('\n');
  }}

  function applyCosmeticStyle() {{
    if (typeof document === 'undefined') return;
    var existing = document.getElementById(STYLE_ID);
    // When native WebKit2GTK `ov-cosmetic` Content Blocker is active, skip injecting
    // a duplicate <style> sheet so WebKit does not recalculate CSS rules twice per frame.
    if (state.nativeFilters) {{
      if (existing && existing.parentNode) {{
        existing.parentNode.removeChild(existing);
      }}
      return;
    }}
    var css = collectCosmeticCss();
    if (!css) {{
      if (existing && existing.parentNode) {{
        existing.parentNode.removeChild(existing);
      }}
      return;
    }}
    var parent = document.head || document.documentElement;
    if (!parent) return;
    if (!existing) {{
      existing = document.createElement('style');
      existing.id = STYLE_ID;
      existing.setAttribute('type', 'text/css');
      parent.appendChild(existing);
    }}
    if (existing.textContent !== css) {{
      existing.textContent = css;
    }}
  }}

  function hasYouTubeAdMarkerText(text) {{
    if (typeof text !== 'string' || text.length < 24 || text.length > 4000000) return false;
    return (
      text.indexOf('adPlacements') !== -1 ||
      text.indexOf('playerAds') !== -1 ||
      text.indexOf('adSlots') !== -1 ||
      text.indexOf('adSlotRenderer') !== -1 ||
      text.indexOf('promotedSparklesWebRenderer') !== -1 ||
      text.indexOf('displayAdRenderer') !== -1 ||
      text.indexOf('bannerPromoRenderer') !== -1 ||
      text.indexOf('inFeedAdLayoutRenderer') !== -1 ||
      text.indexOf('enforcementMessageViewModel') !== -1 ||
      text.indexOf('adBreakHeartbeatParams') !== -1
    );
  }}

  function pruneYouTubeJson(obj) {{
    if (!obj || typeof obj !== 'object') return obj;
    if (prunedJsonObjects && prunedJsonObjects.has(obj)) return obj;
    if (prunedJsonObjects) prunedJsonObjects.add(obj);
    var removed = 0;
    function walk(node, depth) {{
      if (!node || typeof node !== 'object' || depth > 12) return;
      if (Array.isArray(node)) {{
        var len = node.length;
        if (len === 0) return;
        for (var i = len - 1; i >= 0; i--) {{
          var item = node[i];
          if (item && typeof item === 'object') {{
            if (
              item.adSlotRenderer ||
              item.promotedSparklesWebRenderer ||
              item.displayAdRenderer ||
              item.bannerPromoRenderer ||
              item.inFeedAdLayoutRenderer ||
              item.promotedVideoRenderer ||
              item.compactPromotedVideoRenderer ||
              item.statementBannerRenderer ||
              item.playerLegacyDesktopWatchAdsRenderer ||
              item.enforcementMessageViewModel ||
              (item.richItemRenderer &&
                item.richItemRenderer.content &&
                (item.richItemRenderer.content.adSlotRenderer ||
                  item.richItemRenderer.content.promotedSparklesWebRenderer ||
                  item.richItemRenderer.content.displayAdRenderer ||
                  item.richItemRenderer.content.inFeedAdLayoutRenderer))
            ) {{
              node.splice(i, 1);
              removed += 1;
              continue;
            }}
            walk(item, depth + 1);
          }}
        }}
        return;
      }}
      if (Array.isArray(node.adPlacements) && node.adPlacements.length > 0) {{
        removed += node.adPlacements.length;
        node.adPlacements = [];
      }} else if ('adPlacements' in node) {{
        node.adPlacements = [];
      }}
      if (Array.isArray(node.playerAds) && node.playerAds.length > 0) {{
        removed += node.playerAds.length;
        node.playerAds = [];
      }} else if ('playerAds' in node) {{
        node.playerAds = [];
      }}
      if (Array.isArray(node.adSlots) && node.adSlots.length > 0) {{
        removed += node.adSlots.length;
        node.adSlots = [];
      }} else if ('adSlots' in node) {{
        node.adSlots = [];
      }}
      if ('adBreakHeartbeatParams' in node) {{
        delete node.adBreakHeartbeatParams;
        removed += 1;
      }}
      if (
        node.auxiliaryUi &&
        node.auxiliaryUi.messageRenderers &&
        node.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel
      ) {{
        delete node.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
        removed += 1;
      }}
      if (node.enforcementMessageViewModel) {{
        delete node.enforcementMessageViewModel;
        removed += 1;
      }}
      var keys = Object.keys(node);
      for (var k = 0; k < keys.length; k++) {{
        var key = keys[k];
        if (key === 'responseContext' || key === 'trackingParams' || key === 'thumbnails') continue;
        var val = node[key];
        if (val && typeof val === 'object') {{
          walk(val, depth + 1);
        }}
      }}
    }}
    walk(obj, 0);
    if (removed > 0) {{
      reportBlocked('youtube', removed);
    }}
    return obj;
  }}

  function dismissYouTubeEnforcement() {{
    if (!state.adblockEnabled || isCurrentSiteAllowlisted() || !isYouTubeHost()) return;
    if (typeof document === 'undefined') return;
    try {{
      var enforcements = document.querySelectorAll('ytd-enforcement-message-view-model');
      if (enforcements.length > 0) {{
        for (var i = 0; i < enforcements.length; i++) {{
          var el = enforcements[i];
          var dialog = el.closest ? el.closest('tp-yt-paper-dialog') : null;
          if (dialog && dialog.parentNode) {{
            dialog.parentNode.removeChild(dialog);
          }} else if (el.parentNode) {{
            el.parentNode.removeChild(el);
          }}
        }}
        var backdrops = document.querySelectorAll('tp-yt-iron-overlay-backdrop');
        for (var b = 0; b < backdrops.length; b++) {{
          if (backdrops[b].parentNode) backdrops[b].parentNode.removeChild(backdrops[b]);
        }}
        if (document.body) {{
          document.body.style.overflow = '';
          document.body.removeAttribute('scroll-lock');
        }}
        var vid = document.querySelector('video.html5-main-video');
        if (vid && vid.paused) {{
          try {{ vid.play(); }} catch (_) {{}}
        }}
        reportBlocked('youtube', enforcements.length);
      }}
    }} catch (_) {{}}
  }}

  function checkDirectNode(node) {{
    if (!state.adblockEnabled || isCurrentSiteAllowlisted()) return;
    if (!node || node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === 'YTD-ENFORCEMENT-MESSAGE-VIEW-MODEL') {{
      dismissYouTubeEnforcement();
      return;
    }}
    if (
      state.cosmeticEnabled &&
      (tag === 'YTD-AD-SLOT-RENDERER' ||
        tag === 'YTD-IN-FEED-AD-LAYOUT-RENDERER' ||
        tag === 'YTD-PROMOTED-SPARKLES-WEB-RENDERER' ||
        tag === 'YTD-DISPLAY-AD-RENDERER' ||
        tag === 'YTD-BANNER-PROMO-RENDERER')
    ) {{
      try {{
        if (!countedCosmeticNodes || !countedCosmeticNodes.has(node)) {{
          if (countedCosmeticNodes) countedCosmeticNodes.add(node);
          reportBlocked(isYouTubeHost() ? 'youtube' : 'cosmetic', 1);
        }}
        if (node.parentNode) node.parentNode.removeChild(node);
      }} catch (_) {{}}
      return;
    }}
    if (!state.nativeFilters && (tag === 'SCRIPT' || tag === 'IFRAME' || tag === 'IMG')) {{
      var src = node.getAttribute && node.getAttribute('src');
      if (src && shouldBlockUrl(src)) {{
        try {{
          if (tag === 'SCRIPT') node.type = 'javascript/blocked';
          node.removeAttribute('src');
          if (node.parentNode) node.parentNode.removeChild(node);
          reportBlocked('script', 1);
        }} catch (_) {{}}
      }}
    }}
  }}

  function sweepDom() {{
    if (!state.adblockEnabled || isCurrentSiteAllowlisted()) return;
    if (typeof document === 'undefined' || !document.documentElement) return;
    if (!state.nativeFilters) {{
      try {{
        var resNodes = document.querySelectorAll('script[src],iframe[src],img[src]');
        for (var r = 0; r < resNodes.length; r++) {{
          checkDirectNode(resNodes[r]);
        }}
      }} catch (_) {{}}
    }}
    if (isYouTubeHost()) {{
      dismissYouTubeEnforcement();
      try {{
        var ytAds = document.querySelectorAll(
          'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer, ytd-display-ad-renderer, ytd-banner-promo-renderer'
        );
        for (var y = 0; y < ytAds.length; y++) {{
          checkDirectNode(ytAds[y]);
        }}
      }} catch (_) {{}}
    }}
    if (state.cosmeticEnabled) {{
      try {{
        var adNodes = document.querySelectorAll(
          '.adsbygoogle, ins.adsbygoogle, [id^="div-gpt-ad"], [data-ad-slot], .ad-banner, .ad-slot, .eclick-ad, .admicro-ad'
        );
        var newlyHidden = 0;
        for (var i = 0; i < adNodes.length; i++) {{
          var n = adNodes[i];
          if (!countedCosmeticNodes || !countedCosmeticNodes.has(n)) {{
            if (countedCosmeticNodes) countedCosmeticNodes.add(n);
            newlyHidden += 1;
          }}
        }}
        if (newlyHidden > 0) reportBlocked('cosmetic', newlyHidden);
      }} catch (_) {{}}
    }}
  }}

  function ensureObserver() {{
    if (observerAttached || typeof document === 'undefined' || !document.documentElement) return;
    if (typeof MutationObserver !== 'function') return;
    // On Linux with native C++ WebKit Content Blockers, only attach the lightweight
    // DOM observer on YouTube (to strip dynamically inserted ad-slot custom elements).
    if (state.nativeFilters && !isYouTubeHost()) return;
    try {{
      var observer = new MutationObserver(function(mutations) {{
        if (!state.adblockEnabled || isCurrentSiteAllowlisted()) return;
        for (var i = 0; i < mutations.length; i++) {{
          var added = mutations[i].addedNodes;
          if (!added || !added.length) continue;
          for (var j = 0; j < added.length; j++) {{
            checkDirectNode(added[j]);
          }}
        }}
      }});
      observer.observe(document.documentElement, {{
        childList: true,
        subtree: true
      }});
      observerAttached = true;
    }} catch (_) {{}}
  }}

  function ensureDomReadyHooks() {{
    applyCosmeticStyle();
    ensureObserver();
    if (!domHooked && typeof document !== 'undefined') {{
      domHooked = true;
      var onReady = function() {{
        applyCosmeticStyle();
        ensureObserver();
        sweepDom();
      }};
      if (document.readyState === 'loading') {{
        document.addEventListener('DOMContentLoaded', onReady, {{ once: true }});
      }} else {{
        sweepDom();
      }}
    }}
  }}

  function installYouTubeGuards() {{
    if (!isYouTubeHost()) return;
    if (!window.__OV_YT_PROPS_HOOKED) {{
      window.__OV_YT_PROPS_HOOKED = true;
      var ytProps = ['ytInitialPlayerResponse', 'ytInitialData'];
      for (var p = 0; p < ytProps.length; p++) {{
        (function(propName) {{
          try {{
            var currentVal = window[propName];
            if (currentVal && state.adblockEnabled && !isCurrentSiteAllowlisted()) {{
              pruneYouTubeJson(currentVal);
            }}
            Object.defineProperty(window, propName, {{
              configurable: true,
              enumerable: true,
              get: function() {{ return currentVal; }},
              set: function(nextVal) {{
                if (nextVal && state.adblockEnabled && !isCurrentSiteAllowlisted()) {{
                  try {{ pruneYouTubeJson(nextVal); }} catch (_) {{}}
                }}
                currentVal = nextVal;
              }}
            }});
          }} catch (_) {{}}
        }})(ytProps[p]);
      }}
    }}

    if (!window.__OV_YT_SKIPPER) {{
      window.__OV_YT_SKIPPER = window.setInterval(function() {{
        if (!state.adblockEnabled || isCurrentSiteAllowlisted()) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        try {{
          var enforcement = document.querySelector('ytd-enforcement-message-view-model');
          if (enforcement) dismissYouTubeEnforcement();
          var player = document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting');
          if (player) {{
            var video = player.querySelector('video');
            if (video) {{
              if (!video.muted) {{
                video.muted = true;
                ytMutedByShield = true;
              }}
              if (isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.05) {{
                video.currentTime = video.duration;
              }}
              video.playbackRate = 16;
            }}
            var skipBtns = player.querySelectorAll(
              '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-overlay-close-button'
            );
            for (var i = 0; i < skipBtns.length; i++) {{
              try {{ skipBtns[i].click(); }} catch (_) {{}}
            }}
            reportBlocked('youtube', 1);
          }} else if (ytMutedByShield) {{
            var v = document.querySelector('.html5-video-player video');
            if (v) {{
              ytMutedByShield = false;
              v.muted = false;
              if (v.playbackRate > 2) v.playbackRate = 1;
            }}
          }}
        }} catch (_) {{}}
      }}, 900);
    }}
  }}

  function installWrappers() {{
    if (window.__OV_SHIELD_INSTALLED) return;
    window.__OV_SHIELD_INSTALLED = true;

    // 1. JSON.parse interception for YouTube ad/enforcement payloads (fast length + marker gate)
    if (typeof JSON !== 'undefined' && typeof JSON.parse === 'function') {{
      var origJsonParse = JSON.parse;
      JSON.parse = function(text, reviver) {{
        var parsed = origJsonParse.apply(this, arguments);
        if (
          parsed &&
          typeof parsed === 'object' &&
          state.adblockEnabled &&
          !isCurrentSiteAllowlisted() &&
          isYouTubeHost() &&
          hasYouTubeAdMarkerText(text)
        ) {{
          try {{ pruneYouTubeJson(parsed); }} catch (_) {{}}
        }}
        return parsed;
      }};
    }}

    // 2. Response.prototype.json & Response.prototype.text interception for YouTube
    if (typeof Response !== 'undefined' && Response.prototype) {{
      var origRespJson = Response.prototype.json;
      if (typeof origRespJson === 'function') {{
        Response.prototype.json = function() {{
          var p = origRespJson.apply(this, arguments);
          if (!state.adblockEnabled || isCurrentSiteAllowlisted() || !isYouTubeHost()) {{
            return p;
          }}
          return p.then(function(data) {{
            if (data && typeof data === 'object') {{
              try {{ pruneYouTubeJson(data); }} catch (_) {{}}
            }}
            return data;
          }});
        }};
      }}
      var origRespText = Response.prototype.text;
      if (typeof origRespText === 'function') {{
        Response.prototype.text = function() {{
          var p = origRespText.apply(this, arguments);
          if (!state.adblockEnabled || isCurrentSiteAllowlisted() || !isYouTubeHost()) {{
            return p;
          }}
          return p.then(function(txt) {{
            if (typeof txt === 'string' && txt.length <= 1500000 && hasYouTubeAdMarkerText(txt)) {{
              try {{
                var parsed = JSON.parse(txt);
                if (parsed && typeof parsed === 'object') {{
                  return JSON.stringify(pruneYouTubeJson(parsed));
                }}
              }} catch (_) {{}}
            }}
            return txt;
          }});
        }};
      }}
    }}

    // 3. window.fetch interception (rewrite only small /youtubei/v1/player responses;
    //    larger /browse & /next payloads are pruned in-place by Response.prototype.json)
    if (typeof window.fetch === 'function') {{
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {{
        if (shouldBlockUrl(input)) {{
          reportBlocked(isYouTubeHost() ? 'youtube' : 'script', 1);
          return Promise.reject(new TypeError('Blocked by Open Vault Shield'));
        }}
        if (!state.adblockEnabled || isCurrentSiteAllowlisted() || !isYouTubeHost()) {{
          return origFetch(input, init);
        }}
        var parsed = resolveUrl(input);
        var isYtPlayerApi = parsed && parsed.pathname.indexOf('/youtubei/v1/player') !== -1;
        if (!isYtPlayerApi) {{
          return origFetch(input, init);
        }}
        return origFetch(input, init).then(function(resp) {{
          try {{
            var ct = (resp.headers && resp.headers.get('content-type')) || '';
            if (ct.indexOf('application/json') === -1) return resp;
            return resp.clone().json().then(function(data) {{
              pruneYouTubeJson(data);
              var headers = new Headers(resp.headers);
              headers.delete('content-length');
              return new Response(JSON.stringify(data), {{
                status: resp.status,
                statusText: resp.statusText,
                headers: headers
              }});
            }}).catch(function() {{ return resp; }});
          }} catch (_) {{
            return resp;
          }}
        }});
      }};
    }}

    // 4. XMLHttpRequest interception
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {{
      var origOpen = XMLHttpRequest.prototype.open;
      var origSend = XMLHttpRequest.prototype.send;
      var respTextDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText');
      var respDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
      XMLHttpRequest.prototype.open = function(method, url) {{
        this.__ovShieldBlocked = shouldBlockUrl(url);
        var parsed = isYouTubeHost() ? resolveUrl(url) : null;
        this.__ovYtPrune = Boolean(
          state.adblockEnabled &&
          !isCurrentSiteAllowlisted() &&
          parsed &&
          parsed.pathname.indexOf('/youtubei/v1/player') !== -1
        );
        return origOpen.apply(this, arguments);
      }};
      XMLHttpRequest.prototype.send = function() {{
        if (this.__ovShieldBlocked) {{
          reportBlocked(isYouTubeHost() ? 'youtube' : 'script', 1);
          try {{ this.abort(); }} catch (_) {{}}
          return;
        }}
        if (this.__ovYtPrune && respTextDesc && respTextDesc.get) {{
          var xhr = this;
          var cachedPruned = null;
          var origGetText = respTextDesc.get;
          Object.defineProperty(xhr, 'responseText', {{
            configurable: true,
            get: function() {{
              var raw = origGetText.call(xhr);
              if (!raw || typeof raw !== 'string') return raw;
              if (cachedPruned !== null) return cachedPruned;
              try {{
                cachedPruned = JSON.stringify(pruneYouTubeJson(JSON.parse(raw)));
                return cachedPruned;
              }} catch (_) {{
                return raw;
              }}
            }}
          }});
          if (respDesc && respDesc.get) {{
            var origGetResp = respDesc.get;
            Object.defineProperty(xhr, 'response', {{
              configurable: true,
              get: function() {{
                var raw = origGetResp.call(xhr);
                if (typeof raw === 'string') return xhr.responseText;
                if (raw && typeof raw === 'object') {{
                  try {{ return pruneYouTubeJson(raw); }} catch (_) {{ return raw; }}
                }}
                return raw;
              }}
            }});
          }}
        }}
        return origSend.apply(this, arguments);
      }};
    }}

    // 5. navigator.sendBeacon interception
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {{
      var origBeacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = function(url, data) {{
        if (shouldBlockUrl(url)) {{
          reportBlocked('script', 1);
          return false;
        }}
        return origBeacon(url, data);
      }};
    }}

    // 6. Popup blocker
    if (typeof window.open === 'function') {{
      var origOpenWindow = window.open.bind(window);
      window.open = function(url, target, features) {{
        if (state.blockPopups || (url && shouldBlockUrl(url))) {{
          reportBlocked('network', 1);
          return null;
        }}
        return origOpenWindow(url, target, features);
      }};
    }}
  }}

  function applyConfig(cfg) {{
    if (!cfg || typeof cfg !== 'object') return;
    state.adblockEnabled = Boolean(cfg.adblockEnabled);
    state.cosmeticEnabled = Boolean(cfg.cosmeticEnabled);
    state.blockPopups = Boolean(cfg.blockPopups);
    state.nativeFilters = Boolean(cfg.nativeFilters);
    state.allowlistedSet = new Set(Array.isArray(cfg.allowlistedDomains) ? cfg.allowlistedDomains : []);
    state.exceptionSet = new Set(Array.isArray(cfg.exceptionDomains) ? cfg.exceptionDomains : []);
    state.blockedDomainSet = new Set(Array.isArray(cfg.blockedDomains) ? cfg.blockedDomains : []);
    state.blockedSubstrings = Array.isArray(cfg.blockedSubstrings) ? cfg.blockedSubstrings : [];
    state.globalSelectors = Array.isArray(cfg.globalSelectors) ? cfg.globalSelectors : [];
    state.domainSelectors = (cfg.domainSelectors && typeof cfg.domainSelectors === 'object') ? cfg.domainSelectors : {{}};
    refreshHostCache();
    installYouTubeGuards();
    ensureDomReadyHooks();
  }}

  installWrappers();
  window.__OV_SHIELD_APPLY = applyConfig;
  applyConfig(initialCfg);
}})({payload_json});"#
        )
    }

    /// Builds a compact live-update JavaScript snippet that calls `window.__OV_SHIELD_APPLY(...)`
    /// if the Shield runtime is already installed in the frame.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// JavaScript snippet suitable for `Webview::eval` on active browser child webviews.
    pub fn build_live_update_script(&self) -> String {
        let payload_json = self.serialize_payload_json();
        format!(
            "if (typeof window.__OV_SHIELD_APPLY === 'function') {{ window.__OV_SHIELD_APPLY({payload_json}); }}"
        )
    }
}

/// Evaluates whether a Rust-side scoped [`NetworkRule`] matches the given request.
fn matches_scoped_rule_rust(
    rule: &NetworkRule,
    target_host: &str,
    lower_url: &str,
    page_host: Option<&str>,
) -> bool {
    // Enforce domain scoping
    if !rule.options.if_domains.is_empty() {
        let Some(ph) = page_host else {
            return false;
        };
        if !rule
            .options
            .if_domains
            .iter()
            .any(|d| host_matches_domain(ph, d))
        {
            return false;
        }
    }
    if !rule.options.unless_domains.is_empty() {
        if let Some(ph) = page_host {
            if rule
                .options
                .unless_domains
                .iter()
                .any(|d| host_matches_domain(ph, d))
            {
                return false;
            }
        }
    }
    // Enforce first-party / third-party when page_host is known
    if let (Some(lt), Some(ph)) = (rule.options.load_type, page_host) {
        let same_site = same_registrable_site(target_host, ph);
        match lt {
            LoadType::ThirdParty if same_site => return false,
            LoadType::FirstParty if !same_site => return false,
            _ => {}
        }
    }

    match &rule.kind {
        NetworkRuleKind::Domain(dom) => !target_host.is_empty() && host_matches_domain(target_host, dom),
        NetworkRuleKind::DomainPath { domain, path } => {
            !target_host.is_empty()
                && host_matches_domain(target_host, domain)
                && lower_url.contains(path.as_str())
        }
        NetworkRuleKind::UrlPattern(pat) => lower_url.contains(pat.as_str()),
    }
}

/// Checks if `host` equals `domain` or is a subdomain of `domain`.
fn host_matches_domain(host: &str, domain: &str) -> bool {
    host == domain
        || (host.len() > domain.len()
            && host.ends_with(domain)
            && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
}

/// Lightweight eTLD+1 approximation for Rust-side `$third-party` evaluation.
fn same_registrable_site(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b || host_matches_domain(a, b) || host_matches_domain(b, a) {
        return true;
    }
    let tail_a: Vec<&str> = a.rsplit('.').take(2).collect();
    let tail_b: Vec<&str> = b.rsplit('.').take(2).collect();
    tail_a.len() == 2 && tail_a == tail_b
}

/// Removes subdomains from a domain set when an ancestor domain is already present,
/// because `||example.com^` already blocks all `*.example.com` hosts.
fn deduplicate_subdomains(domains: BTreeSet<String>) -> BTreeSet<String> {
    let mut by_depth: Vec<String> = domains.into_iter().collect();
    by_depth.sort_by(|a, b| {
        let da = a.bytes().filter(|&ch| ch == b'.').count();
        let db = b.bytes().filter(|&ch| ch == b'.').count();
        da.cmp(&db).then_with(|| a.cmp(b))
    });
    let mut kept = BTreeSet::new();
    for dom in by_depth {
        if !domain_set_matches(&kept, &dom) {
            kept.insert(dom);
        }
    }
    kept
}

/// Selects up to `limit` domains using round-robin across 36 first-character buckets
/// (`a`..`z`, `0`..`9`), prioritizing shorter root domains (fewer dots) inside each bucket.
///
/// This prevents alphabetical truncation from starving `p`–`z` domains when subscribing to
/// huge hosts/EasyList filter lists.
fn select_balanced_domains<'a>(domains: &'a BTreeSet<String>, limit: usize) -> Vec<&'a String> {
    if limit == 0 || domains.is_empty() {
        return Vec::new();
    }
    if domains.len() <= limit {
        return domains.iter().collect();
    }

    let mut buckets: Vec<Vec<&'a String>> = vec![Vec::new(); 36];
    for dom in domains {
        let idx = match dom.as_bytes().first().copied() {
            Some(b'a'..=b'z') => (dom.as_bytes()[0] - b'a') as usize,
            Some(b'0'..=b'9') => 26 + (dom.as_bytes()[0] - b'0') as usize,
            _ => 0,
        };
        buckets[idx].push(dom);
    }

    // Prioritize shorter (fewer dots, shorter length) root domains inside every letter bucket.
    for bucket in &mut buckets {
        bucket.sort_by(|a, b| {
            let da = a.bytes().filter(|&c| c == b'.').count();
            let db = b.bytes().filter(|&c| c == b'.').count();
            da.cmp(&db)
                .then_with(|| a.len().cmp(&b.len()))
                .then_with(|| a.cmp(b))
        });
    }

    let mut result = Vec::with_capacity(limit);
    let mut cursors = [0usize; 36];
    loop {
        let mut progressed = false;
        for b_idx in 0..36 {
            if result.len() >= limit {
                return result;
            }
            let pos = cursors[b_idx];
            if pos < buckets[b_idx].len() {
                result.push(buckets[b_idx][pos]);
                cursors[b_idx] = pos + 1;
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
    }
    result
}

/// Finalizes a WebKit filter entry with a deterministic content hash identifier.
fn finalize_webkit_filter_entry(prefix: &str, rules: Vec<serde_json::Value>) -> WebKitFilterEntry {
    if rules.is_empty() {
        return WebKitFilterEntry::empty(prefix);
    }
    let rule_count = rules.len();
    let json = serde_json::to_string(&rules).unwrap_or_else(|_| "[]".to_string());
    if json == "[]" {
        return WebKitFilterEntry::empty(prefix);
    }
    let digest = fnv1a_64_hex(json.as_bytes());
    WebKitFilterEntry {
        id: format!("{prefix}-{digest}"),
        json,
        rule_count,
    }
}

/// Appends the top-level site allowlist `ignore-previous-rules` entry when allowlisted domains exist.
fn append_allowlist_ignore_rule(
    rules: &mut Vec<serde_json::Value>,
    allowlisted_domains: &BTreeSet<String>,
) {
    if allowlisted_domains.is_empty() || rules.is_empty() {
        return;
    }
    let domains: Vec<String> = allowlisted_domains
        .iter()
        .filter_map(|d| to_webkit_if_domain(d))
        .collect();
    if !domains.is_empty() {
        rules.push(serde_json::json!({
            "trigger": {
                "url-filter": ".*",
                "if-domain": domains
            },
            "action": { "type": "ignore-previous-rules" }
        }));
    }
}

/// Converts a normalized ASCII hostname into a WebKit `if-domain`/`unless-domain` pattern (`*example.com`).
fn to_webkit_if_domain(domain: &str) -> Option<String> {
    if !domain.is_ascii() || !is_valid_hostname(domain) {
        return None;
    }
    Some(format!("*{domain}"))
}

/// Builds a WebKit Content Blocker rule JSON object for a pure domain rule.
fn build_webkit_domain_rule(
    dom: &str,
    is_exception: bool,
    options: Option<&RuleOptions>,
) -> Option<serde_json::Value> {
    if !dom.is_ascii() || !is_valid_hostname(dom) {
        return None;
    }
    let escaped = escape_webkit_regex(dom);
    let url_filter = format!("^https?://([^/]*\\.)?{escaped}[:/?#]");
    build_webkit_rule_object(url_filter, is_exception, options)
}

/// Builds a WebKit Content Blocker rule JSON object for a URL substring/wildcard pattern.
fn build_webkit_pattern_rule(
    pattern: &str,
    is_exception: bool,
    options: Option<&RuleOptions>,
) -> Option<serde_json::Value> {
    let url_filter = sanitize_webkit_pattern_to_regex(pattern)?;
    build_webkit_rule_object(url_filter, is_exception, options)
}

/// Builds a WebKit Content Blocker rule JSON object for a structured [`NetworkRule`].
fn build_webkit_network_rule(rule: &NetworkRule) -> Option<serde_json::Value> {
    match &rule.kind {
        NetworkRuleKind::Domain(dom) => {
            build_webkit_domain_rule(dom, rule.is_exception, Some(&rule.options))
        }
        NetworkRuleKind::DomainPath { domain, path } => {
            if !domain.is_ascii() || !is_valid_hostname(domain) || !path.is_ascii() {
                return None;
            }
            let escaped_dom = escape_webkit_regex(domain);
            let path_regex = wildcard_fragment_to_webkit_regex(path)?;
            let url_filter = format!("^https?://([^/]*\\.)?{escaped_dom}{path_regex}");
            build_webkit_rule_object(url_filter, rule.is_exception, Some(&rule.options))
        }
        NetworkRuleKind::UrlPattern(pat) => {
            build_webkit_pattern_rule(pat, rule.is_exception, Some(&rule.options))
        }
    }
}

/// Assembles a validated WebKit `{ trigger, action }` JSON object.
fn build_webkit_rule_object(
    url_filter: String,
    is_exception: bool,
    options: Option<&RuleOptions>,
) -> Option<serde_json::Value> {
    if !is_valid_webkit_url_filter(&url_filter) {
        return None;
    }

    let mut trigger = serde_json::Map::new();
    trigger.insert(
        "url-filter".to_string(),
        serde_json::Value::String(url_filter),
    );

    if let Some(opts) = options {
        if let Some(lt) = opts.load_type {
            trigger.insert(
                "load-type".to_string(),
                serde_json::json!([lt.as_webkit_str()]),
            );
        }
        if !opts.resource_types.is_empty() {
            let rts: Vec<&str> = opts
                .resource_types
                .iter()
                .map(|r| r.as_webkit_str())
                .collect();
            trigger.insert("resource-type".to_string(), serde_json::json!(rts));
        }
        // WebKit forbids `if-domain` and `unless-domain` in the same trigger; prefer narrower `if-domain`.
        if !opts.if_domains.is_empty() {
            let mut if_list: Vec<String> = opts
                .if_domains
                .iter()
                .filter(|d| !opts.unless_domains.contains(*d))
                .filter_map(|d| to_webkit_if_domain(d))
                .take(MAX_WEBKIT_TRIGGER_DOMAINS)
                .collect();
            if_list.sort();
            if_list.dedup();
            if if_list.is_empty() {
                return None;
            }
            trigger.insert("if-domain".to_string(), serde_json::json!(if_list));
        } else if !opts.unless_domains.is_empty() {
            if opts.unless_domains.len() > MAX_WEBKIT_TRIGGER_DOMAINS {
                return None;
            }
            let mut unless_list: Vec<String> = opts
                .unless_domains
                .iter()
                .filter_map(|d| to_webkit_if_domain(d))
                .collect();
            unless_list.sort();
            unless_list.dedup();
            if !unless_list.is_empty() {
                trigger.insert("unless-domain".to_string(), serde_json::json!(unless_list));
            }
        }
    }

    let action_type = if is_exception {
        "ignore-previous-rules"
    } else {
        "block"
    };

    Some(serde_json::json!({
        "trigger": serde_json::Value::Object(trigger),
        "action": { "type": action_type }
    }))
}

/// Converts an EasyList substring/wildcard pattern into a WebKit-safe regex (zero `|` disjunctions).
fn sanitize_webkit_pattern_to_regex(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() < 4 || trimmed.len() > 220 || !trimmed.is_ascii() {
        return None;
    }
    // Reject raw regex rules `/.../` because they frequently contain `|`, `{n,m}`, or lookaheads.
    if trimmed.starts_with('/') && trimmed.ends_with('/') && trimmed.len() > 2 {
        return None;
    }
    let anchored_start = trimmed.starts_with('|') && !trimmed.starts_with("||");
    let core = trimmed
        .trim_start_matches('|')
        .trim_end_matches('|')
        .trim_end_matches('^');
    if core.len() < 4 {
        return None;
    }
    let body = wildcard_fragment_to_webkit_regex(core)?;
    let candidate = if anchored_start {
        format!("^{body}")
    } else {
        body
    };
    if is_valid_webkit_url_filter(&candidate) {
        Some(candidate)
    } else {
        None
    }
}

/// Escapes an EasyList path/URL fragment into a WebKit-safe regex, translating `*` to `.*`
/// and `^` separator markers to `[:/?#&]` with zero `|` disjunctions.
fn wildcard_fragment_to_webkit_regex(fragment: &str) -> Option<String> {
    if !fragment.is_ascii() || fragment.is_empty() {
        return None;
    }
    let mut out = String::with_capacity(fragment.len() + 16);
    let mut prev_wildcard = false;
    for ch in fragment.chars() {
        if !ch.is_ascii() || ch.is_ascii_control() || ch.is_ascii_whitespace() {
            return None;
        }
        if ch == '*' {
            if !prev_wildcard {
                out.push_str(".*");
                prev_wildcard = true;
            }
            continue;
        }
        prev_wildcard = false;
        if ch == '^' {
            out.push_str("[:/?#&]");
            continue;
        }
        if matches!(
            ch,
            '.' | '+' | '?' | '$' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '\\'
        ) {
            out.push('\\');
        }
        out.push(ch);
    }
    if out.is_empty() || out.len() > 480 {
        return None;
    }
    Some(out)
}

/// Strictly validates that a `url-filter` regex conforms to WebKit2GTK's Content Extension subset.
///
/// Enforces:
/// - Pure printable ASCII, non-empty, <= 512 bytes
/// - ZERO unescaped `|` disjunctions
/// - ZERO unescaped `{` / `}` repetition quantifiers
/// - ZERO `(?` lookaround / non-capturing group extensions
/// - ZERO unsupported escapes (`\1`..`\9`, `\d`, `\w`, `\s`, `\b`)
/// - ZERO non-greedy or stacked quantifiers (`*?`, `+?`, `??`, `**`)
/// - Balanced `(...)` and `[...]` with no empty groups/classes and no trailing `\`
///
/// # Arguments
/// * `regex` - Candidate WebKit `url-filter` regex string.
///
/// # Returns
/// `true` when guaranteed safe for WebKit2GTK Content Blocker compilation, `false` otherwise.
pub fn is_valid_webkit_url_filter(regex: &str) -> bool {
    if regex.is_empty() || regex.len() > 512 {
        return false;
    }
    let bytes = regex.as_bytes();
    if !bytes.iter().all(|&b| (0x20..=0x7E).contains(&b)) {
        return false;
    }

    let mut escaped = false;
    let mut in_char_class = false;
    let mut char_class_len = 0usize;
    let mut paren_depth = 0usize;
    let mut prev_was_open_paren = false;
    let mut prev_was_quantifier = false;
    let mut prev_was_start_anchor = false;

    for (idx, &b) in bytes.iter().enumerate() {
        if escaped {
            if matches!(
                b,
                b'1'..=b'9' | b'd' | b'D' | b'w' | b'W' | b's' | b'S' | b'b' | b'B'
            ) {
                return false;
            }
            escaped = false;
            if in_char_class {
                char_class_len += 1;
            }
            prev_was_open_paren = false;
            prev_was_quantifier = false;
            prev_was_start_anchor = false;
            continue;
        }

        if b == b'\\' {
            escaped = true;
            continue;
        }

        if in_char_class {
            if b == b']' {
                if char_class_len == 0 {
                    return false;
                }
                in_char_class = false;
                prev_was_open_paren = false;
                prev_was_quantifier = false;
                prev_was_start_anchor = false;
            } else if b == b'[' {
                return false;
            } else {
                char_class_len += 1;
            }
            continue;
        }

        match b {
            b'|' | b'{' | b'}' => return false,
            b'[' => {
                in_char_class = true;
                char_class_len = 0;
            }
            b']' => return false,
            b'(' => {
                if bytes.get(idx + 1) == Some(&b'?') {
                    return false;
                }
                paren_depth += 1;
                prev_was_open_paren = true;
                prev_was_quantifier = false;
                prev_was_start_anchor = false;
            }
            b')' => {
                if paren_depth == 0 || prev_was_open_paren {
                    return false;
                }
                paren_depth -= 1;
                prev_was_open_paren = false;
                prev_was_quantifier = false;
                prev_was_start_anchor = false;
            }
            b'^' => {
                if idx != 0 {
                    return false;
                }
                prev_was_start_anchor = true;
                prev_was_open_paren = false;
                prev_was_quantifier = false;
            }
            b'$' => {
                if idx + 1 != bytes.len() {
                    return false;
                }
                prev_was_open_paren = false;
                prev_was_quantifier = false;
                prev_was_start_anchor = false;
            }
            b'*' | b'+' | b'?' => {
                if idx == 0 || prev_was_open_paren || prev_was_quantifier || prev_was_start_anchor {
                    return false;
                }
                prev_was_quantifier = true;
                prev_was_open_paren = false;
                prev_was_start_anchor = false;
            }
            _ => {
                prev_was_open_paren = false;
                prev_was_quantifier = false;
                prev_was_start_anchor = false;
            }
        }
    }

    !escaped && !in_char_class && paren_depth == 0
}

/// Strictly validates that a cosmetic CSS selector is standard CSS2/CSS3 accepted by
/// WebKit2GTK's Content Extension `css-display-none` parser.
///
/// Rejects extended/procedural uBlock & Adblock Plus syntax (`:has(`, `:style(`, `:upward(`,
/// `:xpath(`, `:-abp-`, `+js(`, `matches-path`, `:has-text(`, `:remove(`, `:is(`, `:where(`),
/// non-ASCII characters, CSS escapes, invalid `.digit`/`#digit` identifiers, and unbalanced
/// quotes, brackets, or parentheses.
///
/// # Arguments
/// * `selector` - Candidate CSS selector string (without leading `##`).
///
/// # Returns
/// `true` if safe for WebKit `css-display-none`, `false` otherwise.
pub fn is_valid_webkit_css_selector(selector: &str) -> bool {
    let sel = selector.trim();
    if sel.is_empty() || sel.len() > 256 {
        return false;
    }
    if !sel.bytes().all(|b| (0x20..=0x7E).contains(&b)) {
        return false;
    }
    if sel.contains('\\') || sel.contains("/*") || sel.contains("*/") {
        return false;
    }

    let first = sel.as_bytes()[0];
    let last = sel.as_bytes()[sel.len() - 1];
    if matches!(first, b',' | b'>' | b'+' | b'~' | b'^' | b')' | b']')
        || matches!(last, b',' | b'>' | b'+' | b'~' | b'(' | b'[')
    {
        return false;
    }

    let lower = sel.to_ascii_lowercase();
    const FORBIDDEN_TOKENS: &[&str] = &[
        ":has(",
        ":has-text(",
        ":style(",
        ":upward(",
        ":xpath(",
        ":-abp-",
        "+js(",
        "matches-path",
        ":matches-css",
        ":matches-attr",
        ":matches-media",
        ":min-text-length",
        ":watch-attr",
        ":remove(",
        ":remove-attr(",
        ":remove-class(",
        ":others(",
        ":contains(",
        ":is(",
        ":where(",
        ":not(:has",
        "##",
        "#@#",
        "#$#",
        "#?#",
        "#%#",
    ];
    if FORBIDDEN_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return false;
    }

    let bytes = sel.as_bytes();
    let mut in_quote: Option<u8> = None;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut prev_non_space = 0u8;
    let mut bracket_start: Option<usize> = None;

    for (i, &b) in bytes.iter().enumerate() {
        if let Some(q) = in_quote {
            if b == q {
                in_quote = None;
            }
            continue;
        }

        match b {
            b'"' | b'\'' => {
                in_quote = Some(b);
                prev_non_space = b;
            }
            b'{' | b'}' | b';' | b'@' | b'!' => return false,
            b'(' => {
                if bracket_depth > 0 {
                    return false;
                }
                paren_depth += 1;
                prev_non_space = b;
            }
            b')' => {
                if paren_depth == 0 || prev_non_space == b'(' {
                    return false;
                }
                paren_depth -= 1;
                prev_non_space = b;
            }
            b'[' => {
                if bracket_depth > 0 {
                    return false;
                }
                bracket_depth += 1;
                bracket_start = Some(i);
                prev_non_space = b;
            }
            b']' => {
                if bracket_depth == 0 || prev_non_space == b'[' {
                    return false;
                }
                if let Some(start) = bracket_start.take() {
                    let attr_body = sel[start + 1..i].trim();
                    if !is_valid_css_attribute_expr(attr_body) {
                        return false;
                    }
                }
                bracket_depth -= 1;
                prev_non_space = b;
            }
            b',' => {
                if bracket_depth == 0 && (prev_non_space == 0 || prev_non_space == b',') {
                    return false;
                }
                prev_non_space = b;
            }
            b'.' | b'#' => {
                // Reject unescaped CSS class/ID starting with a digit (e.g. `.300x250`, `#123`)
                if bracket_depth == 0 {
                    if let Some(&next) = bytes.get(i + 1) {
                        if next.is_ascii_digit() {
                            return false;
                        }
                    } else {
                        return false;
                    }
                }
                prev_non_space = b;
            }
            b' ' => {}
            _ => {
                prev_non_space = b;
            }
        }
    }

    in_quote.is_none() && paren_depth == 0 && bracket_depth == 0
}

/// Validates the interior of a CSS `[attr]` or `[attr="val"]` expression.
fn is_valid_css_attribute_expr(expr: &str) -> bool {
    if expr.is_empty() {
        return false;
    }
    if let Some((lhs, rhs)) = expr.split_once('=') {
        let attr_name = lhs
            .trim()
            .trim_end_matches(&['^', '$', '*', '~', '|'][..])
            .trim();
        if attr_name.is_empty()
            || !attr_name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return false;
        }
        let val = rhs.trim();
        if val.is_empty() {
            return false;
        }
        // Quoted values (with optional ` i` / ` s` flag) are valid
        if val.starts_with('"') || val.starts_with('\'') {
            return true;
        }
        // Unquoted values must be pure CSS identifiers (no `/`, `.`, `:`, `?`, etc.)
        val.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    } else {
        expr.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    }
}

/// Parses EasyList / ABPVN / uBlock `$options` modifiers into [`RuleOptions`].
///
/// Returns `None` if any modifier changes the rule semantics away from standard network blocking
/// or exception matching (e.g. `$csp=`, `$removeparam=`, `$badfilter`, `$elemhide`, `$document`),
/// preventing false-positive global blocks or global unblocks.
fn parse_rule_options(opts_str: &str, is_exception: bool) -> Option<RuleOptions> {
    let trimmed = opts_str.trim();
    if trimmed.is_empty() {
        return Some(RuleOptions::default());
    }

    let mut out = RuleOptions::default();
    let mut positive_types: BTreeSet<ResourceType> = BTreeSet::new();
    let mut negated_types: BTreeSet<ResourceType> = BTreeSet::new();

    for raw_opt in trimmed.split(',') {
        let opt = raw_opt.trim();
        if opt.is_empty() {
            continue;
        }
        let lower = opt.to_ascii_lowercase();

        if let Some(dom_spec) = opt
            .strip_prefix("domain=")
            .or_else(|| opt.strip_prefix("DOMAIN="))
        {
            let mut had_positive = false;
            for tok in dom_spec.split('|') {
                let t = tok.trim();
                if t.is_empty() {
                    continue;
                }
                if let Some(neg) = t.strip_prefix('~') {
                    if neg.contains('*') {
                        continue;
                    }
                    if let Some(norm) = normalize_domain_entry(neg) {
                        out.unless_domains.push(norm);
                    }
                } else {
                    had_positive = true;
                    if t.contains('*') {
                        // Wildcard TLD like `google.*` cannot be expressed in WebKit `if-domain`.
                        continue;
                    }
                    if let Some(norm) = normalize_domain_entry(t) {
                        out.if_domains.push(norm);
                    }
                }
            }
            // Safety: if a `$domain=` rule specified only positive wildcard domains (none valid),
            // reject the rule rather than accidentally widening it to all sites!
            if had_positive && out.if_domains.is_empty() {
                return None;
            }
            continue;
        }

        // Redirect stubs on blocking rules can safely act as blocks; on exceptions skip `redirect-rule`.
        if lower.starts_with("redirect=") {
            if is_exception {
                return None;
            }
            continue;
        }

        match lower.as_str() {
            "third-party" | "3p" => out.load_type = Some(LoadType::ThirdParty),
            "~third-party" | "first-party" | "1p" => out.load_type = Some(LoadType::FirstParty),
            "important" => out.important = true,
            "match-case" => {}
            // Positive resource types
            "script" => {
                positive_types.insert(ResourceType::Script);
            }
            "image" => {
                positive_types.insert(ResourceType::Image);
            }
            "stylesheet" | "css" => {
                positive_types.insert(ResourceType::StyleSheet);
            }
            "xmlhttprequest" | "xhr" | "fetch" | "ping" | "websocket" | "other" => {
                positive_types.insert(ResourceType::Raw);
            }
            "subdocument" | "frame" => {
                positive_types.insert(ResourceType::Document);
            }
            "font" => {
                positive_types.insert(ResourceType::Font);
            }
            "media" => {
                positive_types.insert(ResourceType::Media);
            }
            "popup" | "popunder" => {
                positive_types.insert(ResourceType::Popup);
            }
            // Negated resource types
            "~script" => {
                negated_types.insert(ResourceType::Script);
            }
            "~image" => {
                negated_types.insert(ResourceType::Image);
            }
            "~stylesheet" | "~css" => {
                negated_types.insert(ResourceType::StyleSheet);
            }
            "~xmlhttprequest" | "~xhr" | "~fetch" | "~ping" | "~websocket" | "~other" => {
                negated_types.insert(ResourceType::Raw);
            }
            "~subdocument" | "~frame" => {
                negated_types.insert(ResourceType::Document);
            }
            "~font" => {
                negated_types.insert(ResourceType::Font);
            }
            "~media" => {
                negated_types.insert(ResourceType::Media);
            }
            "~document" | "~doc" | "~popup" => {
                // `~document` means subresources only; safe to keep subresource types.
            }
            // Unsupported / non-network modifiers: reject rule so semantics are never corrupted.
            _ => return None,
        }
    }

    if !positive_types.is_empty() {
        out.resource_types = positive_types.into_iter().collect();
    } else if !negated_types.is_empty() {
        out.resource_types = ResourceType::ALL_SUBRESOURCES
            .iter()
            .copied()
            .filter(|rt| !negated_types.contains(rt))
            .collect();
        if out.resource_types.is_empty() {
            return None;
        }
    }

    out.if_domains.sort();
    out.if_domains.dedup();
    out.unless_domains.sort();
    out.unless_domains.dedup();

    Some(out)
}

/// Normalizes a hostname by trimming whitespace and surrounding dots and converting to ASCII lowercase.
fn normalize_host(host: &str) -> String {
    host.trim()
        .trim_start_matches('.')
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

/// Normalizes a user-supplied allowlist or rule domain entry into a clean lowercase hostname.
fn normalize_domain_entry(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        if let Ok(parsed) = tauri::Url::parse(trimmed) {
            if let Some(host) = parsed.host_str() {
                let norm = normalize_host(host);
                if is_valid_hostname(&norm) {
                    return Some(norm);
                }
            }
        }
        return None;
    }

    let without_scheme_prefix = trimmed.trim_start_matches("*.").trim_start_matches('.');
    let host_part = without_scheme_prefix
        .split(&['/', '?', '#'][..])
        .next()
        .unwrap_or("");
    let host_no_port = host_part.split(':').next().unwrap_or("");
    let norm = normalize_host(host_no_port);
    if is_valid_hostname(&norm) {
        Some(norm)
    } else {
        None
    }
}

/// Validates that a normalized string is a plausible ASCII hostname with at least one dot.
fn is_valid_hostname(candidate: &str) -> bool {
    if candidate.is_empty() || !candidate.contains('.') || candidate.len() > 253 {
        return false;
    }
    if candidate.starts_with('-') || candidate.ends_with('-') {
        return false;
    }
    candidate
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        && !candidate.contains("..")
}

/// Returns `true` if `normalized_host` or any of its parent domain suffixes is present in `set`.
fn domain_set_matches(set: &BTreeSet<String>, normalized_host: &str) -> bool {
    if normalized_host.is_empty() || set.is_empty() {
        return false;
    }
    let mut candidate = normalized_host;
    loop {
        if set.contains(candidate) {
            return true;
        }
        match candidate.find('.') {
            Some(dot_idx) => {
                candidate = &candidate[dot_idx + 1..];
                if candidate.is_empty() {
                    return false;
                }
            }
            None => return false,
        }
    }
}

/// Splits a network rule line into `(pattern_part, optional_options_part)` using the last `$`
/// that does not appear inside a URL query string.
fn split_network_rule_options(rule: &str) -> (&str, Option<&str>) {
    match rule.rsplit_once('$') {
        Some((before, opts)) if !opts.contains('/') && !opts.is_empty() => {
            (before.trim(), Some(opts.trim()))
        }
        _ => (rule.trim(), None),
    }
}

/// Parses a single uBlock Origin / EasyList / ABPVN / Hosts filter line into `bucket`.
fn parse_rule_line(raw_line: &str, cosmetic_enabled: bool, bucket: &mut ParsedRuleBucket) {
    let line = raw_line.trim();
    if line.is_empty() {
        return;
    }

    // Ignore Adblock Plus headers and comments (`!`, `[Adblock ...]`, `# `), keeping `##` cosmetic rules.
    if line.starts_with('!') || line.starts_with('[') {
        return;
    }
    if line.starts_with("#@#")
        || line.starts_with("#?#")
        || line.starts_with("#$#")
        || line.starts_with("#%#")
    {
        return;
    }
    if line.starts_with('#') && !line.starts_with("##") {
        return;
    }

    // Ignore scriptlet injections (`##+js(...)`), HTML filters (`##^...`), and cosmetic exceptions (`#@#`).
    if line.contains("#@#") || line.contains("#?#") || line.contains("#$#") || line.contains("#%#") {
        return;
    }

    // Global cosmetic rule (`##selector`).
    if let Some(selector) = line.strip_prefix("##") {
        if cosmetic_enabled {
            let sel = selector.trim();
            if is_valid_webkit_css_selector(sel) && bucket.global_selector_seen.insert(sel.to_string())
            {
                bucket.global_selectors.push(sel.to_string());
            }
        }
        return;
    }

    // Domain-scoped cosmetic rule (`example.com##selector` or `a.com,b.com##selector`).
    if !line.starts_with("@@") && !line.starts_with("||") {
        if let Some((domains_part, selector_part)) = line.split_once("##") {
            if !domains_part.contains('/') && !domains_part.contains('*') {
                if cosmetic_enabled {
                    let sel = selector_part.trim();
                    if is_valid_webkit_css_selector(sel) {
                        for dom_raw in domains_part.split(',') {
                            let dom_trimmed = dom_raw.trim();
                            if dom_trimmed.starts_with('~') {
                                continue;
                            }
                            if let Some(norm_dom) = normalize_domain_entry(dom_trimmed) {
                                let entry = bucket.domain_selectors.entry(norm_dom).or_default();
                                if !entry.iter().any(|existing| existing == sel) {
                                    entry.push(sel.to_string());
                                }
                            }
                        }
                    }
                }
                return;
            }
        }
    }

    // Hosts-file syntax (`0.0.0.0 ads.example.com` or `127.0.0.1 tracker.example.com # comment`).
    if let Some(rest) = line
        .strip_prefix("0.0.0.0")
        .or_else(|| line.strip_prefix("127.0.0.1"))
        .or_else(|| line.strip_prefix("::1"))
    {
        if rest.starts_with(char::is_whitespace) {
            let without_comment = rest.split('#').next().unwrap_or("").trim();
            for token in without_comment.split_whitespace() {
                if let Some(norm_dom) = normalize_domain_entry(token) {
                    if !matches!(
                        norm_dom.as_str(),
                        "localhost"
                            | "localhost.localdomain"
                            | "local"
                            | "broadcasthost"
                            | "ip6-localhost"
                            | "ip6-loopback"
                    ) {
                        bucket.plain_domains.insert(norm_dom);
                    }
                }
            }
            return;
        }
    }

    // Network exception (`@@...`) or blocking rule with optional `$modifiers`.
    let (is_exception, body) = match line.strip_prefix("@@") {
        Some(rest) => (true, rest.trim()),
        None => (false, line),
    };

    let (pattern_part, opts_part) = split_network_rule_options(body);
    if pattern_part.is_empty() {
        return;
    }

    let options = match opts_part {
        Some(raw_opts) => match parse_rule_options(raw_opts, is_exception) {
            Some(parsed) => parsed,
            None => return,
        },
        None => RuleOptions::default(),
    };

    // Skip raw regex rules `/.../` cleanly.
    if pattern_part.starts_with('/') && pattern_part.ends_with('/') && pattern_part.len() > 2 {
        return;
    }

    // Classify the pattern into Domain, DomainPath, or UrlPattern.
    let kind = if let Some(rest) = pattern_part.strip_prefix("||") {
        let clean = rest.trim_end_matches('^');
        if clean.is_empty() {
            return;
        }
        if !clean.contains('/') && !clean.contains('?') && !clean.contains('*') && !clean.contains('^')
        {
            match normalize_domain_entry(clean) {
                Some(norm_dom) => NetworkRuleKind::Domain(norm_dom),
                None => return,
            }
        } else if let Some((host_seg, path_seg)) = clean.split_once('/') {
            let clean_host = host_seg.trim_end_matches('^');
            if let Some(norm_dom) = normalize_domain_entry(clean_host) {
                let path_with_slash = format!("/{}", path_seg.to_ascii_lowercase());
                if options.is_unconditional() && !is_exception && !options.important {
                    // Store clean substring (`vcmedia.vn/ads`) for fast Rust/JS matching too.
                    let sub = format!("{norm_dom}{path_with_slash}").replace('^', "");
                    if !sub.is_empty() {
                        bucket.plain_substrings.insert(sub);
                    }
                    return;
                }
                NetworkRuleKind::DomainPath {
                    domain: norm_dom,
                    path: path_with_slash,
                }
            } else {
                let sub = clean.replace('^', "").to_ascii_lowercase();
                if sub.len() < 4 {
                    return;
                }
                NetworkRuleKind::UrlPattern(sub)
            }
        } else {
            let sub = clean.replace('^', "").to_ascii_lowercase();
            if sub.len() < 4 {
                return;
            }
            NetworkRuleKind::UrlPattern(sub)
        }
    } else {
        let clean = pattern_part
            .trim_start_matches('|')
            .trim_end_matches('|')
            .trim_end_matches('^');
        if clean.is_empty() {
            return;
        }
        if !clean.contains('/')
            && !clean.contains('?')
            && !clean.contains('*')
            && !clean.contains('=')
            && !clean.contains('&')
        {
            if let Some(norm_dom) = normalize_domain_entry(clean) {
                NetworkRuleKind::Domain(norm_dom)
            } else {
                return;
            }
        } else {
            let sub = clean.replace('^', "").to_ascii_lowercase();
            if sub.len() < 4 {
                return;
            }
            NetworkRuleKind::UrlPattern(sub)
        }
    };

    if is_exception {
        // CRITICAL: Only put unconditional `@@||domain.com^` into global `exception_domains`!
        // Scoped exceptions like `@@||doubleclick.net^$domain=foo.com` stay strictly scoped.
        if options.is_unconditional() {
            if let NetworkRuleKind::Domain(dom) = kind {
                bucket.global_exception_domains.insert(dom);
                return;
            }
        }
        bucket.push_scoped(NetworkRule {
            is_exception: true,
            kind,
            options,
        });
        return;
    }

    // Blocking rule
    if options.is_unconditional() && !options.important {
        match kind {
            NetworkRuleKind::Domain(dom) => {
                bucket.plain_domains.insert(dom);
            }
            NetworkRuleKind::DomainPath { domain, path } => {
                bucket
                    .plain_substrings
                    .insert(format!("{domain}{path}").replace('^', ""));
            }
            NetworkRuleKind::UrlPattern(pat) => {
                bucket.plain_substrings.insert(pat);
            }
        }
    } else {
        bucket.push_scoped(NetworkRule {
            is_exception: false,
            kind,
            options,
        });
    }
}

/// Escapes ASCII regex metacharacters for WebKit Content Blocker `url-filter` patterns.
fn escape_webkit_regex(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 8);
    for ch in raw.chars() {
        if matches!(
            ch,
            '.' | '+' | '*' | '?' | '^' | '$' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '\\'
        ) {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Computes a deterministic 64-bit FNV-1a hexadecimal digest for arbitrary bytes.
fn fnv1a_64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// Computes a deterministic 64-bit FNV-1a hexadecimal digest for a filter list URL.
fn hash_url_hex(url: &str) -> String {
    fnv1a_64_hex(url.trim().as_bytes())
}

/// Returns the host directory used to cache downloaded browser filter lists outside user Vaults.
///
/// # Arguments
/// None.
///
/// # Returns
/// [`PathBuf`] pointing to `<app-config-dir>/browser-filters`.
pub fn filter_cache_dir() -> PathBuf {
    crate::dev_inspect::app_dev_config_dir().join("browser-filters")
}

/// Returns the deterministic local cache file path for a subscribed filter list URL.
///
/// # Arguments
/// * `url` - Normalized subscription URL.
///
/// # Returns
/// [`PathBuf`] of the cached `.txt` filter file.
pub fn filter_cache_path(url: &str) -> PathBuf {
    filter_cache_dir().join(format!("{}.txt", hash_url_hex(url)))
}

/// Extracts a human-readable title from a filter list's header comments (`! Title:` / `# Title:`),
/// falling back to the URL's hostname and filename.
///
/// # Arguments
/// * `url` - Source subscription URL.
/// * `content` - Downloaded filter list text content.
///
/// # Returns
/// Display title string for the subscribed filter list.
pub fn extract_filter_list_title(url: &str, content: &str) -> String {
    for line in content.lines().take(50) {
        let trimmed = line.trim();
        let rest = trimmed
            .strip_prefix("! Title:")
            .or_else(|| trimmed.strip_prefix("!Title:"))
            .or_else(|| trimmed.strip_prefix("# Title:"))
            .or_else(|| trimmed.strip_prefix("#Title:"));
        if let Some(title) = rest {
            let clean = title.trim();
            if !clean.is_empty() {
                return clean.chars().take(80).collect();
            }
        }
    }

    if let Ok(parsed) = tauri::Url::parse(url) {
        let host = parsed.host_str().unwrap_or("Filter List");
        let last_seg = parsed
            .path_segments()
            .and_then(|mut s| s.rfind(|seg| !seg.is_empty()));
        if let Some(seg) = last_seg {
            return format!("{host} / {seg}");
        }
        return host.to_string();
    }

    "Filter List".to_string()
}

/// Counts the number of effective network and cosmetic rules parsed from a filter list text body.
///
/// # Arguments
/// * `content` - Raw filter list text content.
///
/// # Returns
/// Total count of distinct parsed domains, URL substrings, scoped rules, exception domains,
/// and validated cosmetic rules.
pub fn count_effective_rules(content: &str) -> usize {
    let mut bucket = ParsedRuleBucket::default();
    for line in content.lines() {
        parse_rule_line(line, true, &mut bucket);
    }

    let domain_cosmetic_count: usize = bucket.domain_selectors.values().map(Vec::len).sum();
    bucket.global_exception_domains.len()
        + bucket.plain_domains.len()
        + bucket.plain_substrings.len()
        + bucket.scoped_rules.len()
        + bucket.global_selectors.len()
        + domain_cosmetic_count
}

/// Persists downloaded filter list text to the local cache directory and returns its parsed rule count.
///
/// # Arguments
/// * `url` - Subscription URL acting as the cache key.
/// * `content` - Downloaded filter list text content.
///
/// # Returns
/// `Ok(rule_count)` indicating how many effective rules were parsed from `content`.
///
/// # Errors
/// Returns `Err` if creating the cache directory or writing the cache file fails.
pub fn save_cached_filter_list(url: &str, content: &str) -> Result<usize, String> {
    let dir = filter_cache_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating filter cache directory: {e}"))?;
    let path = filter_cache_path(url);
    fs::write(&path, content.as_bytes())
        .map_err(|e| format!("Failed writing filter list cache file: {e}"))?;
    Ok(count_effective_rules(content))
}

/// Reads a previously cached filter list text file for `url`, if present on disk.
///
/// # Arguments
/// * `url` - Subscription URL acting as the cache key.
///
/// # Returns
/// `Some(content)` if cached on disk and readable as UTF-8, otherwise `None`.
pub fn load_cached_filter_list(url: &str) -> Option<String> {
    let path = filter_cache_path(url);
    fs::read_to_string(path).ok()
}

/// Deletes the locally cached filter list file associated with `url`, if present.
///
/// # Arguments
/// * `url` - Subscription URL to purge from disk cache.
///
/// # Returns
/// `Ok(())` whether the cache file existed or was already absent.
///
/// # Errors
/// Returns `Err` only if deleting an existing file fails due to an OS I/O error.
pub fn delete_cached_filter_list(url: &str) -> Result<(), String> {
    let path = filter_cache_path(url);
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|e| format!("Failed removing cached filter list: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> tauri::Url {
        tauri::Url::parse(s).expect("valid test URL")
    }

    fn assert_valid_webkit_json(json_str: &str) {
        let parsed: serde_json::Value =
            serde_json::from_str(json_str).expect("WebKit content blocker JSON must parse");
        let arr = parsed.as_array().expect("WebKit rules must be a JSON array");
        for entry in arr {
            let trigger = entry
                .get("trigger")
                .and_then(|v| v.as_object())
                .expect("every rule must have trigger object");
            let uf = trigger
                .get("url-filter")
                .and_then(|v| v.as_str())
                .expect("every trigger must have url-filter");
            assert!(
                is_valid_webkit_url_filter(uf),
                "invalid WebKit url-filter: {uf}"
            );
            assert!(
                !(trigger.contains_key("if-domain") && trigger.contains_key("unless-domain")),
                "trigger must not have both if-domain and unless-domain: {entry}"
            );
            if let Some(sel) = entry.pointer("/action/selector").and_then(|v| v.as_str()) {
                for piece in sel.split(", ") {
                    assert!(
                        is_valid_webkit_css_selector(piece),
                        "invalid WebKit css-display-none selector: {piece}"
                    );
                }
            }
        }
    }

    #[test]
    fn default_config_matches_expected_schema_defaults() {
        let cfg = BrowserEngineConfig::default();
        assert!(cfg.adblock_enabled);
        assert!(cfg.easy_list_enabled);
        assert!(cfg.easy_privacy_enabled);
        assert!(cfg.cosmetic_filtering_enabled);
        assert!(cfg.block_popups);
        assert!(!cfg.incognito);
        assert!(cfg.user_agent.is_none());
        assert!(cfg.allowlisted_domains.is_empty());
        assert!(cfg.custom_rules.is_empty());

        let parsed: BrowserEngineConfig =
            serde_json::from_str(r#"{"incognito": true, "blockPopups": false}"#)
                .expect("partial JSON should deserialize");
        assert!(parsed.adblock_enabled);
        assert!(parsed.easy_list_enabled);
        assert!(parsed.easy_privacy_enabled);
        assert!(parsed.cosmetic_filtering_enabled);
        assert!(!parsed.block_popups);
        assert!(parsed.incognito);
    }

    #[test]
    fn blocks_easylist_easyprivacy_and_youtube_ad_urls() {
        let shield = CompiledBrowserShield::from_config(&BrowserEngineConfig::default());

        assert!(shield.should_block_url(
            &url("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"),
            Some("news.example.org")
        ));
        assert!(shield.should_block_url(
            &url("https://www.google-analytics.com/collect?v=1"),
            Some("news.example.org")
        ));
        assert!(shield.should_block_url(
            &url("https://admicro.vn/banner.js"),
            Some("vnexpress.net")
        ));
        assert!(shield.should_block_url(
            &url("https://cdn.vcmedia.vn/ads/top.js"),
            Some("dantri.com.vn")
        ));
        assert!(shield.should_block_url(
            &url("https://connect.facebook.net/en_US/fbevents.js"),
            Some("shop.example.com")
        ));
        assert!(shield.should_block_url(
            &url("https://www.youtube.com/api/stats/ads?el=adunit"),
            Some("www.youtube.com")
        ));
        assert!(shield.should_block_url(
            &url("https://www.youtube.com/youtubei/v1/log_event?alt=json"),
            Some("www.youtube.com")
        ));
        assert!(shield.should_block_url(
            &url("https://rr3---sn-test.googlevideo.com/videoplayback?expire=1&oad=1&ctier=A"),
            Some("www.youtube.com")
        ));
        assert!(shield.should_block_url(
            &url("https://rr3---sn-test.googlevideo.com/videoplayback?expire=1&ctier=L"),
            Some("www.youtube.com")
        ));
        // Normal YouTube video stream without &oad= or &ctier=L must remain allowed.
        assert!(!shield.should_block_url(
            &url("https://rr3---sn-test.googlevideo.com/videoplayback?expire=1&itag=248"),
            Some("www.youtube.com")
        ));
    }

    #[test]
    fn allows_clean_sites() {
        let shield = CompiledBrowserShield::from_config(&BrowserEngineConfig::default());

        assert!(!shield.should_block_url(&url("https://duckduckgo.com"), None));
        assert!(!shield.should_block_url(&url("https://github.com/rust-lang/rust"), None));
        assert!(!shield.should_block_url(&url("https://rust-lang.org"), Some("rust-lang.org")));
        assert!(!shield.should_block_url(&url("https://vcmedia.vn/logo.png"), Some("vcmedia.vn")));
        assert!(!shield.should_block_url(&url("about:blank"), None));
    }

    #[test]
    fn respects_site_allowlist_including_subdomains() {
        let cfg = BrowserEngineConfig {
            allowlisted_domains: vec!["example.com".into()],
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);

        assert!(shield.is_site_allowlisted("example.com"));
        assert!(shield.is_site_allowlisted("sub.example.com"));
        assert!(shield.is_site_allowlisted("DEEP.SUB.EXAMPLE.COM"));
        assert!(!shield.is_site_allowlisted("notexample.com"));

        assert!(!shield.should_block_url(
            &url("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"),
            Some("sub.example.com")
        ));
        assert!(shield.should_block_url(
            &url("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"),
            Some("other.org")
        ));
    }

    #[test]
    fn parses_easylist_modifiers_and_keeps_scoped_exceptions_local() {
        let cfg = BrowserEngineConfig {
            custom_rules: [
                "! Scoped blocking rules",
                "||tracker.example^$third-party,script,domain=news.example.com|blog.example.com",
                "||img-ad.example^$image,subdocument,xmlhttprequest,important",
                "! Scoped exception must NOT globally unblock doubleclick.net",
                "@@||doubleclick.net^$script,domain=only-this-site.example",
                "! Unsupported modifiers must be skipped cleanly, never turned into global blocks",
                "||youtube.com^$removeparam=si",
                "||github.com^$csp=script-src 'self'",
                "||vnexpress.net^$badfilter",
                "||wildcard.example^$domain=gentside.*",
            ]
            .join("\n"),
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);

        // Scoped exception did NOT leak into global exception_domains!
        assert!(!shield.exception_domains.contains("doubleclick.net"));
        assert!(shield.should_block_url(
            &url("https://googleads.g.doubleclick.net/pagead/ads"),
            Some("other-site.example")
        ));

        // Unsupported `$removeparam`, `$csp`, `$badfilter`, and wildcard-only `$domain` were NOT blocked!
        assert!(!shield.should_block_url(&url("https://www.youtube.com/watch?v=123"), None));
        assert!(!shield.should_block_url(&url("https://github.com/"), None));
        assert!(!shield.should_block_url(&url("https://vnexpress.net/"), None));
        assert!(!shield.should_block_url(&url("https://wildcard.example/x.js"), Some("any.org")));

        // Scoped blocking rule respects domain & third-party
        assert!(shield.should_block_url(
            &url("https://tracker.example/t.js"),
            Some("news.example.com")
        ));
        assert!(!shield.should_block_url(
            &url("https://tracker.example/t.js"),
            Some("unrelated.org")
        ));

        // Verify WebKit JSON encodes load-type, resource-type, and if-domain properly
        let bundle = shield.build_webkit_filter_bundles();
        assert_valid_webkit_json(&bundle.core_network.json);
        assert!(bundle.core_network.json.contains("\"load-type\":[\"third-party\"]"));
        assert!(bundle.core_network.json.contains("\"resource-type\":[\"script\"]"));
        assert!(bundle.core_network.json.contains("\"*news.example.com\""));
        assert!(bundle.core_network.json.contains("\"*only-this-site.example\""));
        assert!(bundle.core_network.json.contains("\"image\""));
        assert!(bundle.core_network.json.contains("\"document\""));
        assert!(bundle.core_network.json.contains("\"raw\""));
    }

    #[test]
    fn strictly_validates_webkit_url_filters_and_css_selectors() {
        // Valid WebKit regexes
        assert!(is_valid_webkit_url_filter(r"^https?://([^/]*\.)?doubleclick\.net[:/?#]"));
        assert!(is_valid_webkit_url_filter(r"^https?://[^/]*googlevideo\.com/videoplayback.*[?&]oad="));
        assert!(is_valid_webkit_url_filter(r"/api/stats/ads"));

        // Invalid WebKit regexes
        assert!(!is_valid_webkit_url_filter(""));
        assert!(!is_valid_webkit_url_filter(r"foo|bar")); // disjunction forbidden
        assert!(!is_valid_webkit_url_filter(r"^https?://example\.com(/|$)")); // disjunction forbidden
        assert!(!is_valid_webkit_url_filter(r"a{2,4}")); // curly quantifier forbidden
        assert!(!is_valid_webkit_url_filter(r"(?:abc)")); // non-capturing group forbidden
        assert!(!is_valid_webkit_url_filter(r"(?=abc)")); // lookahead forbidden
        assert!(!is_valid_webkit_url_filter(r"\d+")); // \d shorthand forbidden
        assert!(!is_valid_webkit_url_filter(r".*?ads")); // non-greedy forbidden
        assert!(!is_valid_webkit_url_filter(r"(unclosed"));
        assert!(!is_valid_webkit_url_filter(r"[unclosed"));
        assert!(!is_valid_webkit_url_filter(r"non-ascii-việt"));

        // Valid standard CSS2/CSS3 selectors
        assert!(is_valid_webkit_css_selector(".adsbygoogle"));
        assert!(is_valid_webkit_css_selector("div[id^=\"google_ads_\"] > iframe"));
        assert!(is_valid_webkit_css_selector("ytd-enforcement-message-view-model"));
        assert!(is_valid_webkit_css_selector("div[style=\"color: #999;\"]"));

        // Invalid / extended CSS selectors MUST be rejected
        assert!(!is_valid_webkit_css_selector(""));
        assert!(!is_valid_webkit_css_selector("div:has(> .ad)"));
        assert!(!is_valid_webkit_css_selector("body:style(overflow: auto !important)"));
        assert!(!is_valid_webkit_css_selector(".sponsor:upward(3)"));
        assert!(!is_valid_webkit_css_selector(":xpath(//div[@class='ad'])"));
        assert!(!is_valid_webkit_css_selector("div:-abp-has(.ad)"));
        assert!(!is_valid_webkit_css_selector("+js(set-constant, ad, false)"));
        assert!(!is_valid_webkit_css_selector(":matches-path(/watch) .ad"));
        assert!(!is_valid_webkit_css_selector("div:has-text(Sponsored)"));
        assert!(!is_valid_webkit_css_selector("div[unbalanced"));
        assert!(!is_valid_webkit_css_selector("div:not(.ok"));
        assert!(!is_valid_webkit_css_selector(".300x250"));
        assert!(!is_valid_webkit_css_selector("#123ad"));
    }

    #[test]
    fn splits_webkit_filters_independently_and_rejects_bad_cosmetic_rules() {
        let cfg = BrowserEngineConfig {
            allowlisted_domains: vec!["trusted.example.com".into()],
            custom_rules: [
                "||zeta-ads.test^",
                "@@||safe.doubleclick.net^",
                "##.valid-custom-ad",
                "##div:has(.bad-extended)",
                "##+js(abort-on-property-read, ads)",
                "##.broken[attr=",
                "vnexpress.net##.vne-custom-ad",
                "vnexpress.net##div:style(opacity: 0)",
            ]
            .join("\n"),
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);
        let bundle = shield.build_webkit_filter_bundles();

        assert!(bundle.core_network.id.starts_with("ov-core-net-"));
        assert!(bundle.core_network.is_non_empty());
        assert!(bundle.cosmetic.id.starts_with("ov-cosmetic-"));
        assert!(bundle.cosmetic.is_non_empty());
        // No external subscriptions configured -> external_network is cleanly empty
        assert!(!bundle.external_network.is_non_empty());

        assert_valid_webkit_json(&bundle.core_network.json);
        assert_valid_webkit_json(&bundle.cosmetic.json);

        assert!(bundle.core_network.json.contains("doubleclick\\\\.net"));
        assert!(bundle.core_network.json.contains("zeta-ads\\\\.test"));
        assert!(bundle.core_network.json.contains("googlevideo\\\\.com/videoplayback"));
        assert!(bundle.core_network.json.contains("*trusted.example.com"));

        assert!(bundle.cosmetic.json.contains(".valid-custom-ad"));
        assert!(bundle.cosmetic.json.contains(".vne-custom-ad"));
        assert!(bundle.cosmetic.json.contains("*vnexpress.net"));
        assert!(!bundle.cosmetic.json.contains(":has("));
        assert!(!bundle.cosmetic.json.contains("+js("));
        assert!(!bundle.cosmetic.json.contains(":style("));
        assert!(!bundle.cosmetic.json.contains(".broken["));
    }

    #[test]
    fn balanced_domain_selection_never_starves_p_to_z_domains() {
        let mut huge = BTreeSet::new();
        for i in 0..500 {
            huge.insert(format!("a{i:04}.ads.test"));
            huge.insert(format!("b{i:04}.ads.test"));
        }
        for ch in ['p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z'] {
            huge.insert(format!("{ch}-tracker.test"));
        }

        let selected = select_balanced_domains(&huge, 60);
        assert_eq!(selected.len(), 60);
        for ch in ['p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z'] {
            let expected = format!("{ch}-tracker.test");
            assert!(
                selected.iter().any(|d| **d == expected),
                "expected {expected} to be retained in balanced selection"
            );
        }
    }

    #[test]
    fn generates_complete_youtube_and_telemetry_init_script() {
        let cfg = BrowserEngineConfig {
            allowlisted_domains: vec!["trusted.dev".into()],
            custom_rules: "||custom-ad.example^\n##.my-ad-box\nnews.dev##.promo".into(),
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);

        let script = shield.build_init_script();
        assert!(script.starts_with("(function(initialCfg) {"));
        assert!(script.contains("window.__OV_SHIELD_APPLY"));
        assert!(script.contains("window.__OV_SHIELD_INSTALLED"));
        assert!(script.contains("JSON.parse"));
        assert!(script.contains("Response.prototype"));
        assert!(script.contains("ytInitialPlayerResponse"));
        assert!(script.contains("ytInitialData"));
        assert!(script.contains("adPlacements"));
        assert!(script.contains("playerAds"));
        assert!(script.contains("adSlots"));
        assert!(script.contains("adSlotRenderer"));
        assert!(script.contains("promotedSparklesWebRenderer"));
        assert!(script.contains("displayAdRenderer"));
        assert!(script.contains("bannerPromoRenderer"));
        assert!(script.contains("inFeedAdLayoutRenderer"));
        assert!(script.contains("ytd-enforcement-message-view-model"));
        assert!(script.contains("ad-showing"));
        assert!(script.contains("/api/stats/ads"));
        assert!(script.contains("/youtubei/v1/log_event"));
        assert!(script.contains("&oad="));
        assert!(script.contains("&ctier=l"));
        assert!(script.contains("ovShield"));
        assert!(script.contains("custom-ad.example"));
        assert!(script.contains(".my-ad-box"));
        assert!(script.contains("trusted.dev"));
        assert!(script.contains("news.dev"));

        let live_script = shield.build_live_update_script();
        assert!(live_script.contains("window.__OV_SHIELD_APPLY("));
    }

    #[test]
    fn parses_hosts_file_syntax_and_extracts_filter_list_titles() {
        let sample = [
            "! Title: ABPVN Test List",
            "! Homepage: https://abpvn.com",
            "0.0.0.0 ads.vn-sample.test",
            "127.0.0.1 tracker.vn-sample.test # inline comment",
            "127.0.0.1 localhost",
            "||banner.vn-sample.test^",
            "##.vn-ad-box",
        ]
        .join("\n");

        assert_eq!(
            extract_filter_list_title("https://abpvn.com/android/abpvn.txt", &sample),
            "ABPVN Test List"
        );
        assert_eq!(count_effective_rules(&sample), 4);

        let cfg = BrowserEngineConfig {
            easy_list_enabled: false,
            easy_privacy_enabled: false,
            custom_rules: sample,
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);
        assert!(shield.should_block_url(&url("https://ads.vn-sample.test/a.js"), None));
        assert!(shield.should_block_url(&url("https://sub.tracker.vn-sample.test/px"), None));
        assert!(shield.should_block_url(&url("https://banner.vn-sample.test/x"), None));
        assert!(!shield.should_block_url(&url("http://localhost:3000"), None));
    }

    #[test]
    fn disabling_adblock_master_switch_allows_all_urls_and_emits_empty_bundle() {
        let cfg = BrowserEngineConfig {
            adblock_enabled: false,
            ..BrowserEngineConfig::default()
        };
        let shield = CompiledBrowserShield::from_config(&cfg);

        assert!(!shield.should_block_url(
            &url("https://doubleclick.net/ad.js"),
            Some("news.example.org")
        ));
        let bundle = shield.build_webkit_filter_bundles();
        assert!(bundle.active_entries().is_empty());
        assert_eq!(shield.build_webkit_content_blocker_json(), "[]");
    }
}
