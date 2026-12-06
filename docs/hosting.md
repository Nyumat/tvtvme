# tvtvme setup and hosting reference

Local setup is in [development](./development.md). Commands assume the repository root unless stated otherwise. The VPS walkthrough uses your own domain, credentials, registry, and managed PostgreSQL database. It was checked against the source, and has not been run on a new server.

[Infrastructure](#infrastructure) · [Deploy your fork](#deploy-your-fork) · [Maintained workflow](#maintained-deployment-workflow) · [Development and FAQ](#development-and-faq)

## Infrastructure

| Service | Role | Local address / production access |
| --- | --- | --- |
| Next.js | App and API | `:3000` in dev; container `:8080` in production |
| PostgreSQL | Accounts, verification tokens, watchlists, settings | Your database connection; keep it private |
| Cap + Valkey | Human verification and challenge storage | Cap at `127.0.0.1:3030`, exposed through HTTPS |
| FlareSolverr | Browser-assisted provider resolution | Local `:8191`; Docker-network-only on a server |
| Gluetun | VPN proxy and control API | Local `:8888` / `:8000`; Docker-network-only on a server |
| Flipt | Provider switches, ordering, and site policy | Local `127.0.0.1:8090`; private on a server |
| imgproxy | Image resizing/format conversion | `127.0.0.1:9081`, served through `/img` if enabled |
| Nginx | TLS, proxying, and optional caching | Public `:80` / `:443` |

### Local playback stack

The existing bootstrap assumes Surfshark/WireGuard, a Docker network named `betterome`, and an SSH alias named `leetbot` for optional production sync. It also uses macOS-specific `sed` syntax. Use it on a configured macOS workstation; use the production Compose path for Linux servers.

For an independent local setup, populate `.env.vpn` with **your own** credentials before bootstrapping:

```dotenv
VPN_SERVICE_PROVIDER=surfshark
VPN_TYPE=wireguard
WIREGUARD_PRIVATE_KEY=your-wireguard-private-key
WIREGUARD_ADDRESSES=your-provider-assigned-address
SCRAPE_VPN_ROTATE_COUNTRIES=Germany,Netherlands
```

Ensure the root `.env` exists because the local Compose wrapper loads it alongside `.env.local`. Set `FLIPT_API_TOKEN` and `CAP_ADMIN_KEY` in `.env.local` to separately generated secrets; the combined Compose file requires them even when starting a subset of services.

```bash
# Repository root, macOS workstation. Inspect ports first.
lsof -nP -iTCP -sTCP:LISTEN

touch .env
chmod 600 .env.vpn .env.local .env

# Point SSH_HOST at your own configured host, never the maintainer's.
SSH_HOST=your-vps ./scripts/bootstrap-scrape-vpn.sh ensure-local
bun run dev

# Inspect or stop local services.
bun run stack:status
./scripts/local-compose.sh stop gluetun flaresolverr flipt
```

`ensure-local` writes `scripts/gluetun/.env` from `.env.vpn`, configures proxy URLs, and starts services.

Turborepo task outputs can be shared through a self-hosted remote cache on the VPS (SSH tunnel from your workstation). See [turbo-remote-cache.md](./turbo-remote-cache.md). It may attempt an SSH sync when configuration is incomplete; if your host is unreachable it uses local values. `dev:stack` and `dev:sync` explicitly sync from a VPS, so they are not needed for a fresh independent fork.

Flipt falls back to code defaults when unavailable; live changes need the service. The flag catalog is in `apps/web/lib/flags/flag-catalog.ts`.

### Optional integrations

See [.env.example](../.env.example) for the full variable reference.

| Integration | Configuration |
| --- | --- |
| Anime ID mapping | `ID_MOE_API_KEY` |
| AnimeOnsen provider | `ANIMEONSEN_CLIENT_ID`, `ANIMEONSEN_CLIENT_SECRET` |
| Direct / Call Us Pirates | `CALLUSPIRATES_API_URL`, `CALLUSPIRATES_INTERNAL_SECRET`; browser-facing `CALLUSPIRATES_PUBLIC_URL` if different |
| Direct on a fork | Add your hostname to `CALLUSPIRATES_DIRECT_ALLOWED_HOSTS`; arrange API access and browser CORS separately |
| CDN and images | Your CDN origin, imgproxy routing, and optional Bunny storage credentials |

The Direct API is an external dependency, not a backend shipped by this repository. A fresh fork does not automatically receive access.

## Deploy your fork

The following is a **single-server Docker + Nginx deployment** for an independent fork on Hetzner or another VPS. It uses a managed PostgreSQL database to keep provisioning simple. The supplied blue-green workflow is documented separately below. These instructions are based on the checked-in source; they are not an automated server installer.

### 1. Provision the server and domain

Use an **x86-64 Ubuntu server** with Docker Engine + Compose, Git, Node.js 24, Bun 1.3.5, Nginx, Python 3, OpenSSL, and Certbot's Nginx plugin. The repository's production build scripts target `linux/amd64`.

Build on your workstation if the VPS is small. The maintained app container allows roughly 4.2 GB of memory; leave additional room for Cap, FlareSolverr, Flipt, and especially simultaneous blue-green containers. No particular server size has been benchmarked here.

Point `watch.example.com` and `cap.example.com` to the VPS. In your [Hetzner Cloud firewall](https://docs.hetzner.com/cloud/firewalls/getting-started/creating-a-firewall/), allow SSH from your administration IP and HTTP/HTTPS publicly. Internal service ports stay private. Docker-published ports can bypass UFW, so use loopback bindings and the cloud firewall; see [Docker's firewall documentation](https://docs.docker.com/engine/network/packet-filtering-firewalls/).

Follow the official [Docker Ubuntu installation](https://docs.docker.com/engine/install/ubuntu/) and [Certbot instructions](https://certbot.eff.org/instructions). The commands below assume those tools are installed and your user can run Docker and sudo.

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/YOUR-USERNAME/tvtvme.git tvtvme
cd ~/apps/tvtvme
bun install --frozen-lockfile
cp .env.example .env.prod
chmod 600 .env.prod
```

Use your fork URL. Replace every `example.com`, placeholder credential, and image tag in this guide.

### 2. Make the fork independent

Do this **before building**:

- Change `SITE_URL`, `SITE_NAME`, metadata, and email copy in `apps/web/lib/constants.ts`, `apps/web/app`, and `apps/web/emails`.
- In `apps/web/next.config.mjs`, change the production CDN fallback from `https://cdn.tvtvme.com` to an empty string. Also clear `NEXT_PUBLIC_CDN_ORIGIN` in `.env.prod`. Otherwise a fresh Docker build can request the original site's JavaScript chunks.
- Leave `NEXT_PUBLIC_IMAGE_PROXY_ENABLED` empty until you configure `/img`. With no CDN and no explicit image-proxy enablement, images use their upstream URLs.
- Replace the Umami settings in `constants.ts` and the production analytics scripts in `app/layout.tsx`, or remove those scripts. Review the Umami rewrites in `next.config.mjs` too.
- Update logos, social images, links, and any provider hostname restrictions you intend to use. Credit is appreciated if you keep the original branding.

Public Next.js configuration is baked into the build. Changing container environment alone does not update previously built browser code.

Fill `.env.prod` with your production database, TMDB, Resend, auth, and domain values from the authentication section. Include:

```dotenv
FLARESOLVERR_URL=http://flaresolverr:8191/v1
SCRAPE_PROXY_URL=
FLIPT_URL=http://flipt:8080
FLIPT_ENVIRONMENT=default
FLIPT_NAMESPACE=default
FLIPT_API_TOKEN=your-generated-flipt-token
NEXT_PUBLIC_CDN_ORIGIN=
NEXT_PUBLIC_IMAGE_PROXY_ENABLED=
```

`localhost` inside the app container means that container, not the VPS. Use service names for container-to-container traffic and the public HTTPS URL for Cap.

### 3. Configure Nginx and HTTPS

Inspect ports before starting services:

```bash
sudo ss -ltnp
```

Create `/etc/nginx/sites-available/tvtvme` with these initial HTTP virtual hosts:

```nginx
server {
    listen 80;
    server_name watch.example.com;

    # Keep FFS administration unavailable on the public app hostname.
    location = /ffs { return 404; }
    location ^~ /ffs/ { return 404; }
    location = /api/ffs { return 404; }
    location ^~ /api/ffs/ { return 404; }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}

server {
    listen 80;
    server_name cap.example.com;
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:3030;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
    }
}
```

Enable the site, verify configuration, and obtain certificates after DNS resolves:

```bash
sudo ln -s /etc/nginx/sites-available/tvtvme /etc/nginx/sites-enabled/tvtvme
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d watch.example.com -d cap.example.com --redirect
sudo certbot renew --dry-run
```

The upstreams may return 502 until their containers start; certificate validation must still reach Nginx on port 80. This example does not configure HTML/API caching, so sign-in and personalized responses stay uncached.

### 4. Provision Cap

From `~/apps/tvtvme`:

```bash
./scripts/bootstrap-cap-instance.sh \
  "$PWD/.env.prod" \
  http://127.0.0.1:3030 \
  https://cap.example.com \
  https://watch.example.com
```

The script starts Cap + Valkey, generates admin/session secrets, creates a site key, and writes `CAP_API_ENDPOINT` and `CAP_SECRET_KEY` to `.env.prod`. It does not print the generated credentials. The last argument is the allowed **app origin**, not the Cap origin. If you change allowed origins later, update the Cap site key's CORS policy too; an instance-level setting alone is not enough.

### 5. Build the app and prepare the database

A fresh `docker build` needs the player's WASM artifacts prepared first. Run these commands on the x86-64 build machine with your fork and production configuration:

```bash
bunx turbo build --filter=@tvtvme/player

# The build generates catalog snapshots using your TMDB key.
# Use the real Cap HTTPS endpoint generated in the previous step.
docker build --platform linux/amd64 \
  --build-arg TMDB_API_KEY=your-tmdb-api-key \
  --build-arg CAP_API_ENDPOINT=https://cap.example.com/your-site-key/ \
  -t tvtvme:initial .

cd apps/web
bunx dotenv -o -e ../../.env.prod -- bun run db:migrate
cd ../..
```

The `-o` flag makes the selected production environment override any development values already loaded by Bun. Confirm the database host before migrating. Use an immutable release tag, such as a commit SHA, for future releases. The current Dockerfile accepts TMDB and Cap build arguments; do not pass database, auth, email, or VPN secrets as build arguments. Environment files are excluded by `.dockerignore`, and runtime credentials go into the container separately.

If building elsewhere, push the image to **your own registry**, authenticate on the VPS, pull it there, and use that image name in the next step. Transfer only the server's required configuration securely; do not commit `.env.prod`.

### 6. Start the app and dependencies

Create `compose.selfhost.yml` at the repository root:

```yaml
services:
  app:
    image: tvtvme:initial
    restart: unless-stopped
    init: true
    env_file: .env.prod
    environment:
      NODE_ENV: production
      HOSTNAME: 0.0.0.0
      PORT: 8080
    ports:
      - "127.0.0.1:8080:8080"
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:8080/api/healthz"]
      interval: 30s
      timeout: 5s
      retries: 5
      start_period: 45s
    logging:
      driver: json-file
      options:
        max-size: "20m"
        max-file: "3"

  flaresolverr:
    image: flaresolverr/flaresolverr:latest
    restart: unless-stopped
    environment:
      LOG_LEVEL: info
    # No public port; the app reaches flaresolverr:8191.

  flipt:
    image: docker.flipt.io/flipt/flipt:v2
    restart: unless-stopped
    environment:
      FLIPT_API_TOKEN: ${FLIPT_API_TOKEN:?Set FLIPT_API_TOKEN}
    volumes:
      - flipt-data:/var/opt/flipt
      - ./flipt/config.yaml:/etc/flipt/config/default.yml:ro
    # No public port; the app reaches flipt:8080.

volumes:
  flipt-data:
```

```bash
docker compose --env-file .env.prod -f compose.selfhost.yml config --quiet
docker compose --env-file .env.prod -f compose.selfhost.yml up -d
docker compose --env-file .env.prod -f compose.selfhost.yml ps
curl -fsS http://127.0.0.1:8080/api/healthz
curl -fsS https://watch.example.com/api/healthz
```

The health endpoint returns `{"ok":true}` and checks app responsiveness. It does **not** verify the database, email, or provider playback. Test `/login`, an emailed callback, saving a watchlist item, and actual movie/TV/anime playback in a browser before sharing the site.

### 7. Add VPN playback and image optimization when needed

The single-server example above runs without a VPN. Some providers reject datacenter IPs; those may require Gluetun.

The maintained server stack is defined in `infra/docker-compose.scrape.yml`, `docker-compose.ffs.yml`, and `docker-compose.imgproxy.yml`. To adopt it:

1. Create the external network `betterome` (the existing name) and attach the app to it, or consistently rename the network in your fork's Compose definitions and scripts.
2. Put your WireGuard configuration in a private file. `scripts/reconcile-prod-infra.sh` defaults to `~/apps/gluetun/.env` and the app environment at `~/apps/tvtvme/.env`; override paths when using `.env.prod`.
3. Run the reconciler, which preserves or generates control secrets and writes the Docker-network proxy addresses into the app environment. It also starts Flipt and imgproxy. Before switching, stop and remove the simple stack's Flipt and FlareSolverr services, remove those two service definitions from `compose.selfhost.yml`, and retain the app service. This avoids duplicate services and conflicting Docker DNS names.

Create `~/apps/gluetun/.env` using the WireGuard values shown above (use `SERVER_COUNTRIES=Germany,Netherlands` for this runtime file). Then:

```bash
# On the server, before removing the two old service definitions.
docker compose --env-file .env.prod -f compose.selfhost.yml stop flipt flaresolverr
docker compose --env-file .env.prod -f compose.selfhost.yml rm -f flipt flaresolverr
chmod 600 ~/apps/gluetun/.env

docker network inspect betterome >/dev/null 2>&1 || docker network create betterome
APP_ENV_FILE="$PWD/.env.prod" \
  GLUETUN_ENV_FILE="$HOME/apps/gluetun/.env" \
  ./scripts/reconcile-prod-infra.sh ensure
```

Before running this, the app Compose service must join the external network:

```yaml
# Add to the app service:
# networks: [default, betterome]

# Add to the top-level networks section:
networks:
  default:
  betterome:
    external: true
```

Remove the old Flipt/FlareSolverr service definitions, add the external network shown above, then recreate the app with `docker compose --env-file .env.prod -f compose.selfhost.yml up -d --no-deps app`. The reconciler handles Flipt, FlareSolverr, Gluetun, and imgproxy from this point onward. Confirm `FLARESOLVERR_URL=http://flaresolverr:8191/v1`, `SCRAPE_PROXY_URL=http://gluetun:8888`, and `FLIPT_URL=http://flipt:8080`. Avoid leaving two Flipt services with the same DNS alias on networks the app joins.

For imgproxy, add your domain to its allowed source list and add this location to the app's HTTPS Nginx server block:

```nginx
location /img/ {
    proxy_pass http://127.0.0.1:9081/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

The trailing slash on `proxy_pass` strips `/img/` before forwarding. Set `NEXT_PUBLIC_IMAGE_PROXY_ENABLED=1` at build time; the current Dockerfile needs an explicit build-stage setting/argument for this additional public variable. Rebuild before enabling it in the app. A CDN is optional; if you add one, serve this deployment's own static assets and preserve the API/auth cache exclusions. See [Bunny setup notes](../scripts/bunny-html-zone.md).

### 8. Updates, backups, and rollback

Keep the previous image tag and back up PostgreSQL before applying migrations. For a managed database, enable its backup/restore facility. For a manual export, install a PostgreSQL client compatible with your server version, then run from the repository root:

```bash
umask 077
cd apps/web
bunx dotenv -o -e ../../.env.prod -- bash -c \
  'pg_dump --dbname="$DATABASE_URL" --format=custom' \
  > ../../tvtvme-before-update.dump
cd ../..
```

Store this file outside the checkout and off the VPS; it contains private account data. Test restoration into a separate empty database using `pg_restore --no-owner --no-acl --dbname=YOUR_RESTORE_DATABASE_URL tvtvme-before-update.dump`. Also back up `.env.prod`, the Cap Valkey volume, and Flipt data securely off the VPS. Restoring the app image does not undo a database migration.

For a release, pull your fork's changes, install locked dependencies, build/tag the new image using step 5, apply migrations, and change `app.image` in `compose.selfhost.yml`:

```bash
docker compose --env-file .env.prod -f compose.selfhost.yml up -d --no-deps app
docker compose --env-file .env.prod -f compose.selfhost.yml logs --tail=100 app
curl -fsS https://watch.example.com/api/healthz
```

This simple deployment briefly restarts the app. To roll back, restore the previous image tag and repeat the same command, after checking database compatibility. Avoid `down -v` unless you intend to delete persistent service data.

For an existing database created before migrations were tracked, review `db:ensure-baseline` before use. The production helper `scripts/db-migrate-if-needed.sh` also repairs legacy watchlist rows and stamps the migration baseline; it is not a substitute for a backup. The baseline helper requires database TLS, unlike a typical local non-TLS Postgres container.

## Maintained deployment workflow

The original site's workflow builds/pushes an image, migrates the production database, syncs selected environment keys and infrastructure, then switches Nginx between healthy app containers on ports **8081/8082**. The old container drains before removal. Preview uses **9080**.

```bash
# Workstation commands after configuring your own infrastructure.
bun run deploy:desk             # Dashboard at http://127.0.0.1:4545
bun run deploy                  # Interactive deployment
bun run deploy:plain            # Noninteractive backend
bun run deploy rollback         # Choose a previous release
./scripts/deploy.sh history
./scripts/deploy.sh current
```

**Adapt these scripts before using them for a fork.** Defaults include SSH host `leetbot`, registry `whotypes/tvtvme`, remote path `~/apps/tvtvme`, network `betterome`, and Nginx configs/certificate paths for tvtvme domains. `scripts/tvtvme.ts` hardcodes the registry; changing `DOCKER_REPO` alone does not retarget the interactive workflow. The deploy script copies its Nginx templates during rollout, so editing only the live server config will be overwritten.

The environment sync copies only keys listed in `scripts/prod-env-managed-keys.txt`; it does not provision a complete fresh app environment. Create the runtime `.env` with your database, auth, TMDB, and email credentials first. Review analytics, CDN, FFS, CrowdSec, sudo requirements, and watchdog paths before adopting the full workflow. Keep `RESEND_FROM_EMAIL`, WebAuthn settings, and additional fork-only integration keys synchronized explicitly if they are absent from the managed-key list.

For its production VPN bootstrap and operations:

```bash
SSH_HOST=your-vps ./scripts/setup-vpn.sh bootstrap  # Upload your .env.vpn seed
SSH_HOST=your-vps ./scripts/setup-vpn.sh ensure
SSH_HOST=your-vps ./scripts/setup-vpn.sh status
SSH_HOST=your-vps ./scripts/setup-vpn.sh test
SSH_HOST=your-vps ./scripts/setup-vpn.sh update
```

These commands assume the maintained directory layout. `update` pulls infrastructure images; `ensure` reconciles the current setup. Keep Deploy Desk on loopback and point its preview at a separate database/configuration if you want isolation from production.

### Feature administration

The FFS dashboard only accepts an `ffs.*` hostname. To use `ffs.example.com`, point DNS at your server and adapt `scripts/nginx-ffs-tvtvme.conf`, its certificate paths, and the app upstream. Keep Nginx Basic Auth enabled, create your own password file, and issue a certificate. With `htpasswd` installed (Ubuntu package `apache2-utils`):

```bash
sudo htpasswd -c /etc/nginx/.htpasswd-ffs admin
sudo chmod 640 /etc/nginx/.htpasswd-ffs
sudo chown root:www-data /etc/nginx/.htpasswd-ffs
```

Use `-c` only when creating a new file. Follow the earlier HTTP-first certificate procedure for `ffs.example.com`, then enable the adapted HTTPS FFS config and run `sudo nginx -t` before reloading. The hostname restriction is not an administrator login system; protect the host at the reverse proxy. The single-server example above leaves FFS unexposed.

Flipt seeds missing flags from the app's catalog. FFS controls auth/signup, passkeys, provider availability/order, and appearance. Flipt API credentials belong on the server; do not expose an unrestricted Flipt endpoint publicly.

## Development and FAQ

### Useful commands

Run these from `apps/web` unless noted:

```bash
bun run test                          # Vitest, one run
bun run test:watch                    # Watch tests
bun run lint                         # Biome checks
bun run check-format                 # Formatting checks
bunx tsc --project tsconfig.json --noEmit

bun run db:migrate                   # Apply committed migrations
bun run db:generate                  # Generate a migration after schema edits
bun run db:studio                    # Inspect the database
bun run collections:refresh         # Refresh the collection snapshot
```

Root `test`, `typecheck`, and `dev` use Turborepo and can build workspace dependencies. `db:push` is a schema-push tool for disposable development databases; do not use it as a production migration routine.

### How do I add a provider?

Start with `apps/web/lib/providers/registry.ts`. Embed URL builders live in `apps/web/lib/stores/video-servers.ts`; movie/TV scrape resolvers are in `apps/web/lib/scrape/providers`, and anime resolvers in `apps/web/lib/scrape/anime/providers`. Register the provider, wire its resolver and feature flag, and add focused tests. [SCRAPING.md](../SCRAPING.md) explains the general flow, but validate its older examples against current code.

### Why is the catalog working but playback failing?

TMDB/AniList metadata and video providers are separate. Check provider availability, FlareSolverr, VPN egress, browser codec support, and the selected source. A healthy app endpoint does not prove a source plays.

### Why are assets or images loading from the original site?

Check the production CDN fallback in `next.config.mjs`, your build-time public variables, and your own CDN content. Rebuild after changes. Enable image proxying only once `/img` reaches your imgproxy instance.

### Why does login fail in production?

Check the verified Resend sender, app/auth URLs, forwarded HTTPS headers, database migrations, Cap's HTTPS endpoint/site secret, and Cap site-key CORS origins. Local magic-link printing and Cap bypass do not apply to production Docker containers.

