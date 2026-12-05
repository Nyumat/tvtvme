# tvtvme

[![tvtvme homepage featuring The Prestige](./preview.png)](https://tvtvme.com)

A movie, TV, and anime discovery and streaming app powered by TMDB and AniList.

[Visit tvtvme](https://tvtvme.com) · [Setup and hosting](./docs/hosting.md) · [Report an issue](https://github.com/Nyumat/tvtvme/issues)

## Features

- A rotating, full-screen hero with featured titles and quick playback controls.
- Movie, TV, and anime catalogs with search, filters, and curated collections.
- Watchlists, watch history, and playback progress across signed-in sessions.
- Multiple playback providers, subtitles, and player controls.

## Development

The app uses Next.js, React, TypeScript, Tailwind CSS, and shadcn/ui. PostgreSQL
and Drizzle handle account data; Vitest and Biome cover tests and code checks.
Bun manages the monorepo.

```bash
git clone git@github.com:Nyumat/tvtvme.git
cd tvtvme
bun install
cp .env.example .env.local
```

Configure your own `TMDB_API_KEY`, `DATABASE_URL`, `AUTH_SECRET`, and email
settings in `.env.local`. Keep credentials out of Git. See the
[setup and hosting guide](./docs/hosting.md) for the local services, VPN setup,
authentication, and deployment requirements.

Once configured, check that port 3000 is free, then start development:

```bash
bun run dev
```

The standard dev command bootstraps local services and prepares player assets;
a first run can build missing player assets. Open <http://localhost:3000>.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/web` | Next.js application, API routes, and tests |
| `packages/player` | Movi player |
| `packages/playback` | Shared playback logic |
| `scripts` | Development and deployment tooling |
| `infra` | Docker Compose and infrastructure configuration |

Run checks directly in the web workspace to avoid Turbo's dependency build tasks:

```bash
cd apps/web
bun run test
bun run type-check
bun run lint
```

## Contributing

Issues, bug reports, and pull requests are welcome. Include reproduction steps
and relevant test results. For setup and deployment details, use the
[hosting guide](./docs/hosting.md).

Metadata and artwork are provided by TMDB and AniList. This project is not
endorsed or certified by either service.
