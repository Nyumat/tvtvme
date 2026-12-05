# FMHY Live TV / Sports recon (2026-11-16)

Source: FMHY [`Streaming.md`](https://raw.githubusercontent.com/wiki/fmhy/FMHY/Streaming.md) → "Live TV / Sports" (also rendered at [fmhy.net/video](https://fmhy.net/video)). ~80 unique sites across **Live TV**, **Live Sports**, and **Sports Replays** were probed by 8 parallel recon agents using live HTTP checks, HTML/JS greps, endpoint probes, GitHub scraper artifacts, and sampled streams.

## Feasibility bar (tvtvme Live TV)

- [`apps/web/lib/live/open-playlists.ts`](../apps/web/lib/live/open-playlists.ts) ingests M3U playlists via `OPEN_PLAYLIST_SOURCES` (`{ id, url, country: "US" | "CA", providerLabel?, countries?, tvgIdRegions?, epgUrls? }`).
- [`apps/web/lib/live/m3u-parser.ts`](../apps/web/lib/live/m3u-parser.ts) accepts **only HTTPS URLs ending in `.m3u8`** (optional query/hash). YouTube, Twitch, non-HTTPS, DASH/mp4 are rejected. Standard `#EXTINF` attributes and `#EXTVLCOPT:http-user-agent` / `http-referrer` are supported.
- [`apps/web/lib/live/tvnow.ts`](../apps/web/lib/live/tvnow.ts) demonstrates the alternative: a small JSON-API adapter that maps `channels[].playback` into `LiveChannel` and registers playback headers.
- All upstream stream URLs must be registered in [`open-stream-registry.ts`](../apps/web/lib/live/open-stream-registry.ts); [`guide-utils.ts`](../apps/web/lib/live/guide-utils.ts) dedupes by `sourceUrl`/`id` and fills EPG by name.

Result: **1 drop-in playlist provider, 6 adapter providers, ~74 skips.**

## Added providers

| Provider | Tier | Endpoint(s) | Channels | Notes |
|---|---|---|---|---|
| FreeTVGarden | A (drop-in) | `raw.githubusercontent.com/abhijeet620380/freetvgarden-data-v2/main/iptv/countries/{us,ca}.m3u` | 1,879 US / 145 CA HTTPS `.m3u8` | Standard EXTINF, no headers. ~840 US streams new after dedupe. EPG is **JSON**, not XMLTV — do not wire `epgUrls`. |
| TV.Jest / WorldNews24 | B | `https://tvdata.jest.one` | 11 direct HTTPS `.m3u8` news feeds of 20 channels | Filter YouTube + `data:` entries. (Al Jazeera, DW, Bloomberg, CBS, TRT, RT, CGTN, NHK, CNA, ABC, i24NEWS) |
| Famelack | B | `https://data.famelack.com/tv/countries/{us,ca}.json` | 1,511 US / 156 CA HTTPS `.m3u8` | Skip `isGeoBlocked`; overlaps FreeTVGarden (1,103 shared URLs) → fallback value. |
| SHOWROOM | B | `https://www.showroom-live.com/api/live/onlives` | ~547 live rooms, direct `.m3u8`, no token | Ephemeral JP idol streams; poll fresh each load. |
| TV Explorer | B | `https://tvexplorer.live/project/data/channels.json` | ~9,530 HTTPS `.m3u8` (1,465 US / 169 CA) | `sources[]` carries referer/UA. Mostly overlaps iptv-org; value is metadata + headers. |
| Koryo TV / KCNA | B (static) | `live.koryocdn.org/{kctv,ryongnamsan,sports}/index.m3u8`, `stream.intchoson.com/kctv/main_stream.m3u8`, `streamer.nknews.org/tvhls/stream.m3u8` | 5 static feeds | nknews needs `Referer: https://kcnawatch.org/`. Niche; mark `[Not 24/7]`. |

## Already covered — no action

- **TVNow** — `tvnow.st/api/channels`, 175 direct `.m3u8`, already implemented in `tvnow.ts` (verified live with 175 channels).
- **Xumo** — `iptv-org .../streams/us_xumo.m3u`, 107 channels, Samsung EPG.
- **Pluto** — `BuddyChewChew .../plutotv_us.m3u`, 457 channels, Pluto guide API.
- All 10 existing playlist sources healthy (HTTP 200): iptv-org `us.m3u` (1,497 EXTINF / 1,488 `.m3u8`), `ca.m3u` (264 / 263), `eng.m3u` (3,037 / 2,925), Free-TV `playlist.m3u8` (2,203 / 1,937), Pluto (457 / 457), Tubi (181 / 181), Roku (255 / 255), Xumo (107 / 107), STIRR (89 / 89), DistroTV (8 / 8).

## Skipped (Tier C) — with reasons

- **Embed-only / anti-scrape:** NTV (`/api/get-channels` 1,738 channels but 0 `.m3u8`), zlive (rotating envelope keys specifically to break scrapers), DamiTV / 90minutes (`READ_ME: raw m3u8 URLs not provided`, datacenter 403), DaddyLive (community M3U's host DNS-dead since 2025), SportsBite, Cinevid, StreamSports99, xyzstreams (dead backend), CXtv (tokenized per-channel pages), Live24 (blogspot embeds), TV247US (runtime-only stream URLs).
- **Event sports / proprietary players:** StreamEast (Cloudflare + brand domain seized), Sportsurge / Tap4Sport (Cloudflare), BINTV / TimStreams (expiring ticket + PNG→TS decoder), StreamCorner, PPV.ST (Turnstile), AuraSports, WatchSports.su, Strumyk/Strims24, RoxieStreams, Reedstreams, TotalSportek / Sportsurge.st (informational only), CMVTV (takedown), Fantastic Soda, Streami, FalconStreams, CricHD, TheTVApp, MainPortal66, FCTV33, VIP Box, Guide TV, NBAMonster, OnHockey, RacingLap, OvertakeFans (AceStream), FreeF1 (scheduler only), Tiz-Cycling (YouTube), FawaNews (blog), Baked.live (YouTube rooms), election.run (YT/Twitch/Kick), AwardStreams (CF + Twitch), Puffer (signup + DASH), Watchott (domain repurposed), Rerace (NXDOMAIN).
- **Not providers:** TVCL / TitanTV (listings only), EasyWebTV / IPTV Web / Rive / Global Free TV / TVAtlas / 1Tube (frontends over iptv-org or famelack data), kool.to / huhu.to / vavoo.to / oha.to (MediaHub session addons), vipotv / SquidTV / WatchTVs (directories or landing pages).
- **Borderline B− (real work, low ROI):** ScoreZone TV (`/api/iptv/channels`, 452 channels but signed raw MPEG-TS expiring ~10 min + Origin lock), StreamFree (expiring signed tokens + `.js` segments), Futbol-X (plain `.m3u8` but event-keyed), FSL (per-channel base64 + offline 404s), F1 Live / Pitsport / NontonGP / SportOnTV (clean APIs but embeds/expiring tokens).

## Sports Replays subsection

All 15+ entries are VOD libraries, download/torrent sites, or YouTube archives. Zero `.m3u8` and no linear channels found — **all out of scope** for the Live TV provider ingest. (OvertakeFans, RacingLap, FreeF1, F1 Live and NontonGP appear in both Live Sports and Replays; only their event side was evaluated, above.)

## Integration notes

- Bootstrap stays intentionally light (`iptv-org-us`, `iptv-org-ca`, `pluto-us`); every new provider is merged on the **supplemental** and **full** paths only, with independent `.catch(() => null)` guards so one dead upstream cannot block the guide.
- Non-US/CA content (SHOWROOM = JP, Koryo = KP) is stored with `country` values allowed by `LiveChannel.country: string`; the `OpenPlaylistSource.country` type remains `"US" | "CA"` for M3U sources.
- With 2,000+ channels the guide UI was reworked: two browse modes (Guide / Channels), provider + country + EPG + favorites + recents filters, active-filter chips, debounced search with result counts, page-size selection and incremental "Load more", sorting, and richer channel rows.
