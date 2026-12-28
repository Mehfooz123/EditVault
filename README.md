# EditVault (v4.2.6)

Revera / Orpheon / Myspoti extension (`apiVersion: 1`) for **strict timestamp-verified audio playback and offline downloads** across standard songs and slowed/reverb/hardstyle/sped-up edits.

## Files
- `manifest.json` — strict permissions, exact host allowlist (29 hosts), and playback/verification settings
- `main.js` — ES5 / Rhino-compatible runtime with strict matching, NetEase 320k MP3 / Hi-Res FLAC, Internet Archive, JioSaavn, SoundCloud, Audius, and YouTube failover

## What's New in v4.2.6
- **NetEase Cloud Music 320kbps MP3 / Hi-Res FLAC backend**:
  - Searches `music.163.com/api/cloudsearch/pc` for exact artist, title, album, and millisecond-accurate duration (`dt`).
  - Resolves full-length **320 kbps MP3** (and **Hi-Res FLAC** fallback/option when `quality: "hi-res"`) via `api.qijieya.cn` with automatic JSON failover to `music-api.gdstudio.xyz`.
  - Verified live across global rock/EDM tracks and 2025/2026 hardstyle / slowed+reverb edits (including `SWEET BUT PSYCHO - HARDSTYLE`, `I kissed a girl - Hardstyle`, `Heroes (we could be)`, `Nevada (Slowed & Reverb)`, and `Outside - slowed + reverb`).
  - Strictly rejects 30-second trial clips (`jd-musicrep-ts`), HTML/404 responses, and undersized audio files before returning a link.
  - Runs first in No-Captcha failover so songs typically resolve in **2 requests** instead of timing out across multiple fallback services on slow cellular connections.
- **Archive.org parenthetical title cleanup**: Strips `(` / `)` from `title:"..."` queries so titles like `Heroes (we could be)` search cleanly when Archive.org is needed.
- **Exempts healthy NetEase hosts from cooldown bans**: `music.163.com`, `api.qijieya.cn`, and `*.music.126.net` are never locked out for 10–30 minutes after a single slow mobile timeout.

## Previous Releases
- **v4.2.5**: Fixed Archive.org silently skipping on Android by percent-encoding `&fl%5B%5D=`, exempting `archive.org` from cooldown bans, raising mobile timeouts (`6s`/`5.5s`), adding explicit status logs, and ignoring `music`/`lyricist`/`starring` credits in JioSaavn artist matching.
- **v4.2.4**: Added Internet Archive (`archive.org`) direct FLAC/M4A/MP3 fallback and FLAC format recognition.
- **v4.2.3**: Added `80 req/min` ceiling, per-track request budgets, YouTube bot-block cooldown skip, SoundCloud HLS-only download breaker, 3-minute miss cache, and dead/HTML-challenge mirror cooldowns.
- **v4.2.2**: Hyphen-free search queries, `Artist A x Artist B - Title` mashup fix, no retry on timed-out proxy mirrors.
- **v4.2.1**: Safe `(with Artist)` / `(feat. ...)` stripping, tight ±3.0s strict edit timestamps, JioSaavn prioritized ahead of `saavn.sumit.co`.
- **v4.2.0**: Object-shaped `artists`/`album` extraction, custom/gym edit artist relaxation with +30 exact-artist bonus, Piped/Invidious search fallback.
- **v4.1.1**: Zero-regex `indexOf` scanners for SoundCloud HTML/JS bundles.

## Declared Network Hosts (29)
- `music.youtube.com`
- `youtubei.googleapis.com`
- `www.youtube.com`
- `*.googlevideo.com`
- `sponsor.ajay.app`
- `www.jiosaavn.com`
- `saavn.sumit.co`
- `*.saavncdn.com`
- `soundcloud.com`
- `a-v2.sndcdn.com`
- `api-v2.soundcloud.com`
- `*.soundcloud.cloud`
- `*.sndcdn.com`
- `*.audius.co`
- `pipedapi.kavin.rocks`
- `pipedapi-libre.kavin.rocks`
- `pipedapi.adminforge.de`
- `api.piped.private.coffee`
- `api.piped.yt`
- `inv.nadeko.net`
- `invidious.nerdvpn.de`
- `yewtu.be`
- `api.deezer.com`
- `itunes.apple.com`
- `archive.org`
- `music.163.com`
- `api.qijieya.cn`
- `music-api.gdstudio.xyz`
- `*.music.126.net`

## Note on Interactive Prompts in Revera
Orpheon/Revera `apiVersion: 1` extensions run headless in the sandbox and do not have a modal dialog API. EditVault v4.2.6 fails closed with `not-found` on uncertain matches, badges verified matches in the source/provider string (e.g. `NetEase MP3 · Exact ±0.0s`), and logs exact queries, request budgets, and rejection reasons to Revera's extension logs.
