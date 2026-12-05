# Bunny CDN — tvtvme.com HTML zone

Two pull zones:

| Zone | Id | Hostnames | Origin | Purpose |
|---|---|---|---|---|
| `seetheend` | 6140458 | `cdn.tvtvme.com`, `seetheend.b-cdn.net` | `https://tvtvme.com` | `/_next/static` assets (`NEXT_PUBLIC_CDN_ORIGIN`) |
| `tvtvme-html` | 7060860 | `tvtvme-html.b-cdn.net` (+ `tvtvme.com`, `www.tvtvme.com` after the flip) | `https://origin.tvtvme.com`, Host header `tvtvme.com` | full-site HTML cache |

## tvtvme-html settings

- Origin `https://origin.tvtvme.com` (A record → leetbot), **Origin Host Header `tvtvme.com`**
  (also the TLS SNI), Forward Host Header **off** (so the `b-cdn.net` test hostname still
  reaches the `tvtvme.com` nginx block), Verify origin SSL on.
- Query strings are part of the cache key (Ignore Query Strings off). Cookies are **not**
  stripped (Disable Cookies off) — NextAuth/Cap cookies must pass.
- Origin response timeout 60s, stale-while-offline on, error responses not cached.

## Edge rules (managed by `~/Downloads/eggbot/tvtvme/bunny/edge-rules.py`)

1. **origin lock header** — Set Request Header `X-TVTVME-Edge-Auth: $TVTVME_ORIGIN_LOCK_SECRET` on every request.
2. **bypass cache** (override cache time 0) when any of: URL `*/api/*`, `*/login*`, `*/watchlist*`,
   `*/settings*`, `*/history*`, `*/ffs*`, `*/.well-known/acme-challenge/*`, `*_rsc=*`;
   `Cookie` contains `authjs.session-token` / `next-auth.session-token` (covers `__Secure-`);
   request has `RSC`, `Next-Router-State-Tree`, `Next-Router-Prefetch`,
   `Next-Router-Segment-Prefetch` or `Next-Action`.
3. **browser Cache-Control** — Bunny rewrites `Cache-Control` to `public, max-age=<ttl>` when a
   cache-time rule matches; this restores `private, no-cache, no-store, max-age=0, must-revalidate`
   for `text/html`, `text/x-component`, `application/json`, `text/event-stream` responses.
4. **cache public pages 300s** when none of the bypass conditions match (also excludes
   `/_next/static/*` and `/img/*`, which keep their own year-long headers).

Limits: max 5 conditions per rule, 5 patterns per condition. A response-header-triggered
"never cache Set-Cookie" rule was tested and does **not** stop caching, so public GET pages
must never emit `Set-Cookie` (they don't today: only `/api/*` routes set cookies).

## Origin (leetbot nginx)

- `/etc/nginx/sites-available/tvtvme` (`scripts/nginx-tvtvme.conf.staged`): apex block includes
  `snippets/bunny-realip.conf` (visitor IP from `X-Real-IP`, only for Bunny edge peers) and an
  ACME location on 443; origin lock include is present but commented out.
- `/etc/nginx/sites-available/tvtvme-edge` (`scripts/nginx-tvtvme-edge.conf.staged`):
  `origin.tvtvme.com` (same proxy config, app sees Host `tvtvme.com`) and `stream.tvtvme.com`
  (only `/api/scrape/play/`, `/api/live/play/`, `/api/direct/`; CORS for tvtvme.com; never behind the CDN).
  Cert `/etc/letsencrypt/live/tvtvme-edge`.
- `conf.d/tvtvme-edge-maps.conf` (CORS map), `conf.d/tvtvme-origin-lock.conf` (rendered from
  `scripts/nginx-tvtvme-origin-lock.conf.template`, mode 0640), `snippets/tvtvme-origin-lock-enforce.conf`.
- Regenerate the Bunny edge IP list: `scripts/gen-nginx-bunny-realip.sh`.

## Stream split

`NEXT_PUBLIC_STREAM_ORIGIN=https://stream.tvtvme.com` (build time) makes the browser call
`/api/scrape/play/*`, `/api/live/play/*` and `/api/direct/*` (except the Cap-protected
`/api/direct/session`) on the stream host — see `apps/web/lib/stream-origin.ts`. Unset = same-origin.

## Purge

`scripts/deploy.sh` runs `scripts/bunny-purge-catalog.sh` after the swap with
`BUNNY_PULL_ZONE_ID` (now 7060860) and `BUNNY_PURGE_MODE` (default `full`).
`BUNNY_PURGE_SITE_ORIGIN` (default `https://tvtvme.com`) is used for per-URL purges.

## Verify

```bash
curl -sI https://tvtvme-html.b-cdn.net/ | grep -iE '^cdn-cache|^cache-control'   # MISS, then HIT
curl -sI -H 'Cookie: authjs.session-token=x' https://tvtvme-html.b-cdn.net/ | grep -i cdn-cache  # BYPASS
```
