/**
 * EditVault v4.2.6 — Revera / Orpheon / Myspoti Extension (apiVersion: 1)
 *
 * Strict Timestamp & Identity Verification + Lyrics-Synced Edit Mode +
 * Request Budget Protection + No-Captcha Engine (+ NetEase 320k/FLAC + Archive.org):
 *   - Protects Revera's 120 req/min limit with an 80 req/min safety ceiling,
 *     per-track HTTP budgets (10 stream / 11 download), and a 3-minute miss cache.
 *   - Adds NetEase Cloud Music search (music.163.com) with full-length 320kbps MP3
 *     and Hi-Res FLAC resolution via api.qijieya.cn (music-api.gdstudio.xyz failover)
 *     for global catalog tracks and 2025/2026 hardstyle/slowed edits.
 *   - Keeps Internet Archive (archive.org) direct FLAC/M4A/MP3 fallback, JioSaavn,
 *     SoundCloud (streaming HLS), and Audius cleanly verified.
 *   - Skips direct YouTube InnerTube searches during bot-block cooldowns so
 *     blocked IPs switch straight to healthy proxies / No-Captcha backends.
 *   - Auto-pauses HLS-only SoundCloud downloads for 30 minutes after 2 empty
 *     MP3 scans (streaming keeps SoundCloud AAC HLS 160k enabled).
 *   - Cools down dead/410/525/HTML-challenge proxy mirrors and prioritizes
 *     Piped music_songs search.
 *   - Strict artist, title, version, speed-tier, and canonical timestamp checks
 *     (Spotify/Revera + Deezer ISRC / iTunes). Fail-closed.
 */

(function () {
  'use strict';

  var EXTENSION_ID = (myspoti.extension && myspoti.extension.id) || 'io.github.editvault.audio';
  var SPONSORBLOCK_HOST = 'https://sponsor.ajay.app';
  var YTM_SEARCH_URL = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';
  var YT_SEARCH_URL = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  var YOUTUBEI_API = 'https://youtubei.googleapis.com/youtubei/v1/';
  var YTM_SONGS_PARAMS = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';
  var JIOSAAVN_API = 'https://www.jiosaavn.com/api.php';
  var JIOSAAVN_REFERER = 'https://www.jiosaavn.com/';
  var SAAVN_REST_API = 'https://saavn.sumit.co/api/search/songs';
  var SC_HOME = 'https://soundcloud.com';
  var SC_API = 'https://api-v2.soundcloud.com';
  var AUDIUS_API = 'https://api.audius.co/v1';
  var ARCHIVE_API = 'https://archive.org';
  var NETEASE_SEARCH_URL = 'https://music.163.com/api/cloudsearch/pc';
  var NETEASE_REFERER = 'https://music.163.com/';
  var QIJIEYA_API = 'https://api.qijieya.cn/meting/';
  var GDSTUDIO_API = 'https://music-api.gdstudio.xyz/api.php';
  var DEEZER_API = 'https://api.deezer.com';
  var ITUNES_API = 'https://itunes.apple.com';
  var VISIONOS_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
  var VISITOR_CACHE_TTL_MS = 60 * 60 * 1000;
  var SC_CLIENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  var YT_BOT_COOLDOWN_MS = 5 * 60 * 1000;
  var SC_DL_HLS_COOLDOWN_MS = 30 * 60 * 1000;
  var PROXY_STREAM_COOLDOWN_MS = 10 * 60 * 1000;

  // Kept in exact sync with manifest.json actions[name="network"].hosts (29 hosts)
  var ALLOWED_HOSTS = [
    "music.youtube.com",
    "youtubei.googleapis.com",
    "www.youtube.com",
    "*.googlevideo.com",
    "sponsor.ajay.app",
    "www.jiosaavn.com",
    "saavn.sumit.co",
    "*.saavncdn.com",
    "soundcloud.com",
    "a-v2.sndcdn.com",
    "api-v2.soundcloud.com",
    "*.soundcloud.cloud",
    "*.sndcdn.com",
    "*.audius.co",
    "pipedapi.kavin.rocks",
    "pipedapi-libre.kavin.rocks",
    "pipedapi.adminforge.de",
    "api.piped.private.coffee",
    "api.piped.yt",
    "inv.nadeko.net",
    "invidious.nerdvpn.de",
    "yewtu.be",
    "api.deezer.com",
    "itunes.apple.com",
    "archive.org",
    "music.163.com",
    "api.qijieya.cn",
    "music-api.gdstudio.xyz",
    "*.music.126.net"
  ];

  // Built-in allowlisted YouTube proxy mirrors ordered by observed reliability
  var BUILTIN_PROXY_HOSTS = [
    { url: 'https://api.piped.private.coffee', flavor: 'piped' },
    { url: 'https://pipedapi.kavin.rocks', flavor: 'piped' },
    { url: 'https://pipedapi-libre.kavin.rocks', flavor: 'piped' },
    { url: 'https://pipedapi.adminforge.de', flavor: 'piped' },
    { url: 'https://api.piped.yt', flavor: 'piped' },
    { url: 'https://inv.nadeko.net', flavor: 'invidious' },
    { url: 'https://invidious.nerdvpn.de', flavor: 'invidious' },
    { url: 'https://yewtu.be', flavor: 'invidious' }
  ];

  // Cache TTLs & runtime budgets (milliseconds)
  var SEARCH_CACHE_TTL_MS = 20 * 60 * 1000;
  var MISS_CACHE_TTL_MS = 3 * 60 * 1000;
  var SPONSOR_CACHE_TTL_MS = 60 * 60 * 1000;
  var REF_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  var QUEUE_CACHE_TTL_MS = 90 * 1000;
  var HOST_COOLDOWN_MS = 10 * 60 * 1000;
  var DEAD_HOST_COOLDOWN_MS = 30 * 60 * 1000;
  var STREAM_EXPIRES_MS = 5 * 60 * 1000;
  var AUDIO_DEADLINE_MS = 9500;
  var DOWNLOAD_DEADLINE_MS = 26 * 1000;
  var HTTP_WINDOW_MS = 60 * 1000;
  var MAX_HTTP_PER_MIN = 80;
  var MAX_AUDIO_REQS = 10;
  var MAX_DOWNLOAD_REQS = 11;
  var MAX_CANDIDATES_STORED = 8;
  var MAX_DOWNLOAD_RESULTS = 10;
  var MAX_CACHE_KEYS = 60;

  // Keywords indicating a real remix or gym/YouTube edit (matched on word boundaries ONLY!)
  var EDIT_KEYWORDS = [
    'ultra slowed',
    'super slowed',
    'mega slowed',
    'slowed to perfection',
    'slowed down',
    'slowed',
    'reverb edit',
    'reverb',
    'hardstyle',
    'rawstyle',
    'uptempo',
    'frenchcore',
    'jumpstyle',
    'euphoric',
    'remix',
    'remixed',
    'extended mix',
    'extended edit',
    'extended',
    'club mix',
    'dub mix',
    'house mix',
    'radio edit',
    'sped up',
    'sped-up',
    'speed up',
    'speedup',
    'nightcore',
    'bass boosted',
    'bassboosted',
    'phonk',
    'gym mix',
    'gym',
    'agartha',
    'david laid',
    'edit',
    'flip',
    'bootleg',
    '432hz',
    '8d',
    'vip',
    'techno',
    'lofi',
    'lo-fi',
    'instrumental',
    'karaoke',
    'cover',
    'acoustic',
    'unplugged',
    'mashup',
    'demo',
    'reprise'
  ];

  // Unrequested version markers that indicate a DIFFERENT recording from the standard track
  var UNREQUESTED_VERSION_TERMS = [
    'ultra slowed',
    'super slowed',
    'mega slowed',
    'slowed down',
    'slowed',
    'reverb',
    'hardstyle',
    'rawstyle',
    'uptempo',
    'frenchcore',
    'jumpstyle',
    'remix',
    'remixed',
    'extended mix',
    'extended',
    'club mix',
    'dub mix',
    'house mix',
    'radio edit',
    'sped up',
    'sped-up',
    'speed up',
    'speedup',
    'nightcore',
    'bass boosted',
    'bassboosted',
    'phonk',
    'bootleg',
    'flip',
    'vip',
    'techno',
    'lofi',
    'lo-fi',
    'edit',
    'agartha',
    'karaoke',
    'tribute',
    'cover',
    'backing track',
    'made famous by',
    'in the style of',
    'instrumental',
    'acoustic',
    'unplugged',
    'demo',
    'lullaby',
    'music box',
    'piano version',
    'orchestral',
    '8d',
    '432hz',
    '8-bit',
    'parody',
    'chipmunk',
    'pitch shifted',
    'pitched',
    '1 hour',
    '10 hour',
    'loop',
    'mashup',
    'medley',
    'snippet',
    'preview',
    'teaser',
    'acapella',
    'a cappella',
    'reprise',
    'interlude',
    'skit',
    'outro',
    'unreleased',
    'reupload'
  ];

  // Strong edit markers safe to detect even when placed in an album or uploader field
  var STRONG_EDIT_META_TERMS = [
    'ultra slowed',
    'super slowed',
    'mega slowed',
    'slowed',
    'reverb',
    'hardstyle',
    'rawstyle',
    'uptempo',
    'frenchcore',
    'jumpstyle',
    'sped up',
    'sped-up',
    'speed up',
    'speedup',
    'nightcore',
    'phonk',
    'bass boosted',
    'bassboosted'
  ];

  // Terms penalized/rejected when "Prefer Audio/Topic uploads over Music Videos" is ON
  var VIDEO_PENALTY_TERMS = [
    'official music video',
    'music video',
    'lyric video',
    'lyrics video',
    'reaction',
    'live performance',
    'live at',
    'live ultra',
    'live session',
    'concert',
    'behind the scenes',
    'official trailer',
    'teaser',
    'podcast',
    'interview',
    'm/v'
  ];

  // Terms boosted when "Prefer Audio/Topic uploads over Music Videos" is ON
  var AUDIO_BOOST_TERMS = [
    'official audio',
    'audio only',
    'auto-generated',
    '(audio)',
    '[audio]',
    'edit audio'
  ];

  // Harmless release/upload words ignored when checking for unexpected extra song title words
  var HARMLESS_TITLE_NOISE = {
    official: true,
    audio: true,
    video: true,
    music: true,
    only: true,
    lyric: true,
    lyrics: true,
    visualizer: true,
    hq: true,
    hd: true,
    '4k': true,
    '8k': true,
    '1080p': true,
    '720p': true,
    full: true,
    song: true,
    track: true,
    explicit: true,
    remaster: true,
    remastered: true,
    album: true,
    single: true,
    version: true,
    original: true,
    deluxe: true,
    edition: true,
    special: true,
    anniversary: true,
    expanded: true,
    bonus: true,
    stereo: true,
    mono: true,
    topic: true,
    vevo: true,
    from: true,
    feat: true,
    ft: true,
    featuring: true,
    with: true,
    prod: true,
    by: true,
    the: true,
    a: true,
    an: true,
    and: true,
    of: true,
    in: true,
    on: true,
    to: true,
    for: true,
    x: true,
    vs: true,
    w: true,
    m: true,
    v: true,
    mv: true
  };

  // YTM metadata labels that are NOT artist/channel names
  var YTM_KIND_LABELS = {
    song: true,
    video: true,
    single: true,
    ep: true,
    album: true,
    episode: true,
    podcast: true,
    playlist: true,
    artist: true,
    profile: true
  };

  // In-memory host cooldown table (avoids repeated hangs on dead/challenge fallback instances)
  var deadHosts = {};

  // Sliding-window HTTP request ledger (protects Revera's 120 req/min limit)
  var httpTimestamps = [];
  var quotaBlockedUntil = 0;
  var lastQuotaHit = false;
  var currentCallRequests = 0;
  var currentCallBudget = MAX_DOWNLOAD_REQS;
  var currentBudgetHit = false;
  var lastClientTried = '-';
  var lastPlayStatus = '-';
  var lastRangeStatus = '-';
  var lastBotCheckHit = false;
  var lastVisitorResetAt = 0;
  var CLIENT_COOLDOWN_MS = 10 * 60 * 1000;
  var clientCooldowns = {};

  // Circuit breakers for repeatedly failing endpoints
  var ytBotBlockedUntil = 0;
  var scClientIdCache = '';
  var scDlHlsStreak = 0;
  var scDlHlsBlockedUntil = 0;
  var proxyStreamFailStreak = 0;
  var proxyStreamBlockedUntil = 0;

  // Remembers the last InnerTube player client that succeeded on this device/IP
  var preferredClientName = '';

  // Cached anonymous visitorData session for youtubei.googleapis.com (1 hr TTL)
  var visitorSession = null;

  // Track which video URI we already auto-skipped during the current playback start
  var lastAutoSkippedUri = '';
  var lastAutoSkippedAt = 0;

  // ---------------------------------------------------------------------------
  // 1. Feature Detection, Settings, and Logging Helpers
  // ---------------------------------------------------------------------------

  function hasFeature(name) {
    return (
      myspoti.features &&
      typeof myspoti.features.indexOf === 'function' &&
      myspoti.features.indexOf(name) >= 0
    );
  }

  function getSetting(key, fallback) {
    try {
      var val = myspoti.settings.get(key);
      return val === undefined || val === null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function getSourceMode() {
    return String(getSetting('source_mode', 'Auto (YouTube + No-Captcha)'));
  }

  function getMatchStrictness() {
    return String(getSetting('match_strictness', 'Strict (recommended — never wrong song)'));
  }

  function shouldRejectUnverified() {
    return getSetting('reject_unverified', true) !== false;
  }

  function shouldUseReferenceTimestamps() {
    return getSetting('reference_timestamps', true) !== false;
  }

  function getQualityPref() {
    return String(getSetting('quality', 'Best available'));
  }

  function shouldSkipIntros() {
    return getSetting('skip_intros', true) !== false;
  }

  function shouldPreferAudio() {
    return getSetting('prefer_audio', true) !== false;
  }

  function getCustomApiBase() {
    var raw = String(getSetting('api_base_url', '') || '').trim();
    if (!raw) return '';
    while (raw.length > 0 && raw.charAt(raw.length - 1) === '/') {
      raw = raw.slice(0, raw.length - 1);
    }
    return raw;
  }

  function getMatchPolicy() {
    var mode = getMatchStrictness().toLowerCase();
    if (mode.indexOf('loose') === 0) {
      return {
        name: 'loose',
        stdIdealMs: 5000,
        stdMaxMs: 10000,
        stdHardMaxMs: 15000,
        editIdealMs: 5000,
        editMaxMs: 10000,
        editHardMaxMs: 15000,
        stdMinScore: 72,
        editMinScore: 52,
        rejectExtraTitleWords: false,
        requireStrictArtist: false
      };
    }
    if (mode.indexOf('balanced') === 0) {
      return {
        name: 'balanced',
        stdIdealMs: 3000,
        stdMaxMs: 6000,
        stdHardMaxMs: 8000,
        editIdealMs: 2500,
        editMaxMs: 5000,
        editHardMaxMs: 7000,
        stdMinScore: 90,
        editMinScore: 65,
        rejectExtraTitleWords: true,
        requireStrictArtist: true
      };
    }
    // Default: Strict (recommended — never wrong song & keeps synced lyrics locked)
    return {
      name: 'strict',
      stdIdealMs: 2000,
      stdMaxMs: 3500,
      stdHardMaxMs: 5000,
      editIdealMs: 1500,
      editMaxMs: 3000,
      editHardMaxMs: 4500,
      stdMinScore: 105,
      editMinScore: 78,
      rejectExtraTitleWords: true,
      requireStrictArtist: true
    };
  }

  function isYtBotBlocked() {
    var now = Date.now();
    if (!ytBotBlockedUntil) {
      var stored = Number(readCache('_yt_bot_cd') || 0);
      if (stored > now) ytBotBlockedUntil = stored;
    }
    if (now < ytBotBlockedUntil) return true;
    ytBotBlockedUntil = 0;
    return false;
  }

  function markYtBotBlocked() {
    ytBotBlockedUntil = Date.now() + YT_BOT_COOLDOWN_MS;
    writeCache('_yt_bot_cd', ytBotBlockedUntil, YT_BOT_COOLDOWN_MS + 5000);
    logInfo('YouTube bot-blocked this IP; skipping YouTube for 5m and using No-Captcha backends.');
  }

  function isScDownloadHlsBlocked() {
    var now = Date.now();
    if (!scDlHlsBlockedUntil) {
      var stored = Number(readCache('_sc_dl_hls_cd') || 0);
      if (stored > now) scDlHlsBlockedUntil = stored;
    }
    if (now < scDlHlsBlockedUntil) return true;
    scDlHlsBlockedUntil = 0;
    return false;
  }

  function recordScDownloadHlsOnly() {
    scDlHlsStreak += 1;
    if (scDlHlsStreak >= 2) {
      scDlHlsBlockedUntil = Date.now() + SC_DL_HLS_COOLDOWN_MS;
      writeCache('_sc_dl_hls_cd', scDlHlsBlockedUntil, SC_DL_HLS_COOLDOWN_MS + 5000);
      logInfo('SoundCloud returned HLS-only twice on downloads; pausing SC downloads for 30m (streaming stays ON).');
    }
  }

  function isProxyStreamBlocked() {
    var now = Date.now();
    if (!proxyStreamBlockedUntil) {
      var stored = Number(readCache('_proxy_stream_cd') || 0);
      if (stored > now) proxyStreamBlockedUntil = stored;
    }
    if (now < proxyStreamBlockedUntil) return true;
    proxyStreamBlockedUntil = 0;
    return false;
  }

  function recordProxyStreamFailure() {
    proxyStreamFailStreak += 1;
    if (proxyStreamFailStreak >= 2) {
      proxyStreamBlockedUntil = Date.now() + PROXY_STREAM_COOLDOWN_MS;
      writeCache('_proxy_stream_cd', proxyStreamBlockedUntil, PROXY_STREAM_COOLDOWN_MS + 5000);
      logInfo('Proxy stream extraction failed twice; pausing proxy streams for 10m to protect request limits.');
    }
  }

  function decodeHtmlEntities(str) {
    var s = String(str || '');
    if (s.indexOf('&') === -1) return s;
    if (s.length > 4096) s = s.slice(0, 4096);
    return s
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#039;|&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }

  function logInfo(msg) {
    try {
      myspoti.log('[EditVault] ' + msg);
    } catch (e) {
      // Ignore logging errors
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Host Allowlist Guard, Cooldown Tracker & Budgeted HTTP Wrappers
  // ---------------------------------------------------------------------------

  function extractHostname(url) {
    var s = String(url || '').trim();
    if (!s || s.length > 4096) return '';
    var m = /^https?:\/\/([^\/:?#]+)/i.exec(s);
    return m ? m[1].toLowerCase() : '';
  }

  function isHttpsUrl(url) {
    var s = String(url || '').trim();
    return s.length >= 8 && s.slice(0, 8).toLowerCase() === 'https://';
  }

  function isHostAllowed(url) {
    var host = extractHostname(url);
    if (!host) return false;
    if (!isHttpsUrl(url)) return false;

    for (var i = 0; i < ALLOWED_HOSTS.length; i++) {
      var rule = String(ALLOWED_HOSTS[i] || '').toLowerCase();
      if (!rule) continue;
      if (rule === host) return true;
      if (rule.indexOf('*.') === 0) {
        var suffix = rule.slice(2);
        if (host === suffix || host.slice(-(suffix.length + 1)) === '.' + suffix) {
          return true;
        }
      }
    }
    return false;
  }

  function isPublicHttpUrl(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return false;
    var host = extractHostname(url);
    if (!host || host === 'localhost') return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return true;
  }

  function isCooldownExemptHost(host) {
    if (!host) return false;
    return (
      host === 'music.youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'youtubei.googleapis.com' ||
      host === 'sponsor.ajay.app' ||
      host === 'api.deezer.com' ||
      host === 'itunes.apple.com' ||
      host === 'www.jiosaavn.com' ||
      host === 'soundcloud.com' ||
      host === 'a-v2.sndcdn.com' ||
      host === 'api-v2.soundcloud.com' ||
      host === 'api.audius.co' ||
      host === 'archive.org' ||
      host === 'music.163.com' ||
      host === 'api.qijieya.cn' ||
      host.slice(-16) === '.googlevideo.com' ||
      host.slice(-13) === '.saavncdn.com' ||
      host.slice(-11) === '.sndcdn.com' ||
      host.slice(-10) === '.audius.co' ||
      host.slice(-14) === '.music.126.net'
    );
  }

  function isHostCoolingDown(url) {
    var host = extractHostname(url);
    if (!host) return true;
    if (isCooldownExemptHost(host)) return false;
    var until = deadHosts[host] || 0;
    if (!until) {
      var cachedUntil = Number(readCache('cd:' + host) || 0);
      if (cachedUntil > Date.now()) {
        deadHosts[host] = cachedUntil;
        return true;
      }
      return false;
    }
    if (Date.now() < until) return true;
    delete deadHosts[host];
    return false;
  }

  function markHostFailed(url, status, isChallengeHtml) {
    var host = extractHostname(url);
    if (!host) return;
    if (isCooldownExemptHost(host)) return;
    var cooldownMs = 0;
    if (isChallengeHtml || status === 404 || status === 410 || status === 403 || status === 525) {
      cooldownMs = DEAD_HOST_COOLDOWN_MS;
    } else if (status === 0 || status === 429 || status >= 500) {
      cooldownMs = HOST_COOLDOWN_MS;
    }
    if (cooldownMs > 0) {
      var until = Date.now() + cooldownMs;
      deadHosts[host] = until;
      writeCache('cd:' + host, until, cooldownMs);
    }
  }

  function pruneHttpLedger() {
    var cutoff = Date.now() - HTTP_WINDOW_MS;
    var next = [];
    for (var i = 0; i < httpTimestamps.length; i++) {
      if (httpTimestamps[i] > cutoff) next.push(httpTimestamps[i]);
    }
    httpTimestamps = next;
    return httpTimestamps.length;
  }

  function isQuotaError(msg) {
    var m = String(msg || '').toLowerCase();
    return m.indexOf('more than 120') !== -1 || m.indexOf('too many requests') !== -1;
  }

  function recordQuotaExceeded(retryMs) {
    lastQuotaHit = true;
    var waitMs = retryMs && retryMs > 0 ? retryMs : 15000;
    var until = Date.now() + waitMs;
    if (until > quotaBlockedUntil) {
      quotaBlockedUntil = until;
      writeCache('_quota_cd', quotaBlockedUntil, waitMs + 5000);
    }
  }

  function getQuotaRetryAfterMs() {
    var now = Date.now();
    if (quotaBlockedUntil > now) {
      return Math.max(10000, Math.min(60000, quotaBlockedUntil - now));
    }
    pruneHttpLedger();
    if (httpTimestamps.length > 0) {
      var releaseIn = (httpTimestamps[0] + HTTP_WINDOW_MS) - now;
      return Math.max(10000, Math.min(60000, releaseIn));
    }
    return 15000;
  }

  function hasCallBudget() {
    return currentCallRequests < currentCallBudget;
  }

  function canMakeHttpRequest() {
    var now = Date.now();
    if (!quotaBlockedUntil) {
      var cachedUntil = Number(readCache('_quota_cd') || 0);
      if (cachedUntil > now) quotaBlockedUntil = cachedUntil;
    }
    if (now < quotaBlockedUntil) {
      lastQuotaHit = true;
      return false;
    }
    if (pruneHttpLedger() >= MAX_HTTP_PER_MIN) {
      var oldest = httpTimestamps.length > 0 ? httpTimestamps[0] : now;
      recordQuotaExceeded(Math.max(5000, (oldest + HTTP_WINDOW_MS) - now));
      return false;
    }
    if (!hasCallBudget()) {
      currentBudgetHit = true;
      return false;
    }
    return true;
  }

  function resetCallDiagnostics(callBudget) {
    lastQuotaHit = false;
    lastBotCheckHit = false;
    currentBudgetHit = false;
    currentCallRequests = 0;
    currentCallBudget = callBudget || MAX_DOWNLOAD_REQS;
    lastClientTried = '-';
    lastPlayStatus = '-';
    lastRangeStatus = '-';
  }

  function safeHttpGet(url, options) {
    if (!isHostAllowed(url)) {
      logInfo('Blocked request to unallowlisted host: ' + extractHostname(url));
      return { ok: false, status: 0, blocked: true, body: '', json: function () { return null; } };
    }
    if (!canMakeHttpRequest()) {
      return { ok: false, status: 429, rateLimited: lastQuotaHit, budgetExhausted: currentBudgetHit, body: '', json: function () { return null; } };
    }
    httpTimestamps.push(Date.now());
    currentCallRequests += 1;
    try {
      var res = myspoti.http.get(url, options || { timeout: 3200 });
      if (!res.ok) markHostFailed(url, res.status, false);
      return res;
    } catch (e) {
      if (isQuotaError(e.message)) {
        recordQuotaExceeded(15000);
        logInfo('Quota guard tripped on GET (' + extractHostname(url) + '): ' + e.message);
        return { ok: false, status: 429, rateLimited: true, error: String(e.message || e), body: '', json: function () { return null; } };
      }
      markHostFailed(url, 0, false);
      logInfo('HTTP GET error (' + extractHostname(url) + '): ' + e.message);
      return { ok: false, status: 0, error: String(e.message || e), body: '', json: function () { return null; } };
    }
  }

  // Retries once on transient socket/EOF errors ("unexpected end of stream") only when budget permits.
  // Never retries timeouts or interrupted calls.
  function safeHttpGetWithRetry(url, options, deadlineMs) {
    var res = safeHttpGet(url, options);
    if (res && (res.ok || res.rateLimited || res.budgetExhausted || res.blocked || (res.status && res.status > 0))) {
      return res;
    }
    if (lastQuotaHit || currentCallRequests >= currentCallBudget - 2) return res;
    var errLower = String((res && res.error) || '').toLowerCase();
    if (errLower.indexOf('timeout') !== -1 || errLower.indexOf('timed out') !== -1 || errLower.indexOf('interrupt') !== -1) {
      return res;
    }
    if (deadlineMs && Date.now() > deadlineMs - 900) return res;
    var retryHeaders = { 'User-Agent': VISIONOS_UA, Connection: 'close', 'Accept-Encoding': 'identity' };
    if (options && options.headers) {
      for (var k in options.headers) {
        if (Object.prototype.hasOwnProperty.call(options.headers, k)) {
          retryHeaders[k] = options.headers[k];
        }
      }
    }
    var timeoutMs = options && options.timeout ? Math.min(2400, options.timeout) : 2400;
    return safeHttpGet(url, { headers: retryHeaders, timeout: timeoutMs });
  }

  function safeHttpPost(url, body, options) {
    if (!isHostAllowed(url)) {
      logInfo('Blocked POST to unallowlisted host: ' + extractHostname(url));
      return { ok: false, status: 0, blocked: true, body: '', json: function () { return null; } };
    }
    if (!canMakeHttpRequest()) {
      return { ok: false, status: 429, rateLimited: lastQuotaHit, budgetExhausted: currentBudgetHit, body: '', json: function () { return null; } };
    }
    httpTimestamps.push(Date.now());
    currentCallRequests += 1;
    try {
      var payload = typeof body === 'string' ? body : JSON.stringify(body);
      var opts = options
        ? { headers: options.headers || { 'Content-Type': 'application/json' }, timeout: options.timeout || 5000 }
        : { headers: { 'Content-Type': 'application/json' }, timeout: 5000 };
      if (opts.headers && !opts.headers['Content-Type']) {
        opts.headers['Content-Type'] = 'application/json';
      }
      var res = myspoti.http.post(url, payload, opts);
      if (!res.ok) markHostFailed(url, res.status, false);
      return res;
    } catch (e) {
      if (isQuotaError(e.message)) {
        recordQuotaExceeded(15000);
        logInfo('Quota guard tripped on POST (' + extractHostname(url) + '): ' + e.message);
        return { ok: false, status: 429, rateLimited: true, error: String(e.message || e), body: '', json: function () { return null; } };
      }
      markHostFailed(url, 0, false);
      logInfo('HTTP POST error (' + extractHostname(url) + '): ' + e.message);
      return { ok: false, status: 0, error: String(e.message || e), body: '', json: function () { return null; } };
    }
  }

  function safeParseJson(response, sourceUrl) {
    if (!response || !response.ok) return null;
    if (typeof response.body === 'string') {
      var head = response.body.slice(0, 64).replace(/^\s+/, '').toLowerCase();
      if (head.indexOf('<!doctype') === 0 || head.indexOf('<html') === 0 || head.charAt(0) === '<') {
        if (sourceUrl) markHostFailed(sourceUrl, response.status || 200, true);
        return null;
      }
    }
    try {
      return response.json();
    } catch (e) {
      if (sourceUrl) markHostFailed(sourceUrl, response.status || 200, true);
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Storage Cache (Strictly Bounded Under 512 KB Sandbox Quota)
  // ---------------------------------------------------------------------------

  function readCache(key) {
    try {
      var entry = myspoti.storage.get(key);
      if (!entry || typeof entry !== 'object') return null;
      if (entry.expiresAt && Date.now() > entry.expiresAt) {
        myspoti.storage.remove(key);
        return null;
      }
      return entry.value;
    } catch (e) {
      return null;
    }
  }

  function writeCache(key, value, ttlMs) {
    try {
      myspoti.storage.set(key, {
        value: value,
        expiresAt: Date.now() + ttlMs
      });
    } catch (e) {
      logInfo('Storage write skipped (' + key + '): ' + e.message);
    }
  }

  function clearAllCache() {
    deadHosts = {};
    clientCooldowns = {};
    preferredClientName = '';
    visitorSession = null;
    ytBotBlockedUntil = 0;
    scClientIdCache = '';
    scDlHlsStreak = 0;
    scDlHlsBlockedUntil = 0;
    proxyStreamFailStreak = 0;
    proxyStreamBlockedUntil = 0;
    quotaBlockedUntil = 0;
    var systemKeys = [
      '_best_client_v4',
      '_vd_v4',
      '_yt_bot_cd',
      '_sc_cid_v4',
      '_sc_dl_hls_cd',
      '_proxy_stream_cd',
      '_quota_cd'
    ];
    for (var s = 0; s < systemKeys.length; s++) {
      try {
        myspoti.storage.remove(systemKeys[s]);
      } catch (e) {
        // Ignore
      }
    }
    var keys = readCache('_key_index') || [];
    for (var i = 0; i < keys.length; i++) {
      try {
        myspoti.storage.remove(keys[i]);
      } catch (e) {
        // Ignore
      }
    }
    try {
      myspoti.storage.remove('_key_index');
    } catch (e) {
      // Ignore
    }
    logInfo('Cache and cooldowns cleared');
  }

  function writeTrackedCache(key, value, ttlMs) {
    var keys = readCache('_key_index') || [];
    if (keys.indexOf(key) === -1) {
      keys.push(key);
      while (keys.length > MAX_CACHE_KEYS) {
        var oldest = keys.shift();
        try {
          myspoti.storage.remove(oldest);
        } catch (e) {
          // Ignore
        }
      }
      writeCache('_key_index', keys, 24 * 60 * 60 * 1000);
    }
    writeCache(key, value, ttlMs);
  }

  // ---------------------------------------------------------------------------
  // 4. Unicode Folding, Normalization & Strict Edit-Aware Verification Engine
  // ---------------------------------------------------------------------------

  function foldUnicode(str) {
    var s = String(str || '');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code >= 0xd835 && i + 1 < s.length) {
        var low = s.charCodeAt(i + 1);
        var cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        if (cp >= 0x1d400 && cp <= 0x1d7ff) {
          var offset = cp - 0x1d400;
          var ch = '';
          if (cp >= 0x1d7ce && cp <= 0x1d7ff) {
            ch = String.fromCharCode(48 + ((cp - 0x1d7ce) % 10));
          } else {
            var idx = offset % 52;
            ch = String.fromCharCode(idx < 26 ? 65 + idx : 97 + (idx - 26));
          }
          out += ch;
          i++;
          continue;
        }
      }
      out += s.charAt(i);
    }
    return out;
  }

  function normalizeText(str) {
    var s = foldUnicode(str).toLowerCase();
    s = s.replace(/[àáâãäå]/g, 'a');
    s = s.replace(/[èéêë]/g, 'e');
    s = s.replace(/[ìíîï]/g, 'i');
    s = s.replace(/[òóôõö]/g, 'o');
    s = s.replace(/[ùúûü]/g, 'u');
    s = s.replace(/[ñ]/g, 'n');
    s = s.replace(/[ç]/g, 'c');
    s = s.replace(/[’‘\x60´]/g, "'");
    s = s.replace(/[&+]/g, ' ');
    s = s.replace(/[|•·—–_\/:;,.-]/g, ' ');
    s = s.replace(/[\(\)\[\]\{\}]/g, ' ');
    s = s.replace(/\bs\s+l\s+o\s+w\s+e\s+d\b/g, 'slowed');
    s = s.replace(/\br\s+e\s+v\s+e\s+r\s+b\b/g, 'reverb');
    s = s.replace(/[^a-z0-9'\s]/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function compactText(str) {
    return normalizeText(str).replace(/[^a-z0-9]/g, '');
  }

  function canonicalToken(tok) {
    if (tok === '4') return 'for';
    if (tok === '2') return 'to';
    if (tok === 'u') return 'you';
    if (tok === 'n') return 'and';
    if (tok === 'reeverb') return 'reverb';
    if (tok === 'reverbed') return 'reverb';
    if (tok === 'slow') return 'slowed';
    if (tok === 'hardstyles') return 'hardstyle';
    if (tok === 'remixes') return 'remix';
    return tok;
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function matchesPhrase(normText, phrase) {
    if (!normText || !phrase) return false;
    var re = new RegExp('(?:^|\\s)' + escapeRegex(phrase) + '(?:\\s|$)');
    return re.test(normText);
  }

  function tokenize(str, keepSingleDigits) {
    var norm = normalizeText(str);
    if (!norm) return [];
    var parts = norm.split(' ');
    var out = [];
    var stop = {
      the: true,
      a: true,
      an: true,
      feat: true,
      ft: true,
      featuring: true,
      official: true,
      video: true,
      audio: true,
      hq: true,
      hd: true,
      '4k': true,
      and: true,
      x: true,
      vs: true,
      with: true
    };
    for (var i = 0; i < parts.length; i++) {
      var raw = parts[i].replace(/^'+|'+$/g, '');
      if (!raw) continue;
      if (raw.length < 2) {
        if (keepSingleDigits === false) continue;
        if (raw !== '4' && raw !== '2' && raw !== 'u') continue;
      }
      var tok = canonicalToken(raw);
      if (stop[tok]) continue;
      if (out.indexOf(tok) === -1) out.push(tok);
    }
    return out;
  }

  function tokenizeArtistName(str) {
    var norm = normalizeText(str);
    if (!norm) return [];
    var parts = norm.split(' ');
    var out = [];
    var stop = {
      the: true,
      feat: true,
      ft: true,
      featuring: true,
      and: true,
      with: true,
      topic: true,
      vevo: true,
      official: true,
      music: true,
      records: true
    };
    for (var i = 0; i < parts.length; i++) {
      var raw = parts[i].replace(/^'+|'+$/g, '');
      if (!raw || raw.length < 2) continue;
      if (stop[raw]) continue;
      if (out.indexOf(raw) === -1) out.push(raw);
    }
    return out;
  }

  function isNearMatchToken(a, b) {
    if (a === b) return true;
    var minLen = a.length < b.length ? a.length : b.length;
    if (minLen < 5) return false;
    if (Math.abs(a.length - b.length) > 1) return false;

    var prev = [];
    var curr = [];
    var i;
    var j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      curr[0] = i;
      var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var del = prev[j] + 1;
        var ins = curr[j - 1] + 1;
        var sub = prev[j - 1] + cost;
        var best = del < ins ? del : ins;
        if (sub < best) best = sub;
        curr[j] = best;
        if (best < rowMin) rowMin = best;
      }
      if (rowMin > 1) return false;
      for (j = 0; j <= b.length; j++) prev[j] = curr[j];
    }
    return prev[b.length] <= 1;
  }

  function arrayContainsToken(tokens, target, allowFuzzy) {
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i] === target) return true;
      if (allowFuzzy && isNearMatchToken(tokens[i], target)) return true;
    }
    return false;
  }

  function stripCollabTags(title) {
    var t = String(title || '');
    // Require collab marker at the START of the bracket so "(Slowed + Reverb with Bass)" stays intact
    t = t.replace(/[\(\[]\s*(?:feat\.?|ft\.?|featuring|with|w\/|w\.|from|prod\.?)\b[^\)\]]*[\)\]]/gi, ' ');
    t = t.replace(/\s+-\s*(?:feat\.?|ft\.?|featuring|with|w\/|prod\.?)\s+.*$/i, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  function stripHarmlessReleaseTags(title) {
    var t = stripCollabTags(title);
    t = t.replace(/[\(\[][^\)\]]*\b(deluxe(\s+edition)?|special\s+edition|anniversary(\s+edition)?|expanded(\s+edition)?|bonus\s+track|explicit|album\s+version|single\s+version|original\s+version|original\s+mix|remaster(ed)?(\s+\d{4})?|official\s+(audio|video|music\s+video|lyric\s+video|visualizer)|audio\s+only|hq|hd|4k|stereo|mono|full\s+song|lyrics?)[^\)\]]*[\)\]]/gi, ' ');
    t = t.replace(/\s*-\s*(deluxe(\s+edition)?|special\s+edition|anniversary(\s+edition)?|expanded(\s+edition)?|remaster(ed)?(\s+\d{4})?|official\s+(audio|video|music\s+video|lyric\s+video|visualizer)|audio\s+only|explicit)\s*$/gi, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  function detectEditKeywords(title) {
    var cleaned = stripHarmlessReleaseTags(title);
    var norm = normalizeText(cleaned);
    var found = [];
    for (var i = 0; i < EDIT_KEYWORDS.length; i++) {
      var kw = EDIT_KEYWORDS[i];
      if (matchesPhrase(norm, kw) && found.indexOf(kw) === -1) {
        found.push(kw);
      }
    }
    return found;
  }

  function detectUnrequestedVersions(queryTitle, candTitle, candAlbum, queryAlbum) {
    var qNorm = normalizeText(stripHarmlessReleaseTags(queryTitle) + ' ' + String(queryAlbum || ''));
    var cTitleNorm = normalizeText(stripHarmlessReleaseTags(candTitle));
    var cAlbumNorm = normalizeText(stripHarmlessReleaseTags(candAlbum));
    var cHay = (cTitleNorm + ' ' + cAlbumNorm).trim();
    var hits = [];

    for (var i = 0; i < UNREQUESTED_VERSION_TERMS.length; i++) {
      var term = UNREQUESTED_VERSION_TERMS[i];
      if (matchesPhrase(qNorm, term)) continue;
      if (matchesPhrase(cHay, term) && hits.indexOf(term) === -1) {
        hits.push(term);
      }
    }

    if (!matchesPhrase(qNorm, 'clean')) {
      if (/[\(\[]\s*clean(\s+version|\s+edit)?\s*[\)\]]|\s-\s*clean(\s+version|\s+edit)?\s*$/i.test(String(candTitle || ''))) {
        hits.push('clean');
      }
    }

    return hits;
  }

  function stripEditSuffix(title) {
    var t = stripHarmlessReleaseTags(title);
    t = t.replace(/[\(\[][^\)\]]*\b(slowed|reverb|hardstyle|sped\s*up|speed\s*up|remix|remixed|extended|edit|agartha|nightcore|bootleg|flip|vip|karaoke|cover|acoustic|unplugged|audio|official|video|lyric|lyrics|feat\.|ft\.|clean|explicit|live|demo|instrumental|version|mix)\b[^\)\]]*[\)\]]/gi, ' ');
    t = t.replace(/\s*-\s*(slowed|reverb|hardstyle|sped\s*up|speed\s*up|remix|remixed|extended|radio\s*edit|club\s*mix|dub\s*mix|agartha|nightcore|bootleg|flip|karaoke|cover|acoustic|unplugged|clean|live|demo|instrumental).*$/i, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  function stripLeadingArtistFromTitle(candTitle, allArtistStrings) {
    var t = String(candTitle || '').trim();
    var sepMatch = /^(.+?)\s+(?:[-–—:]|\|)\s+(.+)$/.exec(t);
    if (!sepMatch) return t;
    var left = sepMatch[1];
    var right = sepMatch[2];
    var leftTokens = tokenizeArtistName(left);
    if (leftTokens.length === 0) return t;

    for (var i = 0; i < allArtistStrings.length; i++) {
      var aTokens = tokenizeArtistName(allArtistStrings[i]);
      if (aTokens.length === 0) continue;
      var hits = 0;
      for (var j = 0; j < aTokens.length; j++) {
        if (arrayContainsToken(leftTokens, aTokens[j], true)) hits++;
      }
      if (hits === aTokens.length || compactText(left).indexOf(compactText(allArtistStrings[i])) !== -1) {
        return right.trim();
      }
    }
    return t;
  }

  function extractEntityName(val) {
    if (!val) return '';
    if (typeof val === 'string') {
      var s = val.trim();
      if (!s || s === '[object Object]') return '';
      return s;
    }
    if (typeof val === 'object') {
      var raw = val.name || val.title || val.displayName || val.label || '';
      if (typeof raw === 'string') {
        var o = raw.trim();
        if (!o || o === '[object Object]') return '';
        return o;
      }
    }
    return '';
  }

  function getAlbumTitle(track) {
    if (!track || !track.album) return '';
    return extractEntityName(track.album);
  }

  function getArtistList(track) {
    var list = [];
    if (!track) return list;
    var primary = extractEntityName(track.artist);
    if (primary) list.push(primary);
    if (Array.isArray(track.artists)) {
      for (var i = 0; i < track.artists.length; i++) {
        var name = extractEntityName(track.artists[i]);
        if (name && list.indexOf(name) === -1) list.push(name);
      }
    }
    return list;
  }

  function hasValidIsrc(track) {
    return Boolean(track && String(track.isrc || '').replace(/[^A-Za-z0-9]/g, '').length >= 10);
  }

  function detectMetaEditKeywords(text) {
    var norm = normalizeText(text);
    if (!norm) return [];
    var found = [];
    for (var i = 0; i < STRONG_EDIT_META_TERMS.length; i++) {
      var kw = STRONG_EDIT_META_TERMS[i];
      if (matchesPhrase(norm, kw) && found.indexOf(kw) === -1) {
        found.push(kw);
      }
    }
    return found;
  }

  function getTrackEditKeywords(track) {
    if (!track) return [];
    var kws = detectEditKeywords(track.title);
    var albumKws = detectMetaEditKeywords(getAlbumTitle(track));
    for (var i = 0; i < albumKws.length; i++) {
      if (kws.indexOf(albumKws[i]) === -1) kws.push(albumKws[i]);
    }
    var artists = getArtistList(track);
    for (var a = 0; a < artists.length; a++) {
      var artKws = detectMetaEditKeywords(artists[a]);
      for (var j = 0; j < artKws.length; j++) {
        if (kws.indexOf(artKws[j]) === -1) kws.push(artKws[j]);
      }
    }
    return kws;
  }

  function isEditTrack(track) {
    return getTrackEditKeywords(track).length > 0;
  }

  function hasLiveWord(title) {
    return /\blive\b/i.test(String(title || ''));
  }

  function detectVideoPenaltyReason(title, channel) {
    var hay = (foldUnicode(title) + ' ' + foldUnicode(channel)).toLowerCase();
    for (var i = 0; i < VIDEO_PENALTY_TERMS.length; i++) {
      if (hay.indexOf(VIDEO_PENALTY_TERMS[i]) !== -1) {
        return VIDEO_PENALTY_TERMS[i];
      }
    }
    if (hasLiveWord(title)) return 'live';
    return '';
  }

  function isAudioOrTopicUpload(title, channel, isYtmSong) {
    if (isYtmSong) return true;
    var chLower = foldUnicode(channel).toLowerCase().trim();
    if (/\s*-\s*topic$/.test(chLower)) return true;
    var hay = foldUnicode(title) + ' ' + chLower;
    for (var i = 0; i < AUDIO_BOOST_TERMS.length; i++) {
      if (hay.indexOf(AUDIO_BOOST_TERMS[i]) !== -1) {
        return true;
      }
    }
    return false;
  }

  function parseDurationToMs(text) {
    if (!text) return 0;
    var m = /(\d{1,2}:\d{2}(?::\d{2})?)/.exec(String(text));
    if (!m) return 0;
    var parts = m[1].split(':');
    var totalSec = 0;
    for (var i = 0; i < parts.length; i++) {
      var n = parseInt(parts[i], 10);
      if (isNaN(n)) return 0;
      totalSec = totalSec * 60 + n;
    }
    return totalSec * 1000;
  }

  function cleanQueryForSearch(str) {
    return String(str || '')
      .replace(/\s+[-–—]\s+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function aliasTitleNumberWords(title) {
    var s = String(title || '');
    var out = s
      .replace(/(^|\s)4(\s|$)/g, '$1for$2')
      .replace(/(^|\s)2(\s|$)/g, '$1to$2')
      .replace(/\s+/g, ' ')
      .trim();
    return out !== s ? out : '';
  }

  function buildSearchQuery(track) {
    var rawTitle = String((track && track.title) || '').trim();
    var title = cleanQueryForSearch(stripCollabTags(rawTitle) || rawTitle);
    var artists = getArtistList(track);
    var leadArtist = artists.length > 0 ? artists[0] : '';
    var normTitle = normalizeText(title);
    var normArtist = normalizeText(leadArtist);

    if (normArtist && !matchesPhrase(normTitle, normArtist)) {
      return cleanQueryForSearch(leadArtist + ' ' + title);
    }
    return title;
  }

  function buildFallbackQueries(track, isEdit) {
    var out = [];
    var primary = buildSearchQuery(track);
    var primaryNorm = normalizeText(primary);
    var rawTitle = String((track && track.title) || '').trim();
    var title = cleanQueryForSearch(stripCollabTags(rawTitle) || rawTitle);
    var titleNorm = normalizeText(title);
    var artists = getArtistList(track);
    var leadArtist = artists.length > 0 ? artists[0] : '';
    var isrcCatalog = hasValidIsrc(track);

    var addUnique = function (q) {
      var clean = cleanQueryForSearch(q);
      var n = normalizeText(clean);
      if (!n || n === primaryNorm) return;
      for (var i = 0; i < out.length; i++) {
        if (normalizeText(out[i]) === n) return;
      }
      out.push(clean);
    };

    if (isEdit) {
      var baseTitle = cleanQueryForSearch(stripEditSuffix(stripCollabTags(rawTitle) || rawTitle));
      var aliasedTitle = aliasTitleNumberWords(title);
      if (isrcCatalog) {
        // Official ISRC catalog mixes (e.g. Extended Mix): keep artist attached first!
        if (leadArtist && baseTitle && normalizeText(baseTitle) !== titleNorm) {
          addUnique(leadArtist + ' ' + baseTitle);
        }
        if (leadArtist && aliasedTitle) {
          addUnique(leadArtist + ' ' + aliasedTitle);
        }
        addUnique(title);
      } else {
        // Fan/gym edits: random uploaders often omit the artist name
        addUnique(title);
        if (leadArtist && baseTitle && normalizeText(baseTitle) !== titleNorm) {
          addUnique(leadArtist + ' ' + baseTitle);
        }
      }
      var titleEdits = detectEditKeywords(title);
      if (titleEdits.length === 0) {
        var allEdits = getTrackEditKeywords(track);
        if (allEdits.length > 0) addUnique(title + ' ' + allEdits[0]);
      }
    } else if (leadArtist && titleNorm && primaryNorm !== titleNorm) {
      var stdAliased = aliasTitleNumberWords(title);
      if (stdAliased) addUnique(leadArtist + ' ' + stdAliased);
      addUnique(title + ' ' + leadArtist);
      addUnique(title);
    }
    return out;
  }

  function logSearchStart(kind, track) {
    var query = buildSearchQuery(track);
    var artists = getArtistList(track);
    var album = getAlbumTitle(track);
    var durMs = Number((track && track.durationMs) || 0);
    var isrc = String((track && track.isrc) || '-').trim() || '-';
    var edit = isEditTrack(track);
    logInfo(
      'search[' + kind + '] q="' + query +
      '" title="' + String((track && track.title) || '') +
      '" artists=[' + artists.join(', ') + ']' +
      (album ? ' album="' + album + '"' : '') +
      ' dur=' + (durMs > 0 ? (durMs / 1000).toFixed(1) + 's' : '?') +
      ' isrc=' + isrc +
      ' edit=' + (edit ? 'yes' : 'no')
    );
  }

  function evaluateArtistMatch(artists, candidate) {
    if (!artists || artists.length === 0) {
      return { matched: true, primaryMatched: true, ratio: 1, hits: 0, total: 0 };
    }

    var primaryRaw = artists[0];
    var primaryTokens = tokenizeArtistName(primaryRaw);
    var allArtistTokens = [];
    for (var i = 0; i < artists.length; i++) {
      var tks = tokenizeArtistName(artists[i]);
      for (var j = 0; j < tks.length; j++) {
        if (allArtistTokens.indexOf(tks[j]) === -1) allArtistTokens.push(tks[j]);
      }
    }

    var candChannel = extractEntityName(candidate.channel || candidate.uploaderName || candidate.author || '');
    var candArtistsList = [];
    if (Array.isArray(candidate.artists)) {
      for (var ca = 0; ca < candidate.artists.length; ca++) {
        var cName = extractEntityName(candidate.artists[ca]);
        if (cName) candArtistsList.push(cName);
      }
    } else {
      var singleCandArtist = extractEntityName(candidate.artist);
      if (singleCandArtist) candArtistsList.push(singleCandArtist);
    }
    var candArtistsStr = candArtistsList.join(' ');
    var candTitle = String(candidate.title || '');
    var candMetaText = candChannel + ' ' + candArtistsStr + ' ' + candTitle;
    var candTokens = tokenizeArtistName(candMetaText);
    var candCompactChannel = compactText(candChannel + ' ' + candArtistsStr);
    var primaryCompact = compactText(primaryRaw);

    var compactMatch = primaryCompact.length >= 4 && candCompactChannel.indexOf(primaryCompact) !== -1;

    var primaryHits = 0;
    for (var p = 0; p < primaryTokens.length; p++) {
      if (arrayContainsToken(candTokens, primaryTokens[p], true)) primaryHits++;
    }
    var primaryRatio = primaryTokens.length > 0 ? primaryHits / primaryTokens.length : 1;
    var primaryRequired = primaryTokens.length <= 2 ? primaryTokens.length : Math.ceil(primaryTokens.length * 0.67);
    var primaryMatched = compactMatch || primaryHits >= primaryRequired;

    var allHits = 0;
    for (var a = 0; a < allArtistTokens.length; a++) {
      if (arrayContainsToken(candTokens, allArtistTokens[a], true)) allHits++;
    }
    var allRatio = allArtistTokens.length > 0 ? allHits / allArtistTokens.length : 1;

    return {
      matched: primaryMatched || (allArtistTokens.length > 1 && allRatio >= 0.67),
      primaryMatched: primaryMatched,
      ratio: primaryMatched ? Math.max(primaryRatio, allRatio) : allRatio,
      hits: allHits,
      total: allArtistTokens.length
    };
  }

  function findExtraTitleTokens(candTitle, queryTitle, artists) {
    var strippedCand = stripLeadingArtistFromTitle(candTitle, artists);
    strippedCand = stripEditSuffix(strippedCand);
    var qCoreNorm = normalizeText(stripEditSuffix(queryTitle));
    var qCoreTokens = tokenize(qCoreNorm);
    var cCoreTokens = tokenize(strippedCand);

    var artistTokenSet = {};
    for (var i = 0; i < artists.length; i++) {
      var aToks = tokenizeArtistName(artists[i]);
      for (var j = 0; j < aToks.length; j++) artistTokenSet[aToks[j]] = true;
    }

    var extras = [];
    for (var k = 0; k < cCoreTokens.length; k++) {
      var tok = cCoreTokens[k];
      if (HARMLESS_TITLE_NOISE[tok]) continue;
      if (/^(19\d\d|20\d\d)$/.test(tok)) continue;
      if (artistTokenSet[tok]) continue;
      if (arrayContainsToken(qCoreTokens, tok, false)) continue;
      if (extras.indexOf(tok) === -1) extras.push(tok);
    }
    return extras;
  }

  function checkDurationFit(queryDurationMs, candDurationMs, isEditQuery, policy, allowHardMax) {
    if (!queryDurationMs || queryDurationMs <= 0) {
      return { ok: true, known: false, diffMs: 0, signedDiffMs: 0, tier: 'unknown' };
    }
    if (!candDurationMs || candDurationMs <= 0) {
      return { ok: true, known: false, diffMs: 0, signedDiffMs: 0, tier: 'missing' };
    }
    var signedDiffMs = candDurationMs - queryDurationMs;
    var diffMs = Math.abs(signedDiffMs);
    var idealMs = isEditQuery ? policy.editIdealMs : policy.stdIdealMs;
    var maxMs = isEditQuery ? policy.editMaxMs : policy.stdMaxMs;
    var hardMaxMs = isEditQuery ? policy.editHardMaxMs : policy.stdHardMaxMs;
    var limitMs = allowHardMax ? hardMaxMs : maxMs;

    if (diffMs <= idealMs) {
      return { ok: true, known: true, diffMs: diffMs, signedDiffMs: signedDiffMs, tier: 'exact' };
    }
    if (diffMs <= limitMs) {
      return { ok: true, known: true, diffMs: diffMs, signedDiffMs: signedDiffMs, tier: 'close' };
    }
    return { ok: false, known: true, diffMs: diffMs, signedDiffMs: signedDiffMs, tier: 'mismatch' };
  }

  function fitsDownloadDurationWindow(queryDurationMs, candDurationMs, isEditQuery) {
    var policy = getMatchPolicy();
    var fit = checkDurationFit(queryDurationMs, candDurationMs, Boolean(isEditQuery), policy, false);
    if (!fit.known) return true;
    return fit.ok;
  }

  function scoreCandidate(track, candidate, options) {
    var preferAudio = options && options.preferAudio !== false;
    var sponsorIntroMs = (options && options.sponsorIntroMs) || 0;
    var forDownload = Boolean(options && options.forDownload);
    var policy = (options && options.policy) || getMatchPolicy();
    var rejectUnverified = options && options.rejectUnverified !== undefined ? options.rejectUnverified : shouldRejectUnverified();

    var queryTitle = String(track.title || '');
    var artists = getArtistList(track);
    var queryAlbum = getAlbumTitle(track);
    var queryDurationMs = Number(track.durationMs || 0);
    var isrcCatalog = hasValidIsrc(track);

    var candTitle = String(candidate.title || '');
    var candChannel = extractEntityName(candidate.channel || candidate.uploaderName || candidate.author || '');
    var candAlbum = getAlbumTitle(candidate);
    var candDurationMs = Number(candidate.durationMs || 0);

    var queryEdits = getTrackEditKeywords(track);
    var candEdits = detectEditKeywords(candTitle + ' ' + candAlbum + ' ' + candChannel);
    var isEditQuery = queryEdits.length > 0;

    var score = 0;
    var reasons = [];
    var rejectReasons = [];

    if (candDurationMs > 0 && candDurationMs < 20000) {
      return {
        score: -999,
        rejected: true,
        verified: false,
        tier: 'rejected',
        diffMs: queryDurationMs > 0 ? Math.abs(candDurationMs - queryDurationMs) : 0,
        signedDiffMs: queryDurationMs > 0 ? candDurationMs - queryDurationMs : 0,
        reasons: ['too short (<20s)'],
        rejectReasons: ['too short (<20s)'],
        isEditQuery: isEditQuery,
        fitsDownload: false,
        artistMatched: false
      };
    }
    if (queryDurationMs > 0 && queryDurationMs < 480000 && candDurationMs > 1200000) {
      return {
        score: -999,
        rejected: true,
        verified: false,
        tier: 'rejected',
        diffMs: Math.abs(candDurationMs - queryDurationMs),
        signedDiffMs: candDurationMs - queryDurationMs,
        reasons: ['too long (loop/compilation)'],
        rejectReasons: ['too long (loop/compilation)'],
        isEditQuery: isEditQuery,
        fitsDownload: false,
        artistMatched: false
      };
    }

    // 1. Mashup guard — ignore "x" inside leading "Artist A x Artist B - Title" prefix
    var queryHasX = /\s+x\s+/i.test(queryTitle);
    var mashupSep = /^(.+?)\s+(?:[-–—:]|\|)\s+(.+)$/.exec(String(candTitle || '').trim());
    var mashupTitlePart = mashupSep ? mashupSep[2] : candTitle;
    var candIsMashup = /\s+x\s+/i.test(mashupTitlePart) && !queryHasX;
    if (candIsMashup) {
      score -= 65;
      reasons.push('mashup penalty');
      if (policy.name !== 'loose') rejectReasons.push('unrequested mashup');
    }

    // 2. Karaoke / tribute / backing-track hard guard
    var qNormClean = normalizeText(queryTitle);
    var cMetaLower = (foldUnicode(candTitle) + ' ' + foldUnicode(candChannel) + ' ' + foldUnicode(candAlbum)).toLowerCase();
    var wantsKaraoke = matchesPhrase(qNormClean, 'karaoke') || matchesPhrase(qNormClean, 'tribute') || matchesPhrase(qNormClean, 'instrumental');
    if (!wantsKaraoke) {
      if (
        cMetaLower.indexOf('karaoke') !== -1 ||
        cMetaLower.indexOf('tribute') !== -1 ||
        cMetaLower.indexOf('backing track') !== -1 ||
        cMetaLower.indexOf('made famous by') !== -1 ||
        cMetaLower.indexOf('in the style of') !== -1
      ) {
        score -= 120;
        reasons.push('karaoke/tribute penalty');
        rejectReasons.push('karaoke/tribute cover');
      }
    }

    // 3. Title token overlap
    var strippedCandTitle = stripLeadingArtistFromTitle(candTitle, artists);
    var qTitleTokens = tokenize(stripHarmlessReleaseTags(queryTitle));
    var cTitleTokens = tokenize(stripHarmlessReleaseTags(strippedCandTitle));
    var coreQueryTokens = tokenize(stripEditSuffix(queryTitle));
    var coreCandTokens = tokenize(stripEditSuffix(strippedCandTitle));

    var titleHits = 0;
    for (var i = 0; i < qTitleTokens.length; i++) {
      if (arrayContainsToken(cTitleTokens, qTitleTokens[i], false)) titleHits++;
    }
    var coreHits = 0;
    for (var ci = 0; ci < coreQueryTokens.length; ci++) {
      if (arrayContainsToken(coreCandTokens, coreQueryTokens[ci], false) || arrayContainsToken(cTitleTokens, coreQueryTokens[ci], false)) {
        coreHits++;
      }
    }

    var titleRatio = qTitleTokens.length > 0 ? titleHits / qTitleTokens.length : 0;
    var coreRatio = coreQueryTokens.length > 0 ? coreHits / coreQueryTokens.length : titleRatio;

    score += Math.round(titleRatio * 45 + coreRatio * 25);
    reasons.push('title ' + Math.round(coreRatio * 100) + '%');

    if (normalizeText(stripHarmlessReleaseTags(strippedCandTitle)).indexOf(normalizeText(stripHarmlessReleaseTags(queryTitle))) !== -1 && queryTitle.length >= 4) {
      score += 20;
      reasons.push('full title match');
    }

    var minCoreRatio = policy.name === 'strict' ? 1.0 : (policy.name === 'balanced' ? 0.8 : 0.6);
    if (coreQueryTokens.length > 0 && coreRatio < minCoreRatio) {
      if (!(policy.name !== 'strict' && coreQueryTokens.length >= 4 && coreHits >= coreQueryTokens.length - 1)) {
        rejectReasons.push('incomplete title match (' + coreHits + '/' + coreQueryTokens.length + ')');
      }
    }

    // 4. Extra unexpected song title words
    var extraTokens = findExtraTitleTokens(candTitle, queryTitle, artists);
    if (extraTokens.length > 0) {
      var extraPenalty = Math.min(60, extraTokens.length * 24);
      score -= extraPenalty;
      reasons.push('extra words: ' + extraTokens.join(','));
      if (!isEditQuery && policy.rejectExtraTitleWords) {
        rejectReasons.push('unexpected title words (' + extraTokens.slice(0, 3).join(', ') + ')');
      }
    }

    // Artist evaluation (computed before catalog rescue check)
    var artistEval = evaluateArtistMatch(artists, candidate);
    var albumMatched = Boolean(queryAlbum && candAlbum && normalizeText(stripHarmlessReleaseTags(candAlbum)) === normalizeText(stripHarmlessReleaseTags(queryAlbum)));
    var allowHardMax = Boolean(!isEditQuery && albumMatched && artistEval.primaryMatched && coreRatio === 1.0);
    var durFit = checkDurationFit(queryDurationMs, candDurationMs, isEditQuery, policy, allowHardMax);

    // 5. Edit keyword fidelity & exact ±2.0s ISRC catalog rescue when "(Extended Mix)" is omitted
    var catalogMixRescue = false;
    if (isEditQuery) {
      var canonicalizeEditFamily = function (kw) {
        if (kw === 'slowed down') return 'slowed';
        if (kw === 'sped-up' || kw === 'speed up' || kw === 'speedup') return 'sped up';
        if (kw === 'reverb edit') return 'reverb';
        if (kw === 'extended mix' || kw === 'extended edit') return 'extended';
        if (kw === 'bassboosted') return 'bass boosted';
        if (kw === 'lo-fi') return 'lofi';
        if (kw === 'remixed') return 'remix';
        return kw;
      };
      var toFamilyList = function (arr) {
        var out = [];
        for (var fi = 0; fi < arr.length; fi++) {
          var fam = canonicalizeEditFamily(arr[fi]);
          if (out.indexOf(fam) === -1) out.push(fam);
        }
        return out;
      };

      var qEditFams = toFamilyList(queryEdits);
      var cEditFams = toFamilyList(candEdits);
      var editHits = 0;
      for (var e = 0; e < qEditFams.length; e++) {
        if (cEditFams.indexOf(qEditFams[e]) !== -1) editHits++;
      }

      var isExtendedOnlyCatalog = (
        isrcCatalog &&
        artistEval.primaryMatched &&
        coreRatio === 1.0 &&
        extraTokens.length === 0 &&
        durFit.known &&
        durFit.diffMs <= 2000 &&
        cEditFams.length === 0 &&
        qEditFams.length === 1 &&
        qEditFams[0] === 'extended'
      );

      var wantsSlowed = qEditFams.indexOf('slowed') !== -1 || qEditFams.indexOf('super slowed') !== -1 || qEditFams.indexOf('ultra slowed') !== -1 || qEditFams.indexOf('mega slowed') !== -1;
      var wantsSped = qEditFams.indexOf('sped up') !== -1 || qEditFams.indexOf('nightcore') !== -1;
      var candSlowed = cEditFams.indexOf('slowed') !== -1 || cEditFams.indexOf('super slowed') !== -1 || cEditFams.indexOf('ultra slowed') !== -1 || cEditFams.indexOf('mega slowed') !== -1;
      var candSped = cEditFams.indexOf('sped up') !== -1 || cEditFams.indexOf('nightcore') !== -1;

      if (editHits === qEditFams.length) {
        score += 32;
        reasons.push('all edit tokens matched');
      } else if (isExtendedOnlyCatalog) {
        catalogMixRescue = true;
        score += 20;
        reasons.push('isrc catalog mix rescued (±' + (durFit.diffMs / 1000).toFixed(1) + 's)');
      } else if (editHits > 0) {
        if (policy.name === 'strict') {
          score -= 20;
          reasons.push('incomplete edit match (' + editHits + '/' + qEditFams.length + ')');
          rejectReasons.push('different edit (' + editHits + '/' + qEditFams.length + ' modifiers)');
        } else {
          score += Math.round((editHits / qEditFams.length) * 16);
          reasons.push('partial edit match (' + editHits + '/' + qEditFams.length + ')');
        }
      } else {
        score -= 45;
        reasons.push('missing edit keywords');
        rejectReasons.push('missing requested edit keyword');
      }

      var strictDistinct = [
        'mega slowed', 'ultra slowed', 'super slowed',
        'hardstyle', 'rawstyle', 'uptempo', 'frenchcore', 'jumpstyle',
        'nightcore', 'phonk', 'extended', 'club mix', 'dub mix', 'radio edit',
        'acoustic', 'instrumental', 'karaoke', 'cover', 'reverb'
      ];
      if (policy.name === 'strict' && !catalogMixRescue) {
        var extraEdits = [];
        for (var se = 0; se < strictDistinct.length; se++) {
          var mod = strictDistinct[se];
          if (cEditFams.indexOf(mod) !== -1 && qEditFams.indexOf(mod) === -1) {
            extraEdits.push(mod);
          }
        }
        if (extraEdits.length > 0) {
          score -= 35;
          reasons.push('extra edit modifier: ' + extraEdits.join(','));
          rejectReasons.push('different edit (' + extraEdits.slice(0, 2).join(', ') + ')');
        }
      }

      if ((wantsSlowed && candSped && !candSlowed) || (wantsSped && candSlowed && !candSped)) {
        score -= 70;
        reasons.push('opposite speed edit');
        rejectReasons.push('opposite speed edit');
      } else {
        if (!wantsSped && candSped) {
          score -= 35;
          reasons.push('unrequested sped up');
          if (policy.name !== 'loose') rejectReasons.push('unrequested sped up');
        }
        if (!wantsSlowed && candSlowed) {
          score -= 35;
          reasons.push('unrequested slowed');
          if (policy.name !== 'loose') rejectReasons.push('unrequested slowed');
        }
      }
    } else {
      var unrequested = detectUnrequestedVersions(queryTitle, candTitle, candAlbum, queryAlbum);
      if (unrequested.length > 0) {
        score -= 75;
        reasons.push('unrequested version: ' + unrequested.join(','));
        rejectReasons.push('unrequested version (' + unrequested.slice(0, 2).join(', ') + ')');
      }
    }

    // 6. Artist scoring — STRICT on standard tracks, relaxed for edits (+30 exact-artist bonus)
    if (isEditQuery) {
      if (artistEval.primaryMatched) {
        score += 30;
        reasons.push('artist match');
      } else if (artistEval.ratio > 0) {
        score += Math.round(artistEval.ratio * 20);
        reasons.push('artist bonus');
      } else {
        reasons.push('artist relaxed (edit)');
      }
    } else {
      if (artistEval.primaryMatched) {
        score += Math.round(artistEval.ratio * 32);
        reasons.push('artist match');
      } else if (artistEval.matched) {
        score += Math.round(artistEval.ratio * 24);
        reasons.push('featured artist match');
      } else if (artists.length > 0) {
        score -= 80;
        reasons.push('artist mismatch');
        if (policy.requireStrictArtist) {
          rejectReasons.push('artist mismatch');
        }
      }
    }

    if (albumMatched) {
      score += 20;
      reasons.push('album match');
    }

    // 7. Strict timestamp verification
    var fitsDownload = durFit.ok;
    if (queryDurationMs > 0 && candDurationMs > 0) {
      var diffSec = (durFit.signedDiffMs / 1000).toFixed(1);
      var signedLabel = (durFit.signedDiffMs >= 0 ? '+' : '') + diffSec + 's';
      if (durFit.tier === 'exact') {
        score += 36;
        reasons.push('timestamp ' + signedLabel);
      } else if (durFit.tier === 'close') {
        score += 20;
        reasons.push('timestamp ' + signedLabel);
      } else {
        score -= forDownload ? 95 : 70;
        reasons.push('timestamp mismatch ' + signedLabel);
        rejectReasons.push('duration mismatch (' + signedLabel + ')');
      }
    } else if (queryDurationMs > 0 && candDurationMs === 0) {
      reasons.push('duration unknown');
      if (policy.name === 'strict' && !isEditQuery && !albumMatched && !candidate.isYtmSong) {
        score -= 18;
      }
    }

    // 8. Audio/Topic boost vs Music Video / Reaction / Live penalty
    var queryWantsVideo = detectVideoPenaltyReason(queryTitle, '') !== '';
    var penaltyReason = queryWantsVideo ? '' : detectVideoPenaltyReason(candTitle, candChannel);
    var audioTopic = isAudioOrTopicUpload(candTitle, candChannel, Boolean(candidate.isYtmSong));

    if (preferAudio) {
      if (audioTopic && !penaltyReason) {
        score += 24;
        reasons.push(candidate.isYtmSong ? 'ytm song boost' : 'audio/topic boost');
      }
      if (penaltyReason) {
        score -= 36;
        reasons.push('video penalty: ' + penaltyReason);
        if (!isEditQuery && (penaltyReason === 'live' || penaltyReason === 'live performance' || penaltyReason === 'live at' || penaltyReason === 'concert' || penaltyReason === 'reaction' || penaltyReason === 'podcast' || penaltyReason === 'interview')) {
          rejectReasons.push('non-studio upload (' + penaltyReason + ')');
        }
      }
    }

    // 9. SponsorBlock leading intro penalty (streaming only)
    if (!forDownload && sponsorIntroMs >= 6000) {
      score -= Math.min(28, Math.round(sponsorIntroMs / 1000));
      reasons.push('sponsor intro ' + Math.round(sponsorIntroMs / 1000) + 's');
    }

    var minScore = isEditQuery ? policy.editMinScore : policy.stdMinScore;
    var hardRejected = coreQueryTokens.length > 0 && coreHits === 0 && titleHits === 0;
    if (rejectReasons.length > 0) hardRejected = true;
    if (rejectUnverified && score < minScore) {
      hardRejected = true;
      rejectReasons.push('low confidence (' + score + ' < ' + minScore + ')');
    }

    var tier = 'rejected';
    if (!hardRejected) {
      if (isEditQuery) tier = catalogMixRescue ? 'exact' : 'verified-edit';
      else if (durFit.tier === 'exact' && artistEval.primaryMatched && coreRatio === 1.0 && extraTokens.length === 0) tier = 'exact';
      else tier = 'verified';
    }

    return {
      score: score,
      rejected: hardRejected,
      verified: !hardRejected,
      tier: tier,
      diffMs: durFit.diffMs,
      signedDiffMs: durFit.signedDiffMs,
      reasons: reasons,
      rejectReasons: rejectReasons,
      isEditQuery: isEditQuery,
      penaltyReason: penaltyReason,
      isAudioTopic: audioTopic,
      fitsDownload: fitsDownload && !hardRejected,
      artistMatched: artistEval.primaryMatched
    };
  }

  function formatMatchBadge(prefix, scoreObj, isEdit) {
    var base = String(prefix || 'EditVault');
    var label = isEdit ? 'Edit' : (scoreObj && scoreObj.tier === 'exact' ? 'Exact' : 'Verified');
    var delta = '';
    if (scoreObj && typeof scoreObj.diffMs === 'number' && scoreObj.diffMs >= 0 && scoreObj.reasons.join(' ').indexOf('duration unknown') === -1) {
      delta = ' ±' + (scoreObj.diffMs / 1000).toFixed(1) + 's';
    }
    return base + ' · ' + label + delta;
  }

  // ---------------------------------------------------------------------------
  // 4b. Canonical Reference Timestamp Lookup (Deezer ISRC / iTunes Search)
  // ---------------------------------------------------------------------------

  function resolveReferenceMetadata(track, deadlineMs) {
    try {
      return resolveReferenceMetadataUnsafe(track, deadlineMs);
    } catch (e) {
      logInfo('Reference timestamp lookup skipped: ' + (e && e.message ? e.message : String(e)));
      return track;
    }
  }

  function resolveReferenceMetadataUnsafe(track, deadlineMs) {
    if (!shouldUseReferenceTimestamps()) return track;
    if (!track || !track.title) return track;
    if (isEditTrack(track)) return track;

    var isrc = String(track.isrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    var hasDur = Number(track.durationMs || 0) > 0;
    if (hasDur && !isrc) return track;

    var cacheKey = isrc ? 'ref:isrc:' + isrc : 'ref:q:' + normalizeText(buildSearchQuery(track));
    var cached = readCache(cacheKey);
    if (cached && typeof cached === 'object') {
      return cached.durationMs > 0 ? mergeTrackWithReference(track, cached) : track;
    }

    if (lastQuotaHit || !hasCallBudget()) return track;
    var rem = deadlineMs ? deadlineMs - Date.now() : 8000;
    if (rem < 1800) return track;

    if (isrc && isrc.length >= 10) {
      var dzUrl = DEEZER_API + '/track/isrc:' + encodeURIComponent(isrc);
      var dzRes = safeHttpGet(dzUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(1600, Math.max(700, rem - 1000))
      });
      var dz = safeParseJson(dzRes, dzUrl);
      if (dz && !dz.error && Number(dz.duration || 0) > 0) {
        var refObj = {
          durationMs: Math.round(Number(dz.duration) * 1000),
          title: String(dz.title || ''),
          artist: String((dz.artist && dz.artist.name) || ''),
          album: String((dz.album && dz.album.title) || ''),
          source: 'deezer-isrc'
        };
        writeTrackedCache(cacheKey, refObj, REF_CACHE_TTL_MS);
        return mergeTrackWithReference(track, refObj);
      }
      writeTrackedCache(cacheKey, { durationMs: 0 }, 24 * 60 * 60 * 1000);
      return track;
    }

    if (!hasDur && !lastQuotaHit && hasCallBudget()) {
      var rem2 = deadlineMs ? deadlineMs - Date.now() : 8000;
      if (rem2 < 1800) return track;
      var q = buildSearchQuery(track);
      var itUrl = ITUNES_API + '/search?term=' + encodeURIComponent(q) + '&media=music&entity=song&limit=5';
      var itRes = safeHttpGet(itUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(1600, Math.max(700, rem2 - 1000))
      });
      var itData = safeParseJson(itRes, itUrl);
      var results = (itData && itData.results) || [];
      var artists = getArtistList(track);
      var qCore = tokenize(stripEditSuffix(track.title));
      for (var i = 0; i < results.length; i++) {
        var item = results[i];
        if (!item || !item.trackTimeMillis) continue;
        var aEval = evaluateArtistMatch(artists, { channel: item.artistName || '', title: item.trackName || '' });
        if (!aEval.primaryMatched) continue;
        var rCore = tokenize(stripEditSuffix(item.trackName || ''));
        var hits = 0;
        for (var k = 0; k < qCore.length; k++) {
          if (arrayContainsToken(rCore, qCore[k], false)) hits++;
        }
        if (qCore.length > 0 && hits === qCore.length && detectUnrequestedVersions(track.title, item.trackName, item.collectionName, getAlbumTitle(track)).length === 0) {
          var itRef = {
            durationMs: Number(item.trackTimeMillis),
            title: String(item.trackName || ''),
            artist: String(item.artistName || ''),
            album: String(item.collectionName || ''),
            source: 'itunes'
          };
          writeTrackedCache(cacheKey, itRef, REF_CACHE_TTL_MS);
          return mergeTrackWithReference(track, itRef);
        }
      }
      writeTrackedCache(cacheKey, { durationMs: 0 }, 24 * 60 * 60 * 1000);
    }

    return track;
  }

  function mergeTrackWithReference(track, refObj) {
    var existingDur = Number(track.durationMs || 0);
    var refDur = Number(refObj.durationMs || 0);
    var finalDur = existingDur;

    if (existingDur <= 0 && refDur > 0) {
      finalDur = refDur;
      logInfo('Reference timestamp (' + refObj.source + ') supplied duration ' + (refDur / 1000).toFixed(1) + 's for "' + track.title + '"');
    } else if (existingDur > 0 && refDur > 0 && Math.abs(existingDur - refDur) > 10000) {
      logInfo('Reference timestamp note (' + refObj.source + '): app=' + (existingDur / 1000).toFixed(1) + 's vs ref=' + (refDur / 1000).toFixed(1) + 's');
    }

    var merged = {};
    for (var k in track) {
      if (Object.prototype.hasOwnProperty.call(track, k)) merged[k] = track[k];
    }
    merged.durationMs = finalDur;
    if (!getAlbumTitle(merged) && refObj.album) merged.album = refObj.album;
    merged._refVerified = refDur > 0 && (existingDur <= 0 || Math.abs(existingDur - refDur) <= 4000);
    return merged;
  }

  // ---------------------------------------------------------------------------
  // 5. SponsorBlock Client (sponsor.ajay.app) — Streaming Only
  // ---------------------------------------------------------------------------

  function buildSponsorUrl(videoId) {
    return (
      SPONSORBLOCK_HOST +
      '/api/skipSegments?videoID=' +
      encodeURIComponent(videoId) +
      '&categories=' +
      encodeURIComponent('["music_offtopic","intro","preview"]')
    );
  }

  function extractLeadingSkipMs(segments) {
    if (!segments || !segments.length) return 0;
    var bestEndMs = 0;
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      if (!seg || !seg.segment || seg.segment.length < 2) continue;
      var startSec = Number(seg.segment[0]);
      var endSec = Number(seg.segment[1]);
      if (isNaN(startSec) || isNaN(endSec)) continue;
      if (startSec <= 5 && endSec > startSec + 1.5) {
        var endMs = Math.round(endSec * 1000);
        if (endMs > bestEndMs) bestEndMs = endMs;
      }
    }
    return bestEndMs;
  }

  function fetchSponsorOffsets(videoIds, deadlineMs) {
    var result = {};
    if (!shouldSkipIntros() || !videoIds || videoIds.length === 0) return result;
    if (!hasCallBudget()) return result;

    var rem = deadlineMs ? deadlineMs - Date.now() : 10000;
    var maxFetch = rem >= 2600 ? 1 : 0;

    var toFetch = [];
    for (var i = 0; i < videoIds.length; i++) {
      var vid = videoIds[i];
      if (!vid) continue;
      var cached = readCache('sb:' + vid);
      if (cached !== null && cached !== undefined) {
        result[vid] = Number(cached) || 0;
      } else if (toFetch.length < maxFetch) {
        toFetch.push(vid);
      }
    }

    if (toFetch.length === 0 || lastQuotaHit) return result;

    for (var j = 0; j < toFetch.length; j++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      var left = deadlineMs ? deadlineMs - Date.now() : 10000;
      if (left < 2000) break;
      var id = toFetch[j];
      var sbUrl = buildSponsorUrl(id);
      var resp = safeHttpGet(sbUrl, { timeout: Math.min(1000, Math.max(600, left - 1600)) });
      if (resp && resp.rateLimited) break;
      var offset = resp && resp.ok ? extractLeadingSkipMs(safeParseJson(resp, sbUrl)) : 0;
      writeTrackedCache('sb:' + id, offset, SPONSOR_CACHE_TTL_MS);
      result[id] = offset;
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // 6. Budgeted Multi-Source YouTube Search (YTM Songs + Piped music_songs)
  // ---------------------------------------------------------------------------

  function detectApiFlavor(baseUrl, data) {
    if (Array.isArray(data)) return 'invidious';
    if (data && Array.isArray(data.items)) return 'piped';
    if (data && Array.isArray(data.audioStreams)) return 'piped';
    if (data && Array.isArray(data.adaptiveFormats)) return 'invidious';
    if (baseUrl.indexOf('invidious') !== -1 || baseUrl.indexOf('inv.') !== -1) return 'invidious';
    return 'piped';
  }

  function extractVideoIdFromUrl(urlStr) {
    var m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(String(urlStr || ''));
    return m ? m[1] : '';
  }

  function collectTextRuns(obj) {
    if (!obj) return '';
    if (typeof obj.simpleText === 'string') return obj.simpleText;
    if (Array.isArray(obj.runs)) {
      var parts = [];
      for (var i = 0; i < obj.runs.length; i++) {
        if (obj.runs[i] && obj.runs[i].text) parts.push(obj.runs[i].text);
      }
      return parts.join('');
    }
    return '';
  }

  function parseYtmSubtitle(mr, isSongsShelf) {
    var cols = mr.flexColumns || [];
    var fixed = mr.fixedColumns || [];
    var subText = '';
    var extraTexts = [];

    for (var i = 1; i < cols.length; i++) {
      var colText = cols[i] && cols[i].musicResponsiveListItemFlexColumnRenderer
        ? collectTextRuns(cols[i].musicResponsiveListItemFlexColumnRenderer.text)
        : '';
      if (!colText) continue;
      if (!subText) subText = colText;
      else extraTexts.push(colText);
    }

    for (var f = 0; f < fixed.length; f++) {
      var fxText = fixed[f] && fixed[f].musicResponsiveListItemFixedColumnRenderer
        ? collectTextRuns(fixed[f].musicResponsiveListItemFixedColumnRenderer.text)
        : '';
      if (fxText) extraTexts.push(fxText);
    }

    var parts = subText.split('•');
    var cleanParts = [];
    var durationMs = 0;
    var kindLabel = '';

    for (var p = 0; p < parts.length; p++) {
      var seg = parts[p].trim();
      if (!seg) continue;
      var lower = seg.toLowerCase();
      if (YTM_KIND_LABELS[lower]) {
        if (!kindLabel) kindLabel = lower;
        continue;
      }
      if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(seg)) {
        if (!durationMs) durationMs = parseDurationToMs(seg);
        continue;
      }
      if (/\b(views|plays)\b/i.test(seg)) continue;
      cleanParts.push(seg);
    }

    if (!durationMs) {
      for (var e = 0; e < extraTexts.length; e++) {
        var parsedDur = parseDurationToMs(extraTexts[e]);
        if (parsedDur > 0) {
          durationMs = parsedDur;
          break;
        }
      }
    }

    return {
      channel: cleanParts.length > 0 ? cleanParts[0] : '',
      album: cleanParts.length > 1 ? cleanParts[1] : '',
      durationMs: durationMs,
      isYtmSong: Boolean(isSongsShelf || kindLabel === 'song')
    };
  }

  function extractYtmVideoId(mr) {
    if (mr && mr.playlistItemData && mr.playlistItemData.videoId) {
      return mr.playlistItemData.videoId;
    }
    var nav = mr &&
      mr.overlay &&
      mr.overlay.musicItemThumbnailOverlayRenderer &&
      mr.overlay.musicItemThumbnailOverlayRenderer.content &&
      mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer &&
      mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint;
    if (nav && nav.watchEndpoint && nav.watchEndpoint.videoId) {
      return nav.watchEndpoint.videoId;
    }
    return '';
  }

  function walkYtmItems(node, out, seen, isSongsShelf) {
    if (!node || typeof node !== 'object' || out.length >= 16) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) walkYtmItems(node[i], out, seen, isSongsShelf);
      return;
    }

    var mr = node.musicResponsiveListItemRenderer;
    if (mr) {
      var vid = extractYtmVideoId(mr);
      if (vid && !seen[vid]) {
        seen[vid] = true;
        var cols = mr.flexColumns || [];
        var title = cols[0] && cols[0].musicResponsiveListItemFlexColumnRenderer
          ? collectTextRuns(cols[0].musicResponsiveListItemFlexColumnRenderer.text)
          : '';
        var meta = parseYtmSubtitle(mr, isSongsShelf);
        out.push({
          videoId: vid,
          title: title,
          channel: meta.channel,
          album: meta.album,
          durationMs: meta.durationMs,
          isYtmSong: meta.isYtmSong,
          origin: isSongsShelf ? 'ytm-songs' : 'ytm'
        });
      }
      return;
    }

    var vr = node.videoRenderer;
    if (vr && vr.videoId && !seen[vr.videoId]) {
      seen[vr.videoId] = true;
      out.push({
        videoId: vr.videoId,
        title: collectTextRuns(vr.title),
        channel: collectTextRuns(vr.ownerText || vr.longBylineText),
        album: '',
        durationMs: parseDurationToMs(collectTextRuns(vr.lengthText)),
        isYtmSong: false,
        origin: 'yt-web'
      });
      return;
    }

    for (var k in node) {
      if (Object.prototype.hasOwnProperty.call(node, k)) {
        walkYtmItems(node[k], out, seen, isSongsShelf);
      }
    }
  }

  function mergeUniqueCandidates(target, incoming, seen) {
    for (var i = 0; i < incoming.length; i++) {
      var item = incoming[i];
      if (!item || !item.videoId) continue;
      if (seen[item.videoId]) {
        var existing = seen[item.videoId];
        if (!existing.durationMs && item.durationMs) existing.durationMs = item.durationMs;
        if (!existing.channel && item.channel) existing.channel = item.channel;
        if (!existing.album && item.album) existing.album = item.album;
        if (item.isYtmSong) existing.isYtmSong = true;
        continue;
      }
      seen[item.videoId] = item;
      target.push(item);
    }
  }

  function parsePipedItems(baseUrl, data) {
    if (!data || !Array.isArray(data.items)) return [];
    var out = [];
    for (var i = 0; i < data.items.length; i++) {
      var item = data.items[i];
      if (!item || item.type === 'playlist' || item.type === 'channel') continue;
      var vid = extractVideoIdFromUrl(item.url);
      if (!vid) continue;
      out.push({
        videoId: vid,
        title: item.title || '',
        channel: item.uploaderName || '',
        album: '',
        durationMs: item.duration > 0 ? Math.round(item.duration * 1000) : 0,
        isYtmSong: Boolean(item.type === 'stream' && item.uploaderVerified && !item.shortDescription),
        origin: 'piped',
        apiBase: baseUrl
      });
    }
    return out;
  }

  function parseInvidiousItems(baseUrl, data) {
    if (!Array.isArray(data)) return [];
    var out = [];
    for (var i = 0; i < data.length; i++) {
      var item = data[i];
      if (!item || !item.videoId) continue;
      out.push({
        videoId: item.videoId,
        title: item.title || '',
        channel: item.author || '',
        album: '',
        durationMs: item.lengthSeconds > 0 ? Math.round(item.lengthSeconds * 1000) : 0,
        isYtmSong: false,
        origin: 'invidious',
        apiBase: baseUrl
      });
    }
    return out;
  }

  function makeYtmSearchBody(query, songsOnly) {
    var body = {
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: '1.20260401.01.00',
          hl: 'en',
          gl: 'US'
        }
      },
      query: query
    };
    if (songsOnly) body.params = YTM_SONGS_PARAMS;
    return body;
  }

  function makeYtWebSearchBody(query) {
    return {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20260401.01.00',
          hl: 'en',
          gl: 'US'
        }
      },
      query: query
    };
  }

  function hasStrongCandidate(track, items, forDownload) {
    if (!items || items.length === 0) return false;
    var preferAudio = shouldPreferAudio();
    var policy = getMatchPolicy();
    for (var i = 0; i < items.length; i++) {
      var res = scoreCandidate(track, items[i], {
        preferAudio: preferAudio,
        sponsorIntroMs: 0,
        forDownload: forDownload,
        policy: policy,
        rejectUnverified: true
      });
      if (res.rejected) continue;
      if (res.tier === 'exact' || res.tier === 'verified-edit') return true;
    }
    return false;
  }

  function searchViaBuiltinProxies(query, deadlineMs, maxHosts) {
    var merged = [];
    var seen = {};
    var tried = 0;
    var cap = maxHosts && maxHosts > 0 ? maxHosts : 1;
    for (var i = 0; i < BUILTIN_PROXY_HOSTS.length && tried < cap; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 1200) break;
      var mirror = BUILTIN_PROXY_HOSTS[i];
      if (!isHostAllowed(mirror.url) || isHostCoolingDown(mirror.url)) continue;
      tried += 1;
      var pUrl = mirror.flavor === 'invidious'
        ? mirror.url + '/api/v1/search?' + myspoti.query({ q: query, type: 'video' })
        : mirror.url + '/search?' + myspoti.query({ q: query, filter: 'music_songs' });
      var pRes = safeHttpGetWithRetry(pUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(2800, Math.max(900, deadlineMs ? deadlineMs - Date.now() - 700 : 2800))
      }, deadlineMs);
      var pData = safeParseJson(pRes, mirror.url);
      var pItems = mirror.flavor === 'invidious'
        ? parseInvidiousItems(mirror.url, pData)
        : parsePipedItems(mirror.url, pData);
      if (pItems.length > 0) {
        logInfo('Proxy search (' + extractHostname(mirror.url) + ') returned ' + pItems.length + ' items for "' + query + '"');
        mergeUniqueCandidates(merged, pItems, seen);
        break;
      }
    }
    return merged;
  }

  function searchCandidates(track, forDownload, deadlineMs, ytOnly) {
    var query = buildSearchQuery(track);
    var isEdit = isEditTrack(track);
    var cacheKey = 's9:' + (forDownload ? 'dl:' : 'st:') + (isEdit ? 'ed:' : 'std:') + normalizeText(query);
    var cached = readCache(cacheKey);
    if (cached && cached.length > 0) {
      return { items: cached, rateLimited: false };
    }

    var searchDeadline = deadlineMs
      ? Math.min(deadlineMs, Date.now() + (forDownload ? 7000 : 2800))
      : 0;
    var merged = [];
    var seen = {};
    var lastRateLimit = false;
    var retryAfter = 0;
    var remaining = function () {
      return searchDeadline ? searchDeadline - Date.now() : 7000;
    };

    var customBase = getCustomApiBase();
    if (customBase) {
      if (isHostAllowed(customBase)) {
        if (!isHostCoolingDown(customBase) && hasCallBudget()) {
          var flavor = detectApiFlavor(customBase, null);
          var cUrl = flavor === 'invidious'
            ? customBase + '/api/v1/search?' + myspoti.query({ q: query, type: 'video' })
            : customBase + '/search?' + myspoti.query({ q: query, filter: 'music_songs' });
          var cRes = safeHttpGet(cUrl, { timeout: 3500 });
          if (cRes.status === 429) {
            lastRateLimit = true;
            retryAfter = Number((cRes.headers && cRes.headers['retry-after']) || 60);
          } else {
            var cData = safeParseJson(cRes, customBase);
            var cItems = flavor === 'invidious'
              ? parseInvidiousItems(customBase, cData)
              : parsePipedItems(customBase, cData);
            mergeUniqueCandidates(merged, cItems, seen);
          }
        }
      } else {
        logInfo('Custom API host is not in manifest network.hosts; using built-in hosts.');
      }
    }

    // If YouTube is currently bot-blocked on this IP (and not ytOnly), skip all InnerTube POST searches
    // and only check healthy proxy search (if proxy stream extraction isn't paused either).
    var skipDirectYt = !ytOnly && isYtBotBlocked();
    if (skipDirectYt) {
      if (!isProxyStreamBlocked() && hasHealthyBuiltinProxy() && hasCallBudget() && remaining() > 1200) {
        var botProxyItems = searchViaBuiltinProxies(query, searchDeadline || deadlineMs, 1);
        mergeUniqueCandidates(merged, botProxyItems, seen);
      } else {
        logInfo('YouTube search skipped (bot-block cooldown active; saving request budget)');
      }
      if (merged.length > 0 && hasStrongCandidate(track, merged, forDownload)) {
        writeTrackedCache(cacheKey, merged.slice(0, 12), SEARCH_CACHE_TTL_MS);
      }
      return { items: merged, rateLimited: lastRateLimit || lastQuotaHit, retryAfter: retryAfter };
    }

    // Pass 1: YTM Songs filter
    if (merged.length === 0 && !lastQuotaHit && hasCallBudget() && remaining() > 1000) {
      var s1 = safeHttpPost(
        YTM_SEARCH_URL,
        makeYtmSearchBody(query, true),
        {
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': VISIONOS_UA,
            Origin: 'https://music.youtube.com',
            Referer: 'https://music.youtube.com/'
          },
          timeout: Math.min(forDownload ? 3200 : 1800, Math.max(800, remaining() - 400))
        }
      );
      if (s1.status === 429 || s1.rateLimited) {
        lastRateLimit = true;
        retryAfter = Number((s1.headers && s1.headers['retry-after']) || 0);
      } else if (!s1.ok) {
        logInfo('YTM Songs search failed (status=' + (s1.status || 0) + (s1.error ? ' ' + s1.error : '') + ')');
      } else {
        var j1 = safeParseJson(s1, YTM_SEARCH_URL);
        if (j1) {
          var p1 = [];
          walkYtmItems(j1, p1, {}, true);
          if (p1.length > 0) mergeUniqueCandidates(merged, p1, seen);
          else logInfo('YTM Songs search returned 0 items for "' + query + '"');
        }
      }
    }

    // Pass 2: YouTube WEB search ONLY when Pass 1 missed a strong candidate
    if (!hasStrongCandidate(track, merged, forDownload) && !lastQuotaHit && hasCallBudget() && remaining() > 1200) {
      var s2 = safeHttpPost(
        YT_SEARCH_URL,
        makeYtWebSearchBody(query),
        {
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': VISIONOS_UA,
            Origin: 'https://www.youtube.com',
            Referer: 'https://www.youtube.com/'
          },
          timeout: Math.min(forDownload ? 3000 : 1500, Math.max(800, remaining() - 350))
        }
      );
      if (s2.status === 429 || s2.rateLimited) {
        lastRateLimit = true;
        retryAfter = Number((s2.headers && s2.headers['retry-after']) || 0);
      } else if (!s2.ok) {
        logInfo('YT WEB search failed (status=' + (s2.status || 0) + (s2.error ? ' ' + s2.error : '') + ')');
      } else {
        var j2 = safeParseJson(s2, YT_SEARCH_URL);
        if (j2) {
          var p2 = [];
          walkYtmItems(j2, p2, {}, false);
          if (p2.length > 0) mergeUniqueCandidates(merged, p2, seen);
          else logInfo('YT WEB search returned 0 items for "' + query + '"');
        }
      }
    }

    // Pass 3: Fallback query (1 single extra query only — protects Revera's 120 req/min limit)
    if (!hasStrongCandidate(track, merged, forDownload) && !lastQuotaHit && hasCallBudget() && remaining() > 1300) {
      var altQueries = buildFallbackQueries(track, isEdit);
      if (altQueries.length > 0) {
        var altQ = altQueries[0];
        var sAlt = safeHttpPost(
          YT_SEARCH_URL,
          makeYtWebSearchBody(altQ),
          {
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': VISIONOS_UA,
              Origin: 'https://www.youtube.com',
              Referer: 'https://www.youtube.com/'
            },
            timeout: Math.min(forDownload ? 2600 : 1400, Math.max(800, remaining() - 300))
          }
        );
        var jAlt = safeParseJson(sAlt, YT_SEARCH_URL);
        if (jAlt) {
          var pAlt = [];
          walkYtmItems(jAlt, pAlt, {}, false);
          if (pAlt.length > 0) {
            logInfo('Fallback YT search "' + altQ + '" returned ' + pAlt.length + ' items');
            mergeUniqueCandidates(merged, pAlt, seen);
          }
        }
      }
    }

    // Pass 4: Single healthy Piped/Invidious mirror fallback when direct YT returned 0 items
    if (merged.length === 0 && !lastQuotaHit && hasCallBudget() && remaining() > 1200) {
      var proxyItems = searchViaBuiltinProxies(query, searchDeadline || deadlineMs, 1);
      mergeUniqueCandidates(merged, proxyItems, seen);
    }

    if (merged.length > 0 && hasStrongCandidate(track, merged, forDownload)) {
      writeTrackedCache(cacheKey, merged.slice(0, 12), SEARCH_CACHE_TTL_MS);
    }

    return { items: merged, rateLimited: lastRateLimit || lastQuotaHit, retryAfter: retryAfter };
  }

  // ---------------------------------------------------------------------------
  // 7. InnerTube Audio Extractor & Codec Ranking
  // ---------------------------------------------------------------------------

  function normalizeCodecFromMime(mimeType) {
    var m = String(mimeType || '').toLowerCase();
    if (m.indexOf('opus') !== -1 || m.indexOf('audio/webm') !== -1 || m.indexOf('audio/ogg') !== -1) return 'opus';
    if (m.indexOf('mp4a') !== -1 || m.indexOf('aac') !== -1 || m.indexOf('audio/mp4') !== -1 || m.indexOf('m4a') !== -1) return 'aac';
    if (m.indexOf('mpeg') !== -1 || m.indexOf('mp3') !== -1) return 'mp3';
    if (m.indexOf('flac') !== -1) return 'flac';
    return 'unknown';
  }

  function downloadFormatFromStream(stream) {
    var mime = String(stream.mimeType || '').toLowerCase();
    var codec = String(stream.codec || '').toLowerCase();
    if (codec === 'flac' || mime.indexOf('audio/flac') !== -1 || stream.format === 'flac') return 'flac';
    if (codec === 'mp3' || mime.indexOf('audio/mpeg') !== -1) return 'mp3';
    if (mime.indexOf('audio/mp4') !== -1 || codec === 'aac' || stream.format === 'm4a') return 'm4a';
    return null;
  }

  function makeNonce(length) {
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    var out = '';
    for (var i = 0; i < length; i++) {
      out += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    }
    return out;
  }

  function makeVisionOsClient(visitorData) {
    var c = {
      clientName: 'VISIONOS',
      clientVersion: '1.02',
      deviceMake: 'Apple',
      deviceModel: 'RealityDevice17,1',
      osName: 'visionOS',
      osVersion: '26.5.23O471',
      platform: 'MOBILE',
      hl: 'en',
      gl: 'US',
      utcOffsetMinutes: 0
    };
    if (visitorData) c.visitorData = visitorData;
    return c;
  }

  function getVisitorData(deadlineMs) {
    if (visitorSession && Date.now() - visitorSession.time < VISITOR_CACHE_TTL_MS && visitorSession.value) {
      return visitorSession.value;
    }
    var stored = readCache('_vd_v4');
    if (typeof stored === 'string' && stored.length > 0 && stored.length <= 4096) {
      visitorSession = { time: Date.now(), value: stored };
      return stored;
    }
    if (lastQuotaHit || !hasCallBudget()) return '';
    if (deadlineMs && Date.now() > deadlineMs - 1800) return '';

    var rem = deadlineMs ? deadlineMs - Date.now() - 800 : 3500;
    var vdUrl = YOUTUBEI_API + 'visitor_id?prettyPrint=false';
    var res = safeHttpPost(
      vdUrl,
      { context: { client: makeVisionOsClient('') } },
      {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': VISIONOS_UA,
          'X-Goog-Api-Format-Version': '2'
        },
        timeout: Math.min(3000, Math.max(900, rem))
      }
    );
    var data = safeParseJson(res, vdUrl);
    var vd = data && data.responseContext && data.responseContext.visitorData;
    if (typeof vd === 'string' && vd.length > 0 && vd.length <= 4096) {
      visitorSession = { time: Date.now(), value: vd };
      writeCache('_vd_v4', vd, VISITOR_CACHE_TTL_MS);
      return vd;
    }
    logInfo('visitor_id unavailable (status ' + (res && res.status) + '); continuing without visitorData');
    return '';
  }

  function appendCpn(url, cpn) {
    if (!url || !cpn) return url;
    if (url.indexOf('cpn=') !== -1) return url;
    return url + (url.indexOf('?') === -1 ? '?' : '&') + 'cpn=' + encodeURIComponent(cpn);
  }

  function parsePlayerStreams(data, providerName, ua, cpn) {
    var status = data && data.playabilityStatus && data.playabilityStatus.status;
    if (status) lastPlayStatus = status;
    if (!data || !data.streamingData || !Array.isArray(data.streamingData.adaptiveFormats)) {
      if (status && status !== 'OK') {
        logInfo(providerName + ' playabilityStatus=' + status + (data.playabilityStatus.reason ? ' (' + data.playabilityStatus.reason + ')' : ''));
      }
      return [];
    }
    if (status && status !== 'OK') {
      logInfo(providerName + ' playabilityStatus=' + status + (data.playabilityStatus.reason ? ' (' + data.playabilityStatus.reason + ')' : ''));
      return [];
    }

    var streams = [];
    var formats = data.streamingData.adaptiveFormats;
    for (var j = 0; j < formats.length; j++) {
      var f = formats[j];
      if (!f || !f.url || String(f.mimeType || '').indexOf('audio/') !== 0) continue;
      if (f.drmFamilies && f.drmFamilies.length > 0) continue;
      if (f.signatureCipher || f.cipher) continue;
      if (f.audioTrack && f.audioTrack.audioIsDefault === false) continue;
      if (!isPublicHttpUrl(f.url)) continue;

      var sizeHint = Number(f.contentLength || 0) || undefined;
      if (sizeHint && sizeHint >= 1073741824) continue;

      var streamUrl = f.url;
      if (cpn && streamUrl.indexOf('googlevideo.com') !== -1) {
        streamUrl = appendCpn(streamUrl, cpn);
      }

      streams.push({
        url: streamUrl,
        mimeType: String(f.mimeType).split(';')[0].trim(),
        bitrate: Number(f.averageBitrate || f.bitrate || 0),
        sampleRate: Number(f.audioSampleRate || 0) || undefined,
        durationMs: Number(f.approxDurationMs || 0) || undefined,
        sizeHint: sizeHint,
        codec: normalizeCodecFromMime(f.mimeType),
        provider: providerName || 'EditVault (YTM)',
        ua: ua || VISIONOS_UA
      });
    }
    return streams;
  }

  function rankStreamsByQuality(streams, qualityPref, forDownload) {
    if (!streams || streams.length === 0) return [];
    var scored = [];
    for (var i = 0; i < streams.length; i++) {
      var s = streams[i];
      if (!s || !isPublicHttpUrl(s.url)) continue;
      if (forDownload && !downloadFormatFromStream(s)) continue;

      var bitrate = Number(s.bitrate || 0);
      var codec = normalizeCodecFromMime(s.codec || s.mimeType);
      var score = bitrate;

      if (qualityPref === 'Fast AAC / M4A') {
        if (codec === 'aac') score += 500000;
        else if (codec === 'mp3') score += 200000;
      } else if (qualityPref === 'Opus') {
        if (codec === 'opus') score += 500000;
      } else {
        if (!forDownload && codec === 'opus' && bitrate >= 110000) score += 25000;
        if (forDownload && codec === 'aac') score += 50000;
      }
      scored.push({ stream: s, score: score });
    }
    scored.sort(function (a, b) {
      return b.score - a.score;
    });
    var out = [];
    for (var j = 0; j < scored.length; j++) out.push(scored[j].stream);
    return out;
  }

  function getHeaderLower(headers, name) {
    if (!headers) return '';
    var target = name.toLowerCase();
    for (var k in headers) {
      if (Object.prototype.hasOwnProperty.call(headers, k) && k.toLowerCase() === target) {
        return String(headers[k] || '');
      }
    }
    return '';
  }

  function probeRangeHop(url, range, ua, deadlineMs) {
    var current = url;
    for (var hop = 0; hop < 3; hop++) {
      if (lastQuotaHit || !hasCallBudget()) return null;
      if (deadlineMs && Date.now() > deadlineMs - 550) return null;
      if (!isHostAllowed(current)) {
        return { url: current, status: 0, headers: {}, skipped: true };
      }
      var rem = deadlineMs ? deadlineMs - Date.now() - 250 : 3200;
      var res = safeHttpGet(current, {
        headers: {
          'User-Agent': ua || VISIONOS_UA,
          Range: range
        },
        timeout: Math.min(3000, Math.max(700, rem))
      });
      if (res.rateLimited || res.budgetExhausted) return null;
      if (res.status >= 300 && res.status < 400) {
        var loc = getHeaderLower(res.headers, 'location');
        if (loc && /^https:\/\//i.test(loc) && isPublicHttpUrl(loc)) {
          current = loc;
          continue;
        }
        return null;
      }
      return { url: current, status: res.status, headers: res.headers || {}, skipped: false };
    }
    return null;
  }

  function verifyStreamPlayable(stream, deadlineMs) {
    if (!stream || !stream.url) return null;
    if (!isHostAllowed(stream.url)) return stream;

    var ua = stream.ua || VISIONOS_UA;
    var head = probeRangeHop(stream.url, 'bytes=0-511', ua, deadlineMs);
    if (!head) return null;
    if (head.skipped) {
      lastRangeStatus = 'skip';
      return {
        url: head.url,
        mimeType: stream.mimeType,
        bitrate: stream.bitrate,
        sampleRate: stream.sampleRate,
        durationMs: stream.durationMs,
        sizeHint: stream.sizeHint,
        codec: stream.codec,
        provider: stream.provider,
        ua: ua
      };
    }

    lastRangeStatus = String(head.status);
    if (head.status !== 206 && head.status !== 200) {
      logInfo('Stream rejected by Range probe (HTTP ' + head.status + ') for ' + stream.provider);
      return null;
    }

    var ct = getHeaderLower(head.headers, 'content-type').toLowerCase();
    if (ct && ct.indexOf('audio/') !== 0 && ct.indexOf('application/octet-stream') !== 0) {
      logInfo('Stream rejected: unexpected content-type "' + ct + '"');
      return null;
    }

    return {
      url: head.url,
      mimeType: stream.mimeType,
      bitrate: stream.bitrate,
      sampleRate: stream.sampleRate,
      durationMs: stream.durationMs,
      sizeHint: stream.sizeHint,
      codec: stream.codec,
      provider: stream.provider,
      ua: ua
    };
  }

  function pickVerifiedStream(streams, qualityPref, forDownload, deadlineMs, expectedDurationMs, isEditQuery) {
    var ordered = rankStreamsByQuality(streams, qualityPref, forDownload);
    var policy = getMatchPolicy();
    var rejectUnverified = shouldRejectUnverified();

    for (var i = 0; i < ordered.length && i < 2; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 650) break;

      var candidateStream = ordered[i];
      if (rejectUnverified && expectedDurationMs > 0 && candidateStream.durationMs > 0) {
        var sFit = checkDurationFit(expectedDurationMs, candidateStream.durationMs, Boolean(isEditQuery), policy, false);
        if (!sFit.ok) {
          logInfo(
            'Stream rejected by actual duration check: stream=' +
            (candidateStream.durationMs / 1000).toFixed(1) + 's vs target=' +
            (expectedDurationMs / 1000).toFixed(1) + 's'
          );
          continue;
        }
      }

      var verified = verifyStreamPlayable(candidateStream, deadlineMs);
      if (verified) return verified;
    }
    return null;
  }

  function getPreferredClientName() {
    if (preferredClientName) return preferredClientName;
    var cached = readCache('_best_client_v4');
    if (typeof cached === 'string' && cached) preferredClientName = cached;
    return preferredClientName;
  }

  function rememberWorkingClient(name) {
    if (!name) return;
    delete clientCooldowns[name];
    if (preferredClientName === name) return;
    preferredClientName = name;
    writeCache('_best_client_v4', name, 6 * 60 * 60 * 1000);
  }

  function evictClient(name, status, reason) {
    if (!name) return;
    var isBotCheck = String(reason || '').toLowerCase().indexOf('not a bot') !== -1;
    if (preferredClientName === name) {
      preferredClientName = '';
      try {
        myspoti.storage.remove('_best_client_v4');
      } catch (e) {
        // Ignore
      }
      logInfo('Evicted failing preferred client: ' + name + ' (' + status + ')');
    }
    if (status === 'LOGIN_REQUIRED' || status === 'ERROR') {
      clientCooldowns[name] = Date.now() + (isBotCheck ? CLIENT_COOLDOWN_MS : 2 * 60 * 1000);
    }
    if (isBotCheck) {
      lastBotCheckHit = true;
      var now = Date.now();
      if (now - lastVisitorResetAt > 2 * 60 * 1000) {
        lastVisitorResetAt = now;
        visitorSession = null;
        try {
          myspoti.storage.remove('_vd_v4');
        } catch (e) {
          // Ignore
        }
      }
    }
  }

  function extractInnerTubeStreams(videoId, deadlineMs, maxClients) {
    if (!hasCallBudget()) return [];
    var visitorData = getVisitorData(deadlineMs);
    var clients = [
      {
        name: 'VISIONOS',
        ua: VISIONOS_UA,
        client: makeVisionOsClient(visitorData),
        extraHeaders: { 'X-Goog-Api-Format-Version': '2' }
      },
      {
        name: 'ANDROID_VR',
        ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          androidSdkVersion: 32,
          osName: 'Android',
          osVersion: '12L',
          hl: 'en',
          gl: 'US',
          visitorData: visitorData || undefined
        },
        extraHeaders: {
          'X-Goog-Api-Format-Version': '2',
          'X-YouTube-Client-Name': '28',
          'X-YouTube-Client-Version': '1.60.19'
        }
      },
      {
        name: 'IOS',
        ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: 'en',
          gl: 'US',
          visitorData: visitorData || undefined
        },
        extraHeaders: {
          'X-Goog-Api-Format-Version': '2',
          'X-YouTube-Client-Name': '5',
          'X-YouTube-Client-Version': '20.10.4'
        }
      },
      {
        name: 'ANDROID',
        ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
        client: {
          clientName: 'ANDROID',
          clientVersion: '20.10.38',
          androidSdkVersion: 34,
          osName: 'Android',
          osVersion: '14',
          hl: 'en',
          gl: 'US',
          visitorData: visitorData || undefined
        },
        extraHeaders: {
          'X-Goog-Api-Format-Version': '2',
          'X-YouTube-Client-Name': '3',
          'X-YouTube-Client-Version': '20.10.38'
        }
      }
    ];

    var now = Date.now();
    var readyClients = [];
    for (var rc = 0; rc < clients.length; rc++) {
      var exp = clientCooldowns[clients[rc].name] || 0;
      if (now >= exp) {
        delete clientCooldowns[clients[rc].name];
        readyClients.push(clients[rc]);
      }
    }
    if (readyClients.length === 0) {
      clientCooldowns = {};
      readyClients = clients;
    }

    var best = getPreferredClientName();
    if (best) {
      readyClients.sort(function (a, b) {
        if (a.name === best) return -1;
        if (b.name === best) return 1;
        return 0;
      });
    }

    var limit = maxClients && maxClients > 0 ? Math.min(readyClients.length, maxClients) : readyClients.length;
    var botCheckCount = 0;
    for (var i = 0; i < limit; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 900) break;
      var c = readyClients[i];
      lastClientTried = c.name;
      var cpn = makeNonce(16);
      var headers = {
        'Content-Type': 'application/json',
        'User-Agent': c.ua
      };
      for (var hk in c.extraHeaders) {
        if (Object.prototype.hasOwnProperty.call(c.extraHeaders, hk)) {
          headers[hk] = c.extraHeaders[hk];
        }
      }

      var rem = deadlineMs ? deadlineMs - Date.now() - 450 : 4000;
      var playerUrl = YOUTUBEI_API + 'player?prettyPrint=false&id=' + encodeURIComponent(videoId) + '&t=' + makeNonce(12);
      var res = safeHttpPost(
        playerUrl,
        {
          context: { client: c.client },
          videoId: videoId,
          cpn: cpn,
          contentCheckOk: true,
          racyCheckOk: true
        },
        {
          headers: headers,
          timeout: Math.min(3800, Math.max(900, rem))
        }
      );
      if (res.rateLimited || res.budgetExhausted) break;
      var data = safeParseJson(res, playerUrl);
      var playObj = (data && data.playabilityStatus) || {};
      var status = String(playObj.status || '');
      var reason = String(playObj.reason || '');
      var streams = parsePlayerStreams(data, 'YouTube (' + c.name + ')', c.ua, cpn);
      if (streams.length > 0) {
        rememberWorkingClient(c.name);
        return streams;
      }
      if (status && status !== 'OK') {
        evictClient(c.name, status, reason);
        if (status === 'LOGIN_REQUIRED' && reason.toLowerCase().indexOf('not a bot') !== -1) {
          botCheckCount += 1;
          if (botCheckCount >= 1) break;
        }
      }
    }

    return [];
  }

  function extractPipedStreams(baseUrl, videoId) {
    if (isHostCoolingDown(baseUrl) || !hasCallBudget()) return [];
    var sUrl = baseUrl + '/streams/' + encodeURIComponent(videoId);
    var res = safeHttpGet(sUrl, { headers: { 'User-Agent': VISIONOS_UA }, timeout: 3000 });
    var data = safeParseJson(res, baseUrl);
    if (!data || !Array.isArray(data.audioStreams)) return [];

    var out = [];
    for (var i = 0; i < data.audioStreams.length; i++) {
      var s = data.audioStreams[i];
      if (!s || !s.url || !isPublicHttpUrl(s.url)) continue;
      out.push({
        url: s.url,
        mimeType: String(s.mimeType || 'audio/mp4').split(';')[0],
        bitrate: Number(s.bitrate || 0),
        durationMs: data.duration > 0 ? Math.round(data.duration * 1000) : undefined,
        codec: normalizeCodecFromMime(s.mimeType || s.codec),
        provider: 'Piped (' + extractHostname(baseUrl) + ')'
      });
    }
    return out;
  }

  function extractInvidiousStreams(baseUrl, videoId) {
    if (isHostCoolingDown(baseUrl) || !hasCallBudget()) return [];
    var sUrl = baseUrl + '/api/v1/videos/' + encodeURIComponent(videoId);
    var res = safeHttpGet(sUrl, { headers: { 'User-Agent': VISIONOS_UA }, timeout: 3000 });
    var data = safeParseJson(res, baseUrl);
    if (!data || !Array.isArray(data.adaptiveFormats)) return [];

    var out = [];
    for (var i = 0; i < data.adaptiveFormats.length; i++) {
      var f = data.adaptiveFormats[i];
      if (!f || !f.url || String(f.type || '').indexOf('audio/') !== 0) continue;
      if (!isPublicHttpUrl(f.url)) continue;
      out.push({
        url: f.url,
        mimeType: String(f.type).split(';')[0],
        bitrate: Number(f.bitrate || 0),
        sampleRate: Number(f.audioSampleRate || 0) || undefined,
        durationMs: data.lengthSeconds > 0 ? Math.round(data.lengthSeconds * 1000) : undefined,
        codec: normalizeCodecFromMime(f.type),
        provider: 'Invidious (' + extractHostname(baseUrl) + ')'
      });
    }
    return out;
  }

  function hasHealthyBuiltinProxy() {
    for (var i = 0; i < BUILTIN_PROXY_HOSTS.length; i++) {
      if (!isHostCoolingDown(BUILTIN_PROXY_HOSTS[i].url)) return true;
    }
    return false;
  }

  function extractBuiltinProxyStreams(videoId, deadlineMs, maxHosts) {
    if (isProxyStreamBlocked()) return [];
    var tried = 0;
    var cap = maxHosts && maxHosts > 0 ? maxHosts : 1;
    for (var i = 0; i < BUILTIN_PROXY_HOSTS.length && tried < cap; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 1100) break;
      var mirror = BUILTIN_PROXY_HOSTS[i];
      if (!isHostAllowed(mirror.url) || isHostCoolingDown(mirror.url)) continue;
      tried += 1;
      var streams = mirror.flavor === 'invidious'
        ? extractInvidiousStreams(mirror.url, videoId)
        : extractPipedStreams(mirror.url, videoId);
      if (streams.length > 0) {
        proxyStreamFailStreak = 0;
        lastClientTried = mirror.flavor + '-proxy';
        lastPlayStatus = 'OK';
        return streams;
      }
    }
    if (tried > 0) recordProxyStreamFailure();
    return [];
  }

  function resolveStreamsForVideo(candidate, deadlineMs, maxClients) {
    var vid = candidate.videoId;
    var customBase = getCustomApiBase();

    if (customBase && !lastQuotaHit && hasCallBudget() && isHostAllowed(customBase) && !isHostCoolingDown(customBase)) {
      var customStreams = detectApiFlavor(customBase, null) === 'invidious'
        ? extractInvidiousStreams(customBase, vid)
        : extractPipedStreams(customBase, vid);
      if (customStreams.length > 0) {
        lastClientTried = 'custom';
        lastPlayStatus = 'OK';
        return customStreams;
      }
    }

    if (candidate.apiBase && (isYtBotBlocked() || lastBotCheckHit) && !isProxyStreamBlocked() && !lastQuotaHit && hasCallBudget() && isHostAllowed(candidate.apiBase) && !isHostCoolingDown(candidate.apiBase)) {
      var originStreams = candidate.origin === 'invidious'
        ? extractInvidiousStreams(candidate.apiBase, vid)
        : extractPipedStreams(candidate.apiBase, vid);
      if (originStreams.length > 0) {
        proxyStreamFailStreak = 0;
        lastClientTried = (candidate.origin || 'piped') + '-proxy';
        lastPlayStatus = 'OK';
        return originStreams;
      }
      recordProxyStreamFailure();
    }

    if (lastQuotaHit || !hasCallBudget()) return [];
    var direct = isYtBotBlocked() ? [] : extractInnerTubeStreams(vid, deadlineMs, maxClients);
    if (direct.length > 0) return direct;

    if ((lastBotCheckHit || isYtBotBlocked()) && !isProxyStreamBlocked() && !lastQuotaHit && hasCallBudget()) {
      var proxyStreams = extractBuiltinProxyStreams(vid, deadlineMs, 1);
      if (proxyStreams.length > 0) return proxyStreams;
    }
    return [];
  }

  // ---------------------------------------------------------------------------
  // 8. Candidate Ranking Pipeline (Fail-Closed + Same-Artist Rejection Logs)
  // ---------------------------------------------------------------------------

  function rankCandidates(track, forDownload, deadlineMs, ytOnly) {
    var found = searchCandidates(track, forDownload, deadlineMs, ytOnly);
    if (!found.items || found.items.length === 0) {
      return { ranked: [], rateLimited: found.rateLimited, retryAfter: found.retryAfter };
    }

    var preferAudio = shouldPreferAudio();
    var policy = getMatchPolicy();
    var rejectUnverified = shouldRejectUnverified();

    var preliminary = [];
    var bestRejected = null;
    var bestSameArtistRejected = null;

    for (var i = 0; i < found.items.length; i++) {
      var item = found.items[i];
      var pre = scoreCandidate(track, item, {
        preferAudio: preferAudio,
        sponsorIntroMs: 0,
        forDownload: forDownload,
        policy: policy,
        rejectUnverified: rejectUnverified
      });
      if (pre.rejected) {
        if (!bestRejected || pre.score > bestRejected.pre.score) {
          bestRejected = { item: item, pre: pre };
        }
        if (pre.artistMatched && (!bestSameArtistRejected || pre.score > bestSameArtistRejected.pre.score)) {
          bestSameArtistRejected = { item: item, pre: pre };
        }
        continue;
      }
      preliminary.push({ item: item, pre: pre });
    }

    if (preliminary.length === 0) {
      if (bestSameArtistRejected && (!bestRejected || bestSameArtistRejected.item.videoId !== bestRejected.item.videoId)) {
        logInfo(
          'Rejected unverified match for "' + track.title + '" (checked ' + found.items.length + '): same-artist closest="' +
          bestSameArtistRejected.item.title + '" by "' + bestSameArtistRejected.item.channel + '" [' +
          bestSameArtistRejected.pre.rejectReasons.join('; ') + ']'
        );
      } else if (bestRejected) {
        logInfo(
          'Rejected unverified match for "' + track.title + '" (checked ' + found.items.length + '): closest="' +
          bestRejected.item.title + '" by "' + bestRejected.item.channel + '" [' +
          bestRejected.pre.rejectReasons.join('; ') + ']'
        );
      }
      if (rejectUnverified) {
        return { ranked: [], rateLimited: false };
      }
      if (bestRejected && bestRejected.pre.score > -120) {
        preliminary.push(bestRejected);
      } else {
        return { ranked: [], rateLimited: false };
      }
    }

    var hasCleanOption = false;
    for (var c = 0; c < preliminary.length; c++) {
      if (!preliminary[c].pre.penaltyReason) {
        hasCleanOption = true;
        break;
      }
    }

    var filtered = [];
    for (var f = 0; f < preliminary.length; f++) {
      if (preferAudio && hasCleanOption && preliminary[f].pre.penaltyReason) continue;
      filtered.push(preliminary[f]);
    }
    if (filtered.length === 0) filtered = preliminary;

    filtered.sort(function (a, b) {
      if (a.pre.tier === 'exact' && b.pre.tier !== 'exact') return -1;
      if (b.pre.tier === 'exact' && a.pre.tier !== 'exact') return 1;
      if (a.pre.diffMs !== b.pre.diffMs && Math.abs(a.pre.diffMs - b.pre.diffMs) > 2000 && a.pre.score === b.pre.score) {
        return a.pre.diffMs - b.pre.diffMs;
      }
      return b.pre.score - a.pre.score;
    });

    var sponsorMap = {};
    if (!forDownload) {
      var topIds = [];
      for (var t = 0; t < filtered.length && t < 3; t++) {
        topIds.push(filtered[t].item.videoId);
      }
      sponsorMap = fetchSponsorOffsets(topIds, deadlineMs);
    }

    var ranked = [];
    for (var r = 0; r < filtered.length; r++) {
      var cand = filtered[r].item;
      var skipMs = sponsorMap[cand.videoId] || 0;
      var finalScore = scoreCandidate(track, cand, {
        preferAudio: preferAudio,
        sponsorIntroMs: skipMs,
        forDownload: forDownload,
        policy: policy,
        rejectUnverified: rejectUnverified
      });
      if (finalScore.rejected && rejectUnverified) continue;
      ranked.push({
        candidate: cand,
        score: finalScore.score,
        scoreObj: finalScore,
        reasons: finalScore.reasons,
        fitsDownload: finalScore.fitsDownload,
        sponsorSkipMs: skipMs
      });
    }

    ranked.sort(function (a, b) {
      if (a.scoreObj.tier === 'exact' && b.scoreObj.tier !== 'exact') return -1;
      if (b.scoreObj.tier === 'exact' && a.scoreObj.tier !== 'exact') return 1;
      return b.score - a.score;
    });

    return { ranked: ranked.slice(0, MAX_CANDIDATES_STORED), rateLimited: false };
  }

  // ---------------------------------------------------------------------------
  // 8b. No-Captcha Direct Backends (JioSaavn 320k M4A, SoundCloud, Audius MP3)
  // ---------------------------------------------------------------------------

  function pickBestNoCaptchaCandidate(track, items, forDownload, strictArtist) {
    if (!items || items.length === 0) return null;
    var preferAudio = shouldPreferAudio();
    var policy = getMatchPolicy();
    var rejectUnverified = shouldRejectUnverified();
    var isEdit = isEditTrack(track);
    var ranked = [];
    var bestRejected = null;
    var bestSameArtistRejected = null;

    for (var i = 0; i < items.length; i++) {
      var cand = items[i];
      var s = scoreCandidate(track, cand, {
        preferAudio: preferAudio,
        sponsorIntroMs: 0,
        forDownload: forDownload,
        policy: policy,
        rejectUnverified: rejectUnverified
      });
      if (s.rejected || (strictArtist && !isEdit && !s.artistMatched)) {
        if (!bestRejected || s.score > bestRejected.score) {
          bestRejected = { candidate: cand, score: s.score, scoreObj: s };
        }
        if (s.artistMatched && (!bestSameArtistRejected || s.score > bestSameArtistRejected.score)) {
          bestSameArtistRejected = { candidate: cand, score: s.score, scoreObj: s };
        }
        continue;
      }
      ranked.push({ candidate: cand, score: s.score, scoreObj: s });
    }

    if (ranked.length === 0) {
      var report = bestSameArtistRejected || bestRejected;
      if (report) {
        logInfo(
          'No-Captcha rejected ' + (report.scoreObj && report.scoreObj.artistMatched ? 'same-artist ' : '') +
          '"' + report.candidate.title + '" by "' +
          report.candidate.channel + '" (' + report.candidate.origin +
          ', checked ' + items.length + ') [' +
          (report.scoreObj.rejectReasons.join('; ') || 'artist mismatch') + ']'
        );
      }
      return null;
    }

    ranked.sort(function (a, b) {
      if (a.scoreObj.tier === 'exact' && b.scoreObj.tier !== 'exact') return -1;
      if (b.scoreObj.tier === 'exact' && a.scoreObj.tier !== 'exact') return 1;
      return b.score - a.score;
    });
    return ranked;
  }

  function extractJioSaavnArtists(hit) {
    var names = [];
    var mi = hit && hit.more_info;
    var map = mi && mi.artistMap;
    if (map) {
      var groups = [map.primary_artists, map.featured_artists];
      for (var g = 0; g < groups.length; g++) {
        var arr = groups[g];
        if (!Array.isArray(arr)) continue;
        for (var i = 0; i < arr.length; i++) {
          var n = decodeHtmlEntities((arr[i] && arr[i].name) || '').trim();
          if (n && names.indexOf(n) === -1) names.push(n);
        }
      }
      if (Array.isArray(map.artists)) {
        for (var ai = 0; ai < map.artists.length; ai++) {
          var entry = map.artists[ai];
          if (!entry) continue;
          var role = String(entry.role || '').toLowerCase();
          if (role !== 'singer' && role !== 'primary_artists' && role !== 'featured_artists') continue;
          var an = decodeHtmlEntities(entry.name || '').trim();
          if (an && names.indexOf(an) === -1) names.push(an);
        }
      }
    }
    if (names.length === 0 && mi && mi.singers) {
      var parts = decodeHtmlEntities(mi.singers).split(',');
      for (var p = 0; p < parts.length; p++) {
        var sName = parts[p].trim();
        if (sName && names.indexOf(sName) === -1) names.push(sName);
      }
    }
    if (names.length === 0 && hit && hit.subtitle) {
      var sub = decodeHtmlEntities(hit.subtitle);
      names.push(sub.split(' - ')[0] || sub);
    }
    return names;
  }

  function pickBestSaavnRestDownload(downloadUrls) {
    if (!Array.isArray(downloadUrls) || downloadUrls.length === 0) return null;
    var best = null;
    var bestRate = -1;
    for (var i = 0; i < downloadUrls.length; i++) {
      var entry = downloadUrls[i];
      if (!entry || !entry.url || !isPublicHttpUrl(entry.url)) continue;
      var qStr = String(entry.quality || '').toLowerCase();
      var m = /(\d{2,3})/.exec(qStr);
      var rate = m ? parseInt(m[1], 10) : 128;
      if (rate > bestRate) {
        bestRate = rate;
        best = { url: String(entry.url), bitrate: rate * 1000 };
      }
    }
    return best;
  }

  function extractSaavnRestArtists(item) {
    var names = [];
    var arts = item && item.artists;
    if (arts) {
      var groups = [arts.primary, arts.featured, arts.all];
      for (var g = 0; g < groups.length; g++) {
        var arr = groups[g];
        if (!Array.isArray(arr)) continue;
        for (var i = 0; i < arr.length; i++) {
          var n = decodeHtmlEntities(extractEntityName(arr[i]));
          if (n && names.indexOf(n) === -1) names.push(n);
        }
      }
    }
    if (names.length === 0 && item && item.primaryArtists) {
      var parts = decodeHtmlEntities(String(item.primaryArtists)).split(',');
      for (var p = 0; p < parts.length; p++) {
        var pName = parts[p].trim();
        if (pName && names.indexOf(pName) === -1) names.push(pName);
      }
    }
    return names;
  }

  function searchSaavnRestOnce(queryStr, deadlineMs) {
    if (isHostCoolingDown(SAAVN_REST_API) || !hasCallBudget()) return [];
    var url = SAAVN_REST_API + '?query=' + encodeURIComponent(queryStr) + '&limit=15';
    var rem = deadlineMs ? deadlineMs - Date.now() - 400 : 2000;
    var res = safeHttpGet(url, {
      headers: { 'User-Agent': VISIONOS_UA, Accept: 'application/json' },
      timeout: Math.min(2000, Math.max(800, rem))
    });
    if (!res || !res.ok) {
      logInfo('SaavnREST unavailable (status=' + (res ? res.status : 0) + ')');
      return [];
    }
    var data = safeParseJson(res, SAAVN_REST_API);
    var raw = (data && data.data && data.data.results) || (data && data.results) || [];
    if (!Array.isArray(raw) || raw.length === 0) return [];
    var cands = [];
    for (var i = 0; i < raw.length; i++) {
      var h = raw[i];
      if (!h) continue;
      var dlPick = pickBestSaavnRestDownload(h.downloadUrl);
      if (!dlPick) continue;
      var title = decodeHtmlEntities(h.name || h.title || '');
      var artistNames = extractSaavnRestArtists(h);
      var album = decodeHtmlEntities(extractEntityName(h.album));
      var durSec = Number(h.duration || 0);
      cands.push({
        videoId: 'sr_' + String(h.id || i),
        title: title,
        channel: artistNames[0] || '',
        artists: artistNames,
        album: album,
        durationMs: durSec > 0 ? durSec * 1000 : 0,
        isYtmSong: true,
        directUrl: dlPick.url,
        directBitrate: dlPick.bitrate,
        origin: 'saavn-rest'
      });
    }
    return cands;
  }

  function resolveViaSaavnRest(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) return null;
    if (isHostCoolingDown(SAAVN_REST_API)) return null;
    if (deadlineMs && Date.now() > deadlineMs - 1100) return null;

    var isEdit = isEditTrack(track);
    var cands = searchSaavnRestOnce(buildSearchQuery(track), deadlineMs);
    if (cands.length === 0) return null;
    var ranked = pickBestNoCaptchaCandidate(track, cands, forDownload, !isEdit);
    if (!ranked) return null;

    for (var r = 0; r < ranked.length && r < 2; r++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 800)) break;
      var chosen = ranked[r].candidate;
      var scoreObj = ranked[r].scoreObj;
      var directUrl = chosen.directUrl;
      if (!directUrl || !isPublicHttpUrl(directUrl) || !isHostAllowed(directUrl)) continue;

      var headers = { 'User-Agent': VISIONOS_UA };
      var rangeRes = safeHttpGet(directUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Range: 'bytes=0-511' },
        timeout: Math.min(2200, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 300 : 2200))
      });
      if (rangeRes.status !== 206 && rangeRes.status !== 200) continue;

      var cr = getHeaderLower(rangeRes.headers, 'content-range');
      var sizeHint = 0;
      var slash = cr.indexOf('/');
      if (slash !== -1) sizeHint = Number(cr.slice(slash + 1)) || 0;

      lastClientTried = 'SaavnREST';
      lastPlayStatus = 'OK';
      lastRangeStatus = String(rangeRes.status);
      return {
        videoId: chosen.videoId,
        title: chosen.title,
        score: ranked[r].score,
        scoreObj: scoreObj,
        stream: {
          url: directUrl,
          mimeType: 'audio/mp4',
          codec: 'aac',
          format: 'm4a',
          bitrate: chosen.directBitrate || 320000,
          durationMs: chosen.durationMs || track.durationMs || undefined,
          sizeHint: sizeHint || undefined,
          provider: formatMatchBadge('Saavn', scoreObj, isEdit).slice(0, 40),
          ua: VISIONOS_UA,
          headers: headers
        }
      };
    }
    return null;
  }

  function resolveViaJioSaavn(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) return null;
    if (deadlineMs && Date.now() > deadlineMs - 1100) return null;

    var isEdit = isEditTrack(track);
    var queries = [buildSearchQuery(track)];
    // Only add 1 fallback query for edit tracks (standard tracks skip redundant reversed queries)
    if (isEdit) {
      var alts = buildFallbackQueries(track, true);
      if (alts.length > 0) queries.push(alts[0]);
    }

    var ranked = null;
    for (var q = 0; q < queries.length; q++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 1100)) break;
      var searchUrl =
        JIOSAAVN_API +
        '?__call=search.getResults&q=' +
        encodeURIComponent(queries[q]) +
        '&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=15';
      var rem = deadlineMs ? deadlineMs - Date.now() - 500 : 3500;
      var sRes = safeHttpGetWithRetry(searchUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Referer: JIOSAAVN_REFERER },
        timeout: Math.min(3000, Math.max(900, rem))
      }, deadlineMs);
      var sData = safeParseJson(sRes, searchUrl);
      var raw = (sData && sData.results) || [];
      if (!Array.isArray(raw) || raw.length === 0) {
        if (q === 0) logInfo('JioSaavn returned 0 tracks for "' + queries[q] + '"');
        continue;
      }

      var cands = [];
      for (var i = 0; i < raw.length; i++) {
        var h = raw[i];
        var enc = h && h.more_info && h.more_info.encrypted_media_url;
        if (!enc) continue;
        var title = decodeHtmlEntities(h.title || '');
        var artistNames = extractJioSaavnArtists(h);
        var album = decodeHtmlEntities((h.more_info && h.more_info.album) || '');
        var durSec = Number((h.more_info && h.more_info.duration) || 0);
        cands.push({
          videoId: 'js_' + String(h.id || i),
          title: title,
          channel: artistNames[0] || '',
          artists: artistNames,
          album: album,
          durationMs: durSec > 0 ? durSec * 1000 : 0,
          isYtmSong: true,
          encryptedUrl: enc,
          origin: 'jiosaavn'
        });
      }

      if (cands.length === 0) continue;
      ranked = pickBestNoCaptchaCandidate(track, cands, forDownload, !isEdit);
      if (ranked) break;
    }
    if (!ranked) return null;

    for (var r = 0; r < ranked.length && r < 2; r++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 900)) break;
      var chosen = ranked[r].candidate;
      var scoreObj = ranked[r].scoreObj;
      var tokenUrl =
        JIOSAAVN_API +
        '?__call=song.generateAuthToken&url=' +
        encodeURIComponent(chosen.encryptedUrl) +
        '&bitrate=320&api_version=4&_format=json&ctx=web6dot0&_marker=0';
      var tRes = safeHttpGet(tokenUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Referer: JIOSAAVN_REFERER },
        timeout: Math.min(2800, Math.max(900, deadlineMs ? deadlineMs - Date.now() - 400 : 2800))
      });
      var tData = safeParseJson(tRes, tokenUrl);
      var authUrl = tData && tData.auth_url;
      if (!authUrl || !isPublicHttpUrl(authUrl)) continue;

      var headers = { 'User-Agent': VISIONOS_UA, Referer: JIOSAAVN_REFERER };
      var rangeRes = safeHttpGet(authUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Referer: JIOSAAVN_REFERER, Range: 'bytes=0-511' },
        timeout: Math.min(2400, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 300 : 2400))
      });
      if (rangeRes.status !== 206 && rangeRes.status !== 200) continue;

      var cr = getHeaderLower(rangeRes.headers, 'content-range');
      var sizeHint = 0;
      var slash = cr.indexOf('/');
      if (slash !== -1) sizeHint = Number(cr.slice(slash + 1)) || 0;

      lastClientTried = 'JioSaavn';
      lastPlayStatus = 'OK';
      lastRangeStatus = String(rangeRes.status);
      return {
        videoId: chosen.videoId,
        title: chosen.title,
        score: ranked[r].score,
        scoreObj: scoreObj,
        stream: {
          url: authUrl,
          mimeType: 'audio/mp4',
          codec: 'aac',
          format: 'm4a',
          bitrate: 320000,
          durationMs: chosen.durationMs || track.durationMs || undefined,
          sizeHint: sizeHint || undefined,
          provider: formatMatchBadge('JioSaavn', scoreObj, isEdit).slice(0, 40),
          ua: VISIONOS_UA,
          headers: headers
        }
      };
    }
    return null;
  }

  function isAsciiAlnum(ch) {
    var code = ch.charCodeAt(0);
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  }

  function isValidClientIdToken(str) {
    if (typeof str !== 'string') return false;
    var len = str.length;
    if (len < 20 || len > 48) return false;
    for (var i = 0; i < len; i++) {
      if (!isAsciiAlnum(str.charAt(i))) return false;
    }
    return true;
  }

  // Zero-regex scanner avoids Revera prelude.js RegExp.prototype.exec size caps on HTML/JS bundles.
  function extractSoundCloudAssetUrls(html) {
    var out = [];
    if (typeof html !== 'string' || !html) return out;
    var prefix = 'https://a-v2.sndcdn.com/assets/';
    var pos = 0;
    while (pos < html.length) {
      var idx = html.indexOf(prefix, pos);
      if (idx === -1) break;
      var end = idx + prefix.length;
      while (end < html.length && end - idx < 240) {
        var ch = html.charAt(end);
        if (ch === '"' || ch === "'" || ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === ')' || ch === '>' || ch === '\\') {
          break;
        }
        end += 1;
      }
      var candidate = html.slice(idx, end);
      if (candidate.length > prefix.length + 3 && candidate.slice(-3) === '.js' && out.indexOf(candidate) === -1) {
        out.push(candidate);
      }
      pos = end > idx ? end : idx + prefix.length;
    }
    return out;
  }

  // Zero-regex scanner for client_id:"<32 alnum>" or client_id='<32 alnum>' inside large SoundCloud JS bundles.
  function extractSoundCloudClientIdFromJs(js) {
    if (typeof js !== 'string' || !js) return '';
    var needle = 'client_id';
    var pos = 0;
    while (pos < js.length) {
      var idx = js.indexOf(needle, pos);
      if (idx === -1) break;
      var p = idx + needle.length;
      while (p < js.length && (js.charAt(p) === ' ' || js.charAt(p) === '\t' || js.charAt(p) === '\n' || js.charAt(p) === '\r')) {
        p += 1;
      }
      var sep = p < js.length ? js.charAt(p) : '';
      if (sep === ':' || sep === '=') {
        p += 1;
        while (p < js.length && (js.charAt(p) === ' ' || js.charAt(p) === '\t' || js.charAt(p) === '\n' || js.charAt(p) === '\r')) {
          p += 1;
        }
        var quote = p < js.length ? js.charAt(p) : '';
        if (quote === '"' || quote === "'") {
          p += 1;
          var start = p;
          while (p < js.length && p - start <= 48 && isAsciiAlnum(js.charAt(p))) {
            p += 1;
          }
          var tokenLen = p - start;
          if (tokenLen === 32 && p < js.length && js.charAt(p) === quote) {
            return js.slice(start, p);
          }
        }
      }
      pos = idx + needle.length;
    }
    return '';
  }

  function getSoundCloudClientId(deadlineMs, forceRefresh, allowScrape) {
    try {
      if (!forceRefresh) {
        if (scClientIdCache) return scClientIdCache;
        var cached = readCache('_sc_cid_v4');
        if (isValidClientIdToken(cached)) {
          scClientIdCache = cached;
          return cached;
        }
      }
      if (!allowScrape) return '';
      if (lastQuotaHit || !hasCallBudget()) return '';
      if (deadlineMs && Date.now() > deadlineMs - 1800) return '';

      var homeRes = safeHttpGetWithRetry(SC_HOME, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(2500, Math.max(900, deadlineMs ? deadlineMs - Date.now() - 900 : 2500))
      }, deadlineMs);
      if (!homeRes || !homeRes.ok || !homeRes.body) return '';

      var assets = extractSoundCloudAssetUrls(homeRes.body);
      for (var i = assets.length - 1; i >= 0 && i >= assets.length - 2; i--) {
        if (lastQuotaHit || !hasCallBudget()) break;
        if (deadlineMs && Date.now() > deadlineMs - 1200) break;
        var jsRes = safeHttpGetWithRetry(assets[i], {
          headers: { 'User-Agent': VISIONOS_UA },
          timeout: Math.min(2500, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 600 : 2500))
        }, deadlineMs);
        if (!jsRes || !jsRes.ok || !jsRes.body) continue;
        var cid = extractSoundCloudClientIdFromJs(jsRes.body);
        if (cid) {
          scClientIdCache = cid;
          writeCache('_sc_cid_v4', cid, SC_CLIENT_CACHE_TTL_MS);
          return cid;
        }
      }
    } catch (e) {
      logInfo('SoundCloud client_id lookup error: ' + (e && e.message ? e.message : String(e)));
    }
    return '';
  }

  function pickSoundCloudTranscoding(transcodings, forDownload) {
    if (!Array.isArray(transcodings) || transcodings.length === 0) return null;
    var bestProg = null;
    var bestHlsAac160 = null;
    var bestHlsAac = null;
    var bestHlsAny = null;
    for (var i = 0; i < transcodings.length; i++) {
      var tr = transcodings[i];
      if (!tr || !tr.url || tr.snipped) continue;
      var fmt = tr.format || {};
      var proto = String(fmt.protocol || '');
      var mime = String(fmt.mime_type || '');
      var preset = String(tr.preset || '');
      if (proto === 'progressive' && mime.indexOf('audio/mpeg') !== -1) {
        bestProg = tr;
      } else if (!forDownload && proto === 'hls') {
        if (preset.indexOf('aac_160k') !== -1) bestHlsAac160 = tr;
        else if (mime.indexOf('audio/mp4') !== -1 && !bestHlsAac) bestHlsAac = tr;
        else if (!bestHlsAny) bestHlsAny = tr;
      }
    }
    if (forDownload) return bestProg;
    return bestProg || bestHlsAac160 || bestHlsAac || bestHlsAny;
  }

  function resolveViaSoundCloud(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) return null;
    if (forDownload && isScDownloadHlsBlocked()) {
      logInfo('SoundCloud skipped on download (HLS-only cooldown active; saving requests)');
      return null;
    }
    if (deadlineMs && Date.now() > deadlineMs - 1100) return null;

    // Never burn 2-4 requests scraping SoundCloud JS bundles during downloads (streaming discovers client_id)
    var cid = getSoundCloudClientId(deadlineMs, false, !forDownload);
    if (!cid) {
      logInfo(forDownload ? 'SoundCloud skipped on download (no cached client_id)' : 'SoundCloud client_id unavailable');
      return null;
    }

    var isEdit = isEditTrack(track);
    var queries = [buildSearchQuery(track)];
    if (isEdit && !forDownload) {
      var scAlts = buildFallbackQueries(track, true);
      if (scAlts.length > 0) queries.push(scAlts[0]);
    }

    var ranked = null;
    for (var q = 0; q < queries.length; q++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 1000)) break;
      var query = queries[q];
      var searchUrl =
        SC_API +
        '/search/tracks?q=' +
        encodeURIComponent(query) +
        '&client_id=' +
        encodeURIComponent(cid) +
        '&limit=15';
      var sRes = safeHttpGetWithRetry(searchUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(2800, Math.max(900, deadlineMs ? deadlineMs - Date.now() - 600 : 2800))
      }, deadlineMs);
      if (sRes && (sRes.status === 401 || sRes.status === 403)) {
        scClientIdCache = '';
        try { myspoti.storage.remove('_sc_cid_v4'); } catch (e) {}
        if (forDownload) return null;
        cid = getSoundCloudClientId(deadlineMs, true, true);
        if (!cid || !hasCallBudget()) return null;
        searchUrl =
          SC_API +
          '/search/tracks?q=' +
          encodeURIComponent(query) +
          '&client_id=' +
          encodeURIComponent(cid) +
          '&limit=15';
        sRes = safeHttpGetWithRetry(searchUrl, {
          headers: { 'User-Agent': VISIONOS_UA },
          timeout: Math.min(2400, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 500 : 2400))
        }, deadlineMs);
      }

      var sData = safeParseJson(sRes, searchUrl);
      var col = (sData && sData.collection) || [];
      if (!Array.isArray(col) || col.length === 0) {
        logInfo('SoundCloud returned 0 tracks for "' + query + '"');
        continue;
      }

      var cands = [];
      for (var i = 0; i < col.length; i++) {
        var item = col[i];
        if (!item || item.policy === 'SNIP') continue;
        var durMs = Number(item.duration || 0);
        var fullDurMs = Number(item.full_duration || durMs);
        if (durMs < 45000) continue;
        if (fullDurMs > 0 && durMs < fullDurMs - 5000) continue;
        var trPick = pickSoundCloudTranscoding(item.media && item.media.transcodings, forDownload);
        if (!trPick) continue;
        var scArtists = [];
        if (item.publisher_metadata && item.publisher_metadata.artist) scArtists.push(String(item.publisher_metadata.artist));
        if (item.user && item.user.username) scArtists.push(String(item.user.username));
        cands.push({
          videoId: 'sc_' + String(item.id || i),
          title: String(item.title || ''),
          channel: String((item.user && item.user.username) || ''),
          artists: scArtists,
          album: String((item.publisher_metadata && item.publisher_metadata.album_title) || ''),
          durationMs: durMs,
          isYtmSong: false,
          transcoding: trPick,
          origin: 'soundcloud'
        });
      }

      if (cands.length === 0) {
        logInfo('SoundCloud: ' + col.length + ' tracks for "' + query + '", 0 ' + (forDownload ? 'direct MP3 files (HLS-only)' : 'full-length streams'));
        if (forDownload && col.length >= 5) {
          recordScDownloadHlsOnly();
          break;
        }
        continue;
      }

      if (forDownload) scDlHlsStreak = 0;
      ranked = pickBestNoCaptchaCandidate(track, cands, forDownload, !isEdit);
      if (ranked) break;
    }
    if (!ranked) return null;

    for (var r = 0; r < ranked.length && r < 2; r++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 800)) break;
      var chosen = ranked[r].candidate;
      var scoreObj = ranked[r].scoreObj;
      var tr = chosen.transcoding;
      var resolveUrl = tr.url + (tr.url.indexOf('?') === -1 ? '?' : '&') + 'client_id=' + encodeURIComponent(cid);
      var rRes = safeHttpGet(resolveUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(2400, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 350 : 2400))
      });
      var rData = safeParseJson(rRes, resolveUrl);
      var streamUrl = rData && rData.url;
      if (!streamUrl || !isPublicHttpUrl(streamUrl)) continue;

      var isProg = tr.format && tr.format.protocol === 'progressive';
      lastClientTried = isProg ? 'SoundCloud-MP3' : 'SoundCloud-HLS';
      lastPlayStatus = 'OK';
      lastRangeStatus = isProg ? 'mp3' : 'hls';

      return {
        videoId: chosen.videoId,
        title: chosen.title,
        score: ranked[r].score,
        scoreObj: scoreObj,
        stream: {
          url: streamUrl,
          mimeType: isProg ? 'audio/mpeg' : 'application/vnd.apple.mpegurl',
          codec: isProg ? 'mp3' : 'aac',
          format: isProg ? 'mp3' : undefined,
          bitrate: isProg ? 128000 : 160000,
          durationMs: chosen.durationMs || track.durationMs || undefined,
          provider: formatMatchBadge('SoundCloud', scoreObj, isEdit).slice(0, 40),
          ua: VISIONOS_UA,
          headers: { 'User-Agent': VISIONOS_UA }
        }
      };
    }
    return null;
  }

  function resolveViaAudius(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) return null;
    if (deadlineMs && Date.now() > deadlineMs - 1100) return null;

    var isEdit = isEditTrack(track);
    var queries = [buildSearchQuery(track)];
    if (isEdit) {
      var auAlts = buildFallbackQueries(track, true);
      if (auAlts.length > 0) queries.push(auAlts[0]);
    }

    var ranked = null;
    for (var q = 0; q < queries.length; q++) {
      if (lastQuotaHit || !hasCallBudget() || (deadlineMs && Date.now() > deadlineMs - 1000)) break;
      var query = queries[q];
      var searchUrl =
        AUDIUS_API +
        '/tracks/search?query=' +
        encodeURIComponent(query) +
        '&app_name=editvault&limit=10';
      var sRes = safeHttpGetWithRetry(searchUrl, {
        headers: { 'User-Agent': VISIONOS_UA },
        timeout: Math.min(2600, Math.max(900, deadlineMs ? deadlineMs - Date.now() - 500 : 2600))
      }, deadlineMs);
      var sData = safeParseJson(sRes, searchUrl);
      var list = (sData && sData.data) || [];
      if (!Array.isArray(list) || list.length === 0) {
        logInfo('Audius returned 0 tracks for "' + query + '"');
        continue;
      }

      var cands = [];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || !item.id || item.is_stream_gated) continue;
        cands.push({
          videoId: String(item.id),
          title: String(item.title || ''),
          channel: String((item.user && item.user.name) || ''),
          artists: item.user && item.user.name ? [String(item.user.name)] : [],
          album: '',
          durationMs: Number(item.duration || 0) * 1000,
          isYtmSong: false,
          origin: 'audius'
        });
      }

      if (cands.length === 0) continue;
      ranked = pickBestNoCaptchaCandidate(track, cands, forDownload, !isEdit);
      if (ranked) break;
    }
    if (!ranked || !hasCallBudget()) return null;

    var chosen = ranked[0].candidate;
    var scoreObj = ranked[0].scoreObj;
    var locUrl =
      AUDIUS_API +
      '/tracks/' +
      encodeURIComponent(chosen.videoId) +
      '/stream?app_name=editvault&no_redirect=true';
    var rRes = safeHttpGet(locUrl, {
      headers: { 'User-Agent': VISIONOS_UA },
      timeout: Math.min(2400, Math.max(800, deadlineMs ? deadlineMs - Date.now() - 350 : 2400))
    });
    var rData = safeParseJson(rRes, locUrl);
    var streamUrl = rData && typeof rData.data === 'string' ? rData.data : '';
    if (!streamUrl || !isPublicHttpUrl(streamUrl)) return null;

    lastClientTried = 'Audius';
    lastPlayStatus = 'OK';
    lastRangeStatus = 'mp3';
    return {
      videoId: 'au_' + chosen.videoId,
      title: chosen.title,
      score: ranked[0].score,
      scoreObj: scoreObj,
      stream: {
        url: streamUrl,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        format: 'mp3',
        bitrate: 320000,
        durationMs: chosen.durationMs || track.durationMs || undefined,
        provider: formatMatchBadge('Audius', scoreObj, isEdit).slice(0, 40),
        ua: VISIONOS_UA,
        headers: { 'User-Agent': VISIONOS_UA }
      }
    };
  }

  function parseArchiveDurationMs(rawLen) {
    if (rawLen === null || rawLen === undefined) return 0;
    var s = String(rawLen).trim();
    if (!s) return 0;
    if (s.indexOf(':') !== -1) {
      var parts = s.split(':');
      var total = 0;
      for (var i = 0; i < parts.length; i++) {
        var part = parseFloat(parts[i]);
        if (isNaN(part) || part < 0) return 0;
        total = total * 60 + part;
      }
      return Math.round(total * 1000);
    }
    var sec = parseFloat(s);
    if (isNaN(sec) || sec <= 0) return 0;
    return Math.round(sec * 1000);
  }

  function stripArchiveTrackNumber(fileName) {
    var s = String(fileName || '');
    var slash = s.lastIndexOf('/');
    if (slash !== -1) s = s.slice(slash + 1);
    var dot = s.lastIndexOf('.');
    if (dot !== -1) s = s.slice(0, dot);
    s = s.replace(/^\s*\d{1,3}\s*[-.)\]]\s*/, '');
    s = s.replace(/^\s*\d{1,2}\s+/, '');
    s = s.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return s;
  }

  function encodeArchivePath(fileName) {
    var parts = String(fileName || '').split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      out.push(encodeURIComponent(parts[i]));
    }
    return out.join('/');
  }

  function extractArchiveCreators(creator) {
    var out = [];
    if (Array.isArray(creator)) {
      for (var i = 0; i < creator.length; i++) {
        var c = String(creator[i] || '').trim();
        if (c && out.indexOf(c) === -1) out.push(c);
      }
    } else if (creator) {
      var s = String(creator).trim();
      if (s) out.push(s);
    }
    return out;
  }

  function rankArchiveDocs(track, docs) {
    if (!Array.isArray(docs) || docs.length === 0) return [];
    var normTitle = normalizeText(stripEditSuffix(track.title || ''));
    var titleTokens = tokenize(stripEditSuffix(track.title || ''));
    var artists = getArtistList(track);
    var primaryArtist = artists[0] ? normalizeText(artists[0]) : '';
    var queryAlbum = normalizeText(stripHarmlessReleaseTags(getAlbumTitle(track)));
    var isEdit = isEditTrack(track);
    var badWords = ['mashup', 'cover', 'karaoke', 'tribute', 'podcast', '1 hour', 'hour version', 'mixtape', 'best of', 'compilation', 'mp3cut', 'concert', 'live at', 'piano', 'guitar', 'drum', 'trumpet', 'reaction', 'interview'];
    var scored = [];

    for (var i = 0; i < docs.length; i++) {
      var doc = docs[i];
      if (!doc || !doc.identifier) continue;
      var ident = String(doc.identifier);
      var dTitle = String(doc.title || '');
      var dTitleNorm = normalizeText(dTitle);
      var dCreators = extractArchiveCreators(doc.creator);
      var dMeta = (dTitle + ' ' + ident + ' ' + dCreators.join(' ')).toLowerCase();
      var pts = 0;

      if (normTitle && dTitleNorm === normTitle) pts += 60;
      else if (normTitle && dTitleNorm.indexOf(normTitle) !== -1) pts += 35;

      var tHits = 0;
      var dtTokens = tokenize(dTitle);
      for (var t = 0; t < titleTokens.length; t++) {
        if (arrayContainsToken(dtTokens, titleTokens[t], false)) tHits++;
      }
      if (titleTokens.length > 0) pts += Math.round((tHits / titleTokens.length) * 28);

      if (queryAlbum && queryAlbum.length >= 3 && dTitleNorm === queryAlbum) pts += 45;
      else if (queryAlbum && queryAlbum.length >= 4 && dTitleNorm.indexOf(queryAlbum) !== -1) pts += 22;

      if (primaryArtist) {
        var cJoin = normalizeText(dCreators.join(' '));
        if (cJoin.indexOf(primaryArtist) !== -1) pts += 45;
        else if (dMeta.indexOf(primaryArtist) !== -1) pts += 18;
      }

      if (!isEdit) {
        for (var b = 0; b < badWords.length; b++) {
          if (dMeta.indexOf(badWords[b]) !== -1 && normTitle.indexOf(badWords[b]) === -1) {
            pts -= 55;
            break;
          }
        }
        if (/\bvol\.?\s*\d+|\bpart\s*\d+\s*mix|\bremix\b/.test(dMeta) && normTitle.indexOf('remix') === -1) {
          pts -= 30;
        }
      }

      if (pts > -20) {
        scored.push({ doc: doc, pts: pts, creators: dCreators });
      }
    }

    scored.sort(function (a, b) { return b.pts - a.pts; });
    return scored;
  }

  function resolveViaArchiveOrg(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) {
      logInfo('Archive.org skipped (quota/budget reached)');
      return null;
    }
    if (isHostCoolingDown(ARCHIVE_API)) {
      logInfo('Archive.org skipped (temporary cooldown active)');
      return null;
    }
    if (deadlineMs && Date.now() > deadlineMs - 1400) {
      logInfo('Archive.org skipped (deadline too close)');
      return null;
    }

    var primaryArtist = getArtistList(track)[0] || '';
    var cleanTitle = stripHarmlessReleaseTags(track.title || '').replace(/"/g, '').trim();
    var cleanArchiveTitle = cleanTitle.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim() || cleanTitle;
    var cleanArtist = primaryArtist.replace(/"/g, '').trim();
    var cleanAlbum = stripHarmlessReleaseTags(getAlbumTitle(track)).replace(/"/g, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) return null;

    var isEdit = isEditTrack(track);
    var preferSmall = track && track.quality === 'small';
    var titleClause = 'title:"' + cleanArchiveTitle + '"';
    if (!isEdit && cleanAlbum && cleanAlbum.length >= 3 && normalizeText(cleanAlbum) !== normalizeText(cleanArchiveTitle)) {
      titleClause = '(title:"' + cleanArchiveTitle + '" OR title:"' + cleanAlbum + '")';
    }
    var parts = [titleClause];
    if (cleanArtist) {
      parts.push('"' + cleanArtist + '"');
    }
    parts.push('mediatype:audio');
    var lucene = parts.join(' AND ');
    var searchUrl =
      ARCHIVE_API +
      '/advancedsearch.php?q=' +
      encodeURIComponent(lucene) +
      '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&rows=10&output=json';

    var sRes = safeHttpGetWithRetry(searchUrl, {
      headers: { 'User-Agent': VISIONOS_UA, Accept: 'application/json' },
      timeout: Math.min(6000, Math.max(1500, deadlineMs ? deadlineMs - Date.now() - 1000 : 6000))
    }, deadlineMs);
    if (!sRes || !sRes.ok) {
      logInfo('Archive.org search failed (status=' + (sRes ? sRes.status : 0) + ') for "' + cleanArtist + ' ' + cleanTitle + '"');
      return null;
    }
    var sData = safeParseJson(sRes, searchUrl);
    var docs = (sData && sData.response && sData.response.docs) || [];
    if (!Array.isArray(docs) || docs.length === 0) {
      logInfo('Archive.org returned 0 items for "' + cleanArtist + ' ' + cleanTitle + '"');
      return null;
    }

    var rankedDocs = rankArchiveDocs(track, docs);
    var maxProbes = forDownload ? 3 : 2;
    var candidates = [];
    var checkedDocs = 0;

    for (var i = 0; i < rankedDocs.length && checkedDocs < maxProbes; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 900) break;

      var entry = rankedDocs[i];
      var ident = String(entry.doc.identifier);
      var docTitle = String(entry.doc.title || '');
      var metaUrl = ARCHIVE_API + '/metadata/' + encodeURIComponent(ident) + '/files';
      checkedDocs += 1;

      var mRes = safeHttpGetWithRetry(metaUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Accept: 'application/json' },
        timeout: Math.min(5500, Math.max(1200, deadlineMs ? deadlineMs - Date.now() - 600 : 5500))
      }, deadlineMs);
      var mData = safeParseJson(mRes, metaUrl);
      var files = (mData && mData.result) || [];
      if (!Array.isArray(files) || files.length === 0) continue;

      for (var f = 0; f < files.length; f++) {
        var file = files[f];
        if (!file || !file.name) continue;
        var fname = String(file.name);
        var low = fname.toLowerCase();
        if (low.indexOf('__macosx/') !== -1 || low.indexOf('/._') !== -1 || low.indexOf('._') === 0) continue;

        var ext = '';
        var mimeType = '';
        var codec = '';
        var fmtPts = 0;
        if (low.slice(-5) === '.flac') {
          ext = 'flac'; mimeType = 'audio/flac'; codec = 'flac';
          fmtPts = preferSmall ? 1 : 3;
        } else if (low.slice(-4) === '.m4a') {
          ext = 'm4a'; mimeType = 'audio/mp4'; codec = 'aac';
          fmtPts = preferSmall ? 2 : 2;
        } else if (low.slice(-4) === '.mp3') {
          ext = 'mp3'; mimeType = 'audio/mpeg'; codec = 'mp3';
          fmtPts = preferSmall ? 3 : 1;
        } else {
          continue;
        }

        var durMs = parseArchiveDurationMs(file.length);
        var sizeBytes = parseInt(String(file.size || '0'), 10);
        if (isNaN(sizeBytes) || sizeBytes < 100000) continue;

        var strippedName = stripArchiveTrackNumber(fname);
        var genericName = !strippedName || /^(?:track\s*\d+|audio|song|\d+)$/i.test(strippedName);
        var candTitle = genericName ? docTitle : strippedName;
        var artistsList = entry.creators.length > 0 ? entry.creators : [];

        candidates.push({
          videoId: 'ia:' + ident + '/' + fname,
          ident: ident,
          fileName: fname,
          title: candTitle,
          channel: artistsList[0] || '',
          artists: artistsList,
          album: docTitle,
          durationMs: durMs,
          isYtmSong: false,
          origin: 'archive',
          archiveFormat: ext,
          archiveMime: mimeType,
          archiveCodec: codec,
          archiveSize: sizeBytes,
          archiveFmtPts: fmtPts
        });
      }

      var foundExact = false;
      for (var ec = 0; ec < candidates.length; ec++) {
        var es = scoreCandidate(track, candidates[ec], {
          preferAudio: shouldPreferAudio(),
          sponsorIntroMs: 0,
          forDownload: forDownload,
          policy: getMatchPolicy(),
          rejectUnverified: shouldRejectUnverified()
        });
        if (!es.rejected && es.tier === 'exact') {
          foundExact = true;
          break;
        }
      }
      if (foundExact) break;
    }

    if (candidates.length === 0) {
      logInfo('Archive.org found no playable FLAC/M4A/MP3 files for "' + cleanArtist + ' ' + cleanTitle + '"');
      return null;
    }

    var ranked = pickBestNoCaptchaCandidate(track, candidates, forDownload, !isEdit);
    if (!ranked || ranked.length === 0) return null;

    // Sort verified matches by tier/format preference (FLAC first for hi-res/cd, MP3 first for small)
    ranked.sort(function (a, b) {
      if (a.scoreObj.tier === 'exact' && b.scoreObj.tier !== 'exact') return -1;
      if (b.scoreObj.tier === 'exact' && a.scoreObj.tier !== 'exact') return 1;
      if (Math.abs(a.score - b.score) <= 6) {
        var fpDiff = (b.candidate.archiveFmtPts || 0) - (a.candidate.archiveFmtPts || 0);
        if (fpDiff !== 0) return fpDiff;
      }
      return b.score - a.score;
    });

    var downloads = [];
    for (var r = 0; r < ranked.length && downloads.length < 2; r++) {
      var rc = ranked[r].candidate;
      var rs = ranked[r].scoreObj;
      var dlUrl = ARCHIVE_API + '/download/' + encodeURIComponent(rc.ident) + '/' + encodeArchivePath(rc.fileName);
      if (!isPublicHttpUrl(dlUrl)) continue;
      downloads.push({
        url: dlUrl,
        format: rc.archiveFormat,
        mimeType: rc.archiveMime,
        codec: rc.archiveCodec,
        sizeHint: rc.archiveSize,
        durationMs: rc.durationMs || track.durationMs || undefined,
        provider: formatMatchBadge('Archive ' + rc.archiveFormat.toUpperCase(), rs, isEdit).slice(0, 40),
        ua: VISIONOS_UA,
        headers: { 'User-Agent': VISIONOS_UA }
      });
    }
    if (downloads.length === 0) return null;

    var chosen = ranked[0].candidate;
    var scoreObj = ranked[0].scoreObj;
    var primary = downloads[0];
    lastClientTried = 'Archive.org';
    lastPlayStatus = 'OK';
    lastRangeStatus = primary.format;
    logInfo('Archive.org matched "' + chosen.title + '" (' + primary.format.toUpperCase() + ', ' + downloads.length + ' file(s), tier=' + scoreObj.tier + ')');

    return {
      videoId: 'ia_' + chosen.ident.slice(0, 32),
      title: chosen.title,
      score: ranked[0].score,
      scoreObj: scoreObj,
      stream: primary,
      downloads: downloads
    };
  }

  // ---------------------------------------------------------------------------
  // NetEase Cloud Music Backend (music.163.com search + api.qijieya.cn / gdstudio)
  // Full-length 320kbps MP3 & Hi-Res FLAC for global songs + 2025/2026 edits
  // ---------------------------------------------------------------------------

  function isNetEaseTrialUrl(url) {
    var u = String(url || '').toLowerCase();
    if (!u) return true;
    return (
      u.indexOf('jd-musicrep-ts') !== -1 ||
      u.indexOf('music.163.com/404') !== -1 ||
      u.slice(-4) === '/404'
    );
  }

  function estimateMinFullAudioBytes(durationMs, format) {
    var durSec = Number(durationMs || 0) / 1000;
    if (durSec <= 0) return format === 'flac' ? 2000000 : 400000;
    // Reject 30s previews (~450KB at 128k) and 11s audio notices (~180KB)
    if (format === 'flac') {
      return Math.max(1500000, Math.floor(durSec * 38000));
    }
    return Math.max(180000, Math.floor(durSec * 11000));
  }

  function parseContentRangeTotalBytes(headerVal) {
    var raw = String(headerVal || '');
    var slash = raw.lastIndexOf('/');
    if (slash === -1) return 0;
    var tail = raw.slice(slash + 1).trim();
    if (!tail || tail === '*') return 0;
    var n = parseInt(tail, 10);
    return (!isNaN(n) && n > 0) ? n : 0;
  }

  function netEaseArtistsToList(arList) {
    var out = [];
    if (!Array.isArray(arList)) return out;
    for (var i = 0; i < arList.length; i++) {
      var a = arList[i];
      if (a && a.name) out.push(String(a.name).trim());
    }
    return out;
  }

  function isLikelyHtmlBody(body) {
    var sample = String(body || '').slice(0, 64).trim().toLowerCase();
    if (!sample) return false;
    return sample.indexOf('<!doc') === 0 || sample.indexOf('<html') === 0 || sample.indexOf('<script') === 0;
  }

  function resolveNetEasePlayUrl(neteaseId, durationMs, wantFlac, deadlineMs) {
    var qBr = wantFlac ? '2000' : '320';
    var gdBr = wantFlac ? '999' : '320';
    var qUrl = QIJIEYA_API + '?type=url&id=' + encodeURIComponent(String(neteaseId)) + '&br=' + qBr;
    var targetFormat = wantFlac ? 'flac' : 'mp3';
    var minBytes = estimateMinFullAudioBytes(durationMs, targetFormat);

    // 1. Primary resolver: api.qijieya.cn (returns 302 -> *.music.126.net full-length file)
    if (!lastQuotaHit && hasCallBudget() && (!deadlineMs || Date.now() < deadlineMs - 1000)) {
      var qTimeout = Math.min(6500, Math.max(1500, deadlineMs ? deadlineMs - Date.now() - 800 : 6500));
      var qRes = safeHttpGet(qUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Range: 'bytes=0-63' },
        timeout: qTimeout
      });
      if (qRes && qRes.status >= 300 && qRes.status < 400) {
        var loc = getHeaderLower(qRes.headers, 'location');
        if (loc && isPublicHttpUrl(loc) && !isNetEaseTrialUrl(loc) && loc.toLowerCase().indexOf('music.126.net') !== -1) {
          var locLower = loc.split('?')[0].toLowerCase();
          var locIsFlac = locLower.slice(-5) === '.flac';
          if (wantFlac && !locIsFlac) {
            return null;
          }
          return {
            url: loc,
            format: locIsFlac ? 'flac' : 'mp3',
            mimeType: locIsFlac ? 'audio/flac' : 'audio/mpeg',
            codec: locIsFlac ? 'flac' : 'mp3',
            sizeHint: 0,
            via: 'qijieya'
          };
        }
      } else if (qRes && qRes.ok) {
        var ct = String(getHeaderLower(qRes.headers, 'content-type') || '').toLowerCase();
        var body = String(qRes.body || '');
        var total = parseContentRangeTotalBytes(getHeaderLower(qRes.headers, 'content-range'));
        var isFlacMagic = body.slice(0, 4) === 'fLaC';
        var isMp3Magic = body.slice(0, 3) === 'ID3' || (body.length >= 2 && body.charCodeAt(0) === 255);
        var hasAudio = (total >= minBytes) || (total === 0 && (isFlacMagic || isMp3Magic) && body.length > 0);
        if (ct.indexOf('text/html') === -1 && !isLikelyHtmlBody(body) && hasAudio) {
          if (wantFlac && !isFlacMagic && total < estimateMinFullAudioBytes(durationMs, 'flac')) {
            return null;
          }
          var resolvedFlac = isFlacMagic || (wantFlac && total >= estimateMinFullAudioBytes(durationMs, 'flac'));
          return {
            url: qUrl,
            format: resolvedFlac ? 'flac' : 'mp3',
            mimeType: resolvedFlac ? 'audio/flac' : 'audio/mpeg',
            codec: resolvedFlac ? 'flac' : 'mp3',
            sizeHint: total > 0 ? total : 0,
            via: 'qijieya'
          };
        }
      }
    }

    // 2. Failover resolver: music-api.gdstudio.xyz (returns direct JSON { url, br, size })
    if (!lastQuotaHit && hasCallBudget() && !isHostCoolingDown(GDSTUDIO_API) && (!deadlineMs || Date.now() < deadlineMs - 1000)) {
      var gUrl = GDSTUDIO_API + '?types=url&source=netease&id=' + encodeURIComponent(String(neteaseId)) + '&br=' + gdBr;
      var gTimeout = Math.min(6500, Math.max(1500, deadlineMs ? deadlineMs - Date.now() - 800 : 6500));
      var gRes = safeHttpGet(gUrl, {
        headers: { 'User-Agent': VISIONOS_UA, Accept: 'application/json' },
        timeout: gTimeout
      });
      if (gRes && gRes.ok) {
        var gJson = safeParseJson(gRes, gUrl);
        if (gJson && gJson.url && isPublicHttpUrl(gJson.url) && !isNetEaseTrialUrl(gJson.url)) {
          var gSize = parseInt(String(gJson.size || '0'), 10);
          if (isNaN(gSize)) gSize = 0;
          var gLower = String(gJson.url).split('?')[0].toLowerCase();
          var gIsFlac = gLower.slice(-5) === '.flac';
          var gMinBytes = estimateMinFullAudioBytes(durationMs, gIsFlac ? 'flac' : 'mp3');
          if ((!wantFlac || gIsFlac) && (gSize === 0 || gSize >= gMinBytes)) {
            return {
              url: String(gJson.url),
              format: gIsFlac ? 'flac' : 'mp3',
              mimeType: gIsFlac ? 'audio/flac' : 'audio/mpeg',
              codec: gIsFlac ? 'flac' : 'mp3',
              sizeHint: gSize,
              via: 'gdstudio'
            };
          }
        }
      } else if (gRes && gRes.status === 429) {
        logInfo('GDStudio rate-limited (429); cooling down mirror temporarily');
      }
    }

    return null;
  }

  function resolveViaNetEase(track, forDownload, deadlineMs) {
    if (lastQuotaHit || !hasCallBudget()) {
      logInfo('NetEase skipped (quota/budget reached)');
      return null;
    }
    if (deadlineMs && Date.now() > deadlineMs - 1400) {
      logInfo('NetEase skipped (deadline too close)');
      return null;
    }

    var primaryArtist = getArtistList(track)[0] || '';
    var cleanTitle = stripHarmlessReleaseTags(track.title || '').trim();
    if (!cleanTitle) return null;

    var isEdit = isEditTrack(track);
    var queries = [];
    var mainQ = (primaryArtist ? primaryArtist + ' ' : '') + cleanTitle;
    queries.push(mainQ.trim());

    var baseOnly = stripEditSuffix(cleanTitle).trim();
    if (isEdit && baseOnly && normalizeText(baseOnly) !== normalizeText(cleanTitle) && primaryArtist) {
      queries.push((primaryArtist + ' ' + baseOnly).trim());
    }

    var candidates = [];
    for (var qi = 0; qi < queries.length; qi++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 1200) break;
      var q = queries[qi];
      var sUrl = NETEASE_SEARCH_URL + '?s=' + encodeURIComponent(q) + '&type=1&limit=10';
      var sTimeout = Math.min(6500, Math.max(1500, deadlineMs ? deadlineMs - Date.now() - 1000 : 6500));
      var sRes = safeHttpGetWithRetry(sUrl, {
        headers: {
          'User-Agent': VISIONOS_UA,
          Referer: NETEASE_REFERER,
          Accept: 'application/json'
        },
        timeout: sTimeout
      }, deadlineMs);
      if (!sRes || !sRes.ok) {
        logInfo('NetEase search failed (status=' + (sRes ? sRes.status : 0) + ') for "' + q + '"');
        continue;
      }
      var sData = safeParseJson(sRes, sUrl);
      var songs = (sData && sData.result && sData.result.songs) || [];
      if (!Array.isArray(songs) || songs.length === 0) {
        logInfo('NetEase returned 0 tracks for "' + q + '"');
        continue;
      }
      for (var i = 0; i < songs.length; i++) {
        var s = songs[i];
        if (!s || !s.id || !s.name) continue;
        var arList = netEaseArtistsToList(s.ar || s.artists);
        candidates.push({
          videoId: 'ne:' + String(s.id),
          neteaseId: String(s.id),
          title: String(s.name),
          channel: arList[0] || '',
          artists: arList,
          album: (s.al && s.al.name) ? String(s.al.name) : '',
          durationMs: Number(s.dt || s.duration || 0),
          isYtmSong: true,
          origin: 'netease'
        });
      }
      if (candidates.length > 0) break;
    }

    if (candidates.length === 0) return null;

    var ranked = pickBestNoCaptchaCandidate(track, candidates, forDownload, !isEdit);
    if (!ranked || ranked.length === 0) return null;

    var chosen = ranked[0].candidate;
    var scoreObj = ranked[0].scoreObj;
    var wantFlac = Boolean(forDownload && track && track.quality === 'hi-res');
    var downloads = [];

    if (wantFlac && currentCallRequests <= currentCallBudget - 2 && (!deadlineMs || Date.now() < deadlineMs - 2400)) {
      var flacStream = resolveNetEasePlayUrl(chosen.neteaseId, chosen.durationMs || track.durationMs || 0, true, deadlineMs);
      if (flacStream) {
        downloads.push({
          url: flacStream.url,
          format: 'flac',
          mimeType: 'audio/flac',
          codec: 'flac',
          sizeHint: flacStream.sizeHint || undefined,
          durationMs: chosen.durationMs || track.durationMs || undefined,
          provider: formatMatchBadge('NetEase FLAC', scoreObj, isEdit).slice(0, 40),
          ua: VISIONOS_UA,
          headers: { 'User-Agent': VISIONOS_UA }
        });
      }
    }

    var mp3Stream = resolveNetEasePlayUrl(chosen.neteaseId, chosen.durationMs || track.durationMs || 0, false, deadlineMs);
    if (mp3Stream) {
      var fmt = mp3Stream.format || 'mp3';
      downloads.push({
        url: mp3Stream.url,
        format: fmt,
        mimeType: mp3Stream.mimeType || 'audio/mpeg',
        codec: mp3Stream.codec || 'mp3',
        sizeHint: mp3Stream.sizeHint || undefined,
        durationMs: chosen.durationMs || track.durationMs || undefined,
        provider: formatMatchBadge('NetEase ' + fmt.toUpperCase(), scoreObj, isEdit).slice(0, 40),
        ua: VISIONOS_UA,
        headers: { 'User-Agent': VISIONOS_UA }
      });
    }

    if (downloads.length === 0) {
      logInfo('NetEase matched "' + chosen.title + '" (id=' + chosen.neteaseId + ') but no full-length stream was returned');
      return null;
    }

    var primary = downloads[0];
    lastClientTried = 'NetEase';
    lastPlayStatus = 'OK';
    lastRangeStatus = primary.format;
    logInfo('NetEase matched "' + chosen.title + '" (' + primary.format.toUpperCase() + ', ' + downloads.length + ' file(s), tier=' + scoreObj.tier + ')');

    return {
      videoId: 'ne_' + chosen.neteaseId,
      title: chosen.title,
      score: ranked[0].score,
      scoreObj: scoreObj,
      stream: primary,
      downloads: downloads
    };
  }

  function runNoCaptchaBackend(label, fn) {
    try {
      return fn();
    } catch (e) {
      logInfo(label + ' backend error: ' + (e && e.message ? e.message : String(e)));
      return null;
    }
  }

  function resolveNoCaptcha(track, forDownload, deadlineMs) {
    var best = null;
    var isEdit = isEditTrack(track);
    var consider = function (hit) {
      if (!hit || !hit.stream) return;
      if (!best || hit.score > best.score) best = hit;
    };

    var isStrong = function (hit) {
      return Boolean(hit && hit.scoreObj && (hit.scoreObj.tier === 'exact' || hit.scoreObj.tier === 'verified-edit'));
    };

    var hasIsrc = hasValidIsrc(track);
    var order = (isEdit && !hasIsrc)
      ? (forDownload
        ? ['netease', 'audius', 'jiosaavn', 'archive', 'soundcloud', 'saavn-rest']
        : ['netease', 'soundcloud', 'audius', 'jiosaavn', 'archive', 'saavn-rest'])
      : (forDownload
        ? ['netease', 'archive', 'jiosaavn', 'audius', 'saavn-rest', 'soundcloud']
        : ['netease', 'archive', 'jiosaavn', 'soundcloud', 'audius', 'saavn-rest']);

    for (var i = 0; i < order.length; i++) {
      if (lastQuotaHit || !hasCallBudget()) break;
      if (deadlineMs && Date.now() > deadlineMs - 1000) break;
      var name = order[i];
      var hit = null;
      if (name === 'netease') {
        hit = runNoCaptchaBackend('NetEase', function () {
          return resolveViaNetEase(track, forDownload, deadlineMs);
        });
      } else if (name === 'archive') {
        hit = runNoCaptchaBackend('Archive.org', function () {
          return resolveViaArchiveOrg(track, forDownload, deadlineMs);
        });
      } else if (name === 'saavn-rest') {
        hit = runNoCaptchaBackend('SaavnREST', function () {
          return resolveViaSaavnRest(track, forDownload, deadlineMs);
        });
      } else if (name === 'jiosaavn') {
        hit = runNoCaptchaBackend('JioSaavn', function () {
          return resolveViaJioSaavn(track, forDownload, deadlineMs);
        });
      } else if (name === 'audius') {
        hit = runNoCaptchaBackend('Audius', function () {
          return resolveViaAudius(track, forDownload, deadlineMs);
        });
      } else if (name === 'soundcloud') {
        hit = runNoCaptchaBackend('SoundCloud', function () {
          return resolveViaSoundCloud(track, forDownload, deadlineMs);
        });
      }
      if (hit) {
        if (isStrong(hit)) return hit;
        consider(hit);
      }
    }
    return best;
  }

  function makeTrackKey(track) {
    var primaryArtist = getArtistList(track)[0] || '';
    var id = String(track.id || track.uri || (primaryArtist + ':' + track.title));
    var dur = Number(track.durationMs || 0);
    var strict = getMatchPolicy().name;
    return (id + '|' + dur + '|' + strict).slice(0, 96);
  }

  function makeMissKey(kind, track) {
    return 'miss:' + kind + ':' + makeTrackKey(track);
  }

  function buildAudioSourceResponse(entry, track, skipMs) {
    var stream = entry.stream;
    var response = {
      url: stream.url,
      headers: stream.headers || { 'User-Agent': stream.ua || VISIONOS_UA },
      mimeType: stream.mimeType,
      durationMs: stream.durationMs || track.durationMs || undefined,
      expiresInMs: STREAM_EXPIRES_MS
    };

    if (hasFeature('audio.quality')) {
      response.codec = stream.codec || 'aac';
      if (stream.sampleRate && stream.sampleRate >= 8000 && stream.sampleRate <= 768000) {
        response.sampleRate = stream.sampleRate;
      }
    }

    var sourceNote = entry.sourceLabel || formatMatchBadge('EditVault', entry.scoreObj, entry.isEdit);
    if (skipMs > 0) {
      sourceNote += ' · Skip ' + Math.round(skipMs / 1000) + 's';
    }
    response.source = sourceNote.slice(0, 80);

    return response;
  }

  // ---------------------------------------------------------------------------
  // 9. Register Hooks & Events (Orpheon / Revera apiVersion: 1)
  // ---------------------------------------------------------------------------

  myspoti.provide('audio-source', function (rawTrack) {
    try {
      return handleAudioSource(rawTrack);
    } catch (e) {
      logInfo('audio-source recovered from error: ' + (e && e.message ? e.message : String(e)));
      return hasFeature('results') ? { outcome: 'not-found' } : null;
    }
  });

  function handleAudioSource(rawTrack) {
    if (!rawTrack || !rawTrack.title) return null;

    resetCallDiagnostics(MAX_AUDIO_REQS);
    var startedAt = Date.now();
    var deadlineMs = startedAt + AUDIO_DEADLINE_MS;
    var missKey = makeMissKey('st', rawTrack);
    if (readCache(missKey)) {
      logInfo('audio-source skipped (recent miss cache for "' + rawTrack.title + '"; saves quota)');
      return hasFeature('results') ? { outcome: 'not-found' } : null;
    }

    var track = resolveReferenceMetadata(rawTrack, deadlineMs);
    logSearchStart('audio', track);
    var trackKey = makeTrackKey(track);
    var queueKey = 'queue:' + trackKey;
    var qualityPref = getQualityPref();
    var mode = getSourceMode();
    var noCaptchaOnly = mode.indexOf('No-Captcha') === 0;
    var ytOnly = mode.indexOf('YouTube only') === 0;
    var isEdit = isEditTrack(track);
    var targetDurMs = Number(track.durationMs || 0);

    var cachedQueue = readCache(queueKey);
    if (cachedQueue && Array.isArray(cachedQueue.entries) && cachedQueue.cursor < cachedQueue.entries.length) {
      var nextEntry = cachedQueue.entries[cachedQueue.cursor];
      cachedQueue.cursor += 1;
      writeTrackedCache(queueKey, cachedQueue, QUEUE_CACHE_TTL_MS);
      if (nextEntry && nextEntry.stream && isPublicHttpUrl(nextEntry.stream.url)) {
        writeTrackedCache('skip:' + track.uri, nextEntry.sponsorSkipMs || 0, 15 * 60 * 1000);
        logInfo('Serving fallback candidate #' + cachedQueue.cursor + ' for ' + track.title);
        return buildAudioSourceResponse(nextEntry, track, nextEntry.sponsorSkipMs || 0);
      }
    }

    var entries = [];
    var matchedVid = '-';
    var tryYt = !noCaptchaOnly && (ytOnly || !isYtBotBlocked() || (!isProxyStreamBlocked() && hasHealthyBuiltinProxy()));

    if (tryYt) {
      var res = rankCandidates(track, false, deadlineMs, ytOnly);
      if ((res.rateLimited || lastQuotaHit) && hasFeature('results')) {
        logInfo('audio-source rate-limited (' + pruneHttpLedger() + '/' + MAX_HTTP_PER_MIN + ' req/min)');
        return { outcome: 'rate-limited', retryAfterMs: getQuotaRetryAfterMs() };
      }
      if (res.ranked && res.ranked.length > 0) {
        for (var i = 0; i < res.ranked.length && i < 2; i++) {
          if (lastQuotaHit || !hasCallBudget()) break;
          if (entries.length === 0 && lastBotCheckHit && !ytOnly && (isProxyStreamBlocked() || !hasHealthyBuiltinProxy())) break;
          if (entries.length > 0 && Date.now() > deadlineMs - 1400) break;
          if (Date.now() > deadlineMs - 850) break;
          var item = res.ranked[i];
          var streams = resolveStreamsForVideo(item.candidate, deadlineMs, i === 0 ? 2 : 1);
          var picked = pickVerifiedStream(streams, qualityPref, false, deadlineMs, targetDurMs, isEdit);
          if (!picked) continue;
          if (entries.length === 0) matchedVid = item.candidate.videoId;
          entries.push({
            videoId: item.candidate.videoId,
            title: item.candidate.title,
            stream: picked,
            scoreObj: item.scoreObj,
            sponsorSkipMs: item.sponsorSkipMs || 0,
            isEdit: isEdit
          });
          if (entries.length >= 2 || Date.now() > deadlineMs - 1500) break;
        }
      }
      if (entries.length === 0 && lastBotCheckHit && !ytOnly) {
        markYtBotBlocked();
      }
    }

    if (entries.length === 0 && !ytOnly && !lastQuotaHit && hasCallBudget()) {
      var ncHit = resolveNoCaptcha(track, false, deadlineMs);
      if (ncHit && ncHit.stream) {
        matchedVid = ncHit.videoId;
        entries.push({
          videoId: ncHit.videoId,
          title: ncHit.title,
          stream: ncHit.stream,
          scoreObj: ncHit.scoreObj,
          sponsorSkipMs: 0,
          isEdit: isEdit,
          sourceLabel: ncHit.stream.provider
        });
      }
    }

    logInfo(
      'audio-source: match=' + matchedVid +
      ' tier=' + (entries[0] && entries[0].scoreObj ? entries[0].scoreObj.tier : 'none') +
      ' strict=' + getMatchPolicy().name +
      ' client=' + lastClientTried +
      ' play=' + lastPlayStatus +
      ' range=' + lastRangeStatus +
      ' reqs=' + currentCallRequests + (currentBudgetHit ? '(cap)' : '') +
      ' quota=' + pruneHttpLedger() + '/' + MAX_HTTP_PER_MIN
    );

    if (entries.length === 0) {
      if (lastQuotaHit && hasFeature('results')) {
        return { outcome: 'rate-limited', retryAfterMs: getQuotaRetryAfterMs() };
      }
      writeTrackedCache(missKey, true, MISS_CACHE_TTL_MS);
      return hasFeature('results') ? { outcome: 'not-found' } : null;
    }

    writeTrackedCache(queueKey, { entries: entries, cursor: 1 }, QUEUE_CACHE_TTL_MS);
    writeTrackedCache('skip:' + track.uri, entries[0].sponsorSkipMs || 0, 15 * 60 * 1000);

    return buildAudioSourceResponse(entries[0], track, entries[0].sponsorSkipMs || 0);
  }

  myspoti.provide('download-source', function (rawQuery) {
    try {
      return handleDownloadSource(rawQuery);
    } catch (e) {
      logInfo('download-source recovered from error: ' + (e && e.message ? e.message : String(e)));
      return hasFeature('results') ? { outcome: 'not-found' } : [];
    }
  });

  function handleDownloadSource(rawQuery) {
    if (!rawQuery || !rawQuery.title) return [];

    resetCallDiagnostics(MAX_DOWNLOAD_REQS);
    var startedAt = Date.now();
    var deadlineMs = startedAt + DOWNLOAD_DEADLINE_MS;
    var missKey = makeMissKey('dl', rawQuery);
    if (readCache(missKey)) {
      logInfo('download-source skipped (recent miss cache for "' + rawQuery.title + '"; saves quota)');
      return hasFeature('results') ? { outcome: 'not-found' } : [];
    }

    var query = resolveReferenceMetadata(rawQuery, deadlineMs);
    logSearchStart('dl', query);
    var qualityPref = getQualityPref();
    if (query.quality === 'small') qualityPref = 'Fast AAC / M4A';
    var mode = getSourceMode();
    var noCaptchaOnly = mode.indexOf('No-Captcha') === 0;
    var ytOnly = mode.indexOf('YouTube only') === 0;
    var isEdit = isEditTrack(query);
    var rejectUnverified = shouldRejectUnverified();

    var verifiedDownloads = [];
    var matchedVid = '-';
    var matchedTier = 'none';
    var targetDurMs = Number(query.durationMs || 0);
    var tryYt = !noCaptchaOnly && (ytOnly || !isYtBotBlocked() || (!isProxyStreamBlocked() && hasHealthyBuiltinProxy()));

    if (tryYt) {
      var res = rankCandidates(query, true, deadlineMs, ytOnly);
      if ((res.rateLimited || lastQuotaHit) && (!res.ranked || res.ranked.length === 0)) {
        logInfo('download-source rate-limited (' + pruneHttpLedger() + '/' + MAX_HTTP_PER_MIN + ' req/min)');
        return hasFeature('results') ? { outcome: 'rate-limited', retryAfterMs: getQuotaRetryAfterMs() } : [];
      }
      if (res.ranked && res.ranked.length > 0) {
        var hasKnownClient = Boolean(getPreferredClientName());
        for (var i = 0; i < res.ranked.length && i < 3 && verifiedDownloads.length < MAX_DOWNLOAD_RESULTS; i++) {
          if (lastQuotaHit || !hasCallBudget()) break;
          if (verifiedDownloads.length === 0 && lastBotCheckHit && !ytOnly && (isProxyStreamBlocked() || !hasHealthyBuiltinProxy())) break;
          if (Date.now() > deadlineMs - 1600) break;
          var item = res.ranked[i];
          var maxClients = i === 0 ? (hasKnownClient ? 2 : 2) : 1;
          var streams = resolveStreamsForVideo(item.candidate, deadlineMs, maxClients);
          var chosenForVideo = pickVerifiedStream(streams, qualityPref, true, deadlineMs, targetDurMs, isEdit);
          if (!chosenForVideo) continue;

          var fmt = downloadFormatFromStream(chosenForVideo);
          if (!fmt) continue;

          var actualDur = Number(chosenForVideo.durationMs || item.candidate.durationMs || 0);
          var durOk = fitsDownloadDurationWindow(targetDurMs, actualDur, isEdit);
          if (!durOk && rejectUnverified) {
            logInfo(
              'download-source skipped wrong-duration stream for "' + query.title + '": ' +
              (actualDur / 1000).toFixed(1) + 's vs target ' + (targetDurMs / 1000).toFixed(1) + 's'
            );
            continue;
          }

          if (matchedVid === '-') {
            matchedVid = item.candidate.videoId;
            matchedTier = item.scoreObj ? item.scoreObj.tier : 'verified';
          }
          var descriptor = {
            url: chosenForVideo.url,
            format: fmt,
            headers: chosenForVideo.headers || { 'User-Agent': chosenForVideo.ua || VISIONOS_UA },
            provider: formatMatchBadge(chosenForVideo.provider || 'EditVault', item.scoreObj, isEdit).slice(0, 40)
          };
          if (chosenForVideo.sizeHint && chosenForVideo.sizeHint > 0) {
            descriptor.sizeHint = chosenForVideo.sizeHint;
          }
          verifiedDownloads.push(descriptor);
          if (item.scoreObj && (item.scoreObj.tier === 'exact' || item.scoreObj.tier === 'verified-edit')) {
            break;
          }
        }
      }
      if (verifiedDownloads.length === 0 && lastBotCheckHit && !ytOnly) {
        markYtBotBlocked();
      }
    }

    if (verifiedDownloads.length === 0 && !ytOnly && !lastQuotaHit && hasCallBudget()) {
      var ncDl = resolveNoCaptcha(query, true, deadlineMs);
      if (ncDl && ncDl.stream) {
        var ncList = Array.isArray(ncDl.downloads) && ncDl.downloads.length > 0 ? ncDl.downloads : [ncDl.stream];
        for (var nci = 0; nci < ncList.length && verifiedDownloads.length < MAX_DOWNLOAD_RESULTS; nci++) {
          var ncItem = ncList[nci];
          if (!ncItem || !ncItem.url) continue;
          var ncFmt = downloadFormatFromStream(ncItem);
          var ncDur = Number(ncItem.durationMs || 0);
          if (!ncFmt || (rejectUnverified && !fitsDownloadDurationWindow(targetDurMs, ncDur, isEdit))) continue;
          if (matchedVid === '-') {
            matchedVid = ncDl.videoId;
            matchedTier = ncDl.scoreObj ? ncDl.scoreObj.tier : 'verified';
          }
          var ncDesc = {
            url: ncItem.url,
            format: ncFmt,
            headers: ncItem.headers || { 'User-Agent': ncItem.ua || VISIONOS_UA },
            provider: String(ncItem.provider || 'EditVault').slice(0, 40)
          };
          if (ncItem.sizeHint && ncItem.sizeHint > 0) {
            ncDesc.sizeHint = ncItem.sizeHint;
          }
          verifiedDownloads.push(ncDesc);
        }
      }
    }

    logInfo(
      'download-source: match=' + matchedVid +
      ' tier=' + matchedTier +
      ' strict=' + getMatchPolicy().name +
      ' client=' + lastClientTried +
      ' play=' + lastPlayStatus +
      ' range=' + lastRangeStatus +
      ' reqs=' + currentCallRequests + (currentBudgetHit ? '(cap)' : '') +
      ' quota=' + pruneHttpLedger() + '/' + MAX_HTTP_PER_MIN
    );

    if (verifiedDownloads.length === 0) {
      if (lastQuotaHit && hasFeature('results')) {
        return { outcome: 'rate-limited', retryAfterMs: getQuotaRetryAfterMs() };
      }
      writeTrackedCache(missKey, true, MISS_CACHE_TTL_MS);
      return hasFeature('results') ? { outcome: 'not-found' } : [];
    }
    return verifiedDownloads.slice(0, MAX_DOWNLOAD_RESULTS);
  }

  myspoti.on('playback', function (event) {
    if (!shouldSkipIntros()) return;
    if (!event || event.type !== 'start') return;
    if (event.origin !== 'audio-source' || event.providerId !== EXTENSION_ID) return;
    if (!event.track || !event.track.uri) return;

    var now = Date.now();
    if (event.track.uri === lastAutoSkippedUri && now - lastAutoSkippedAt < 10000) return;

    var skipMs = Number(readCache('skip:' + event.track.uri) || 0);
    if (skipMs <= 2000) return;
    if (event.durationMs && skipMs >= event.durationMs - 5000) return;

    try {
      var ok = myspoti.player.seek(skipMs);
      if (ok) {
        lastAutoSkippedUri = event.track.uri;
        lastAutoSkippedAt = now;
        logInfo('Skipped SponsorBlock intro (' + Math.round(skipMs / 1000) + 's) on ' + event.track.title);
      }
    } catch (e) {
      logInfo('Could not auto-seek past intro: ' + e.message);
    }
  });

  myspoti.on('setting', function (event) {
    if (!event || !event.key) return;
    if (event.key === 'clear_cache' && event.pressed) {
      clearAllCache();
      return;
    }
    if (event.key === 'api_base_url') {
      var url = getCustomApiBase();
      if (url && !isHostAllowed(url)) {
        logInfo('Custom API host "' + extractHostname(url) + '" is not in manifest network.hosts');
      } else {
        logInfo('Custom API URL updated');
      }
      clearAllCache();
      return;
    }
    logInfo('Setting updated: ' + event.key + ' = ' + String(getSetting(event.key, '')));
  });

  logInfo('Loaded v4.2.6 apiVersion 1 (' + ALLOWED_HOSTS.length + ' allowlisted hosts, cap ' + MAX_HTTP_PER_MIN + '/min)');
})();
