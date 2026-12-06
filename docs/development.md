# Development

[tvtvme.com](https://tvtvme.com) · [Setup and hosting](./hosting.md) · [Issues](https://github.com/Nyumat/tvtvme/issues)

## Setup

```bash
git clone git@github.com:Nyumat/tvtvme.git
cd tvtvme
bun install
cp .env.example .env.local
```

Set `TMDB_API_KEY`, `DATABASE_URL`, `AUTH_SECRET`, and the email settings in `.env.local`. Leave that file out of Git. Local services, VPN, sign-in, and deploy steps are in the [hosting guide](./hosting.md).

Check that port 3000 is free, then:

```bash
bun run dev
```

`bun run dev` starts the local services and the player assets. The first run builds the player when those assets are missing. Open <http://localhost:3000>.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/web` | Next.js app, API routes, and tests |
| `packages/player` | Movi player |
| `packages/playback` | Shared playback logic |
| `scripts` | Dev and deploy scripts |
| `infra` | Docker Compose files |

Run checks inside the web app so Turbo does not build every package first:

```bash
cd apps/web
bun run test
bun run type-check
bun run lint
```

## Contributing

Open an issue or pull request with reproduction steps and the test output. See [CONTRIBUTING.md](../CONTRIBUTING.md). Deploy details are in the [hosting guide](./hosting.md).