# Turborepo remote cache (SSH)

Self-hosted [ducktors/turborepo-remote-cache](https://github.com/ducktors/turborepo-remote-cache) on the production VPS. The API listens on **loopback only** (`127.0.0.1:2999`). Workstations and CI reach it through an SSH port forward.

## One-time setup

1. **Provision on the VPS** (from your Mac):

   ```bash
   bun run turbo:cache:ensure
   ```

   This rsyncs `infra/docker-compose.turbo-cache.yml`, creates `infra/turbo-cache.env` on the server if missing, and starts the container.

2. **Copy the token** printed on first boot (or read it on the VPS):

   ```bash
   ssh leetbot 'grep TURBO_REMOTE_CACHE_TOKEN ~/apps/tvtvme/infra/turbo-cache.env'
   ```

3. **Local `.env.local`** (repo root):

   ```dotenv
   TURBO_TEAM=tvtvme
   TURBO_API=http://127.0.0.1:2999
   TURBO_TOKEN=<same as TURBO_REMOTE_CACHE_TOKEN on the VPS>
   # optional — defaults to SSH_HOST / leetbot
   # TURBO_REMOTE_SSH_HOST=leetbot
   ```

4. **Production builds** (optional, for `deploy.sh` on the VPS): add the same three `TURBO_*` variables to `.env.prod` and include `TURBO_TOKEN` in `scripts/prod-env-managed-keys.txt` if you sync env to the server.

## Daily use

`bun run build`, `test`, and `typecheck` run through `./scripts/turbo-remote-cache.sh`, which:

- loads `TURBO_*` from `.env.local` / `.env.prod`
- opens an SSH tunnel when `TURBO_API` points at localhost and the port is closed
- runs `turbo` with remote cache read/write

Manual helpers:

```bash
bun run turbo:cache:tunnel   # SSH -L only
bun run turbo:cache:status   # remote container + /v8/artifacts/status
```

## CI

Set GitHub secret `TURBO_REMOTE_CACHE_TOKEN` to the same value as on the VPS. The workflow uses existing `DEPLOY_HOST`, `DEPLOY_USER`, and `DEPLOY_SSH_PRIVATE_KEY` to forward port `2999` before `turbo build`.

## Storage

Artifacts live in Docker volume `tvtvme-turbo-cache_turbo-remote-cache-data` on the VPS. Reconcile via `scripts/reconcile-prod-infra.sh ensure` (also run from `sync-prod-env.sh push`).
