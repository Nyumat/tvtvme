# App defaults and temporary controls

App preferences are not saved to accounts, cookies, or browser storage. Historical
`userSettings` rows and old preference keys are ignored. The database table remains
in place to avoid coupling this change to a destructive migration.

Sources of truth:

- Site policy and experience defaults: `apps/web/lib/flags/site-flags.ts` and
  `apps/web/lib/flags/experience-defaults.ts`.
- Initial playback mode: `apps/web/lib/flags/effective-settings.ts`.
- Subtitle appearance defaults: `apps/web/lib/playback/subtitle-appearance.ts`.
- Current playback selections: in-memory stores and player instances. They reset
  on reload. Server/provider selection also resets when the playback context changes.

The Settings page contains profile, account, security, and account integrations.
Playback menus retain temporary engine, speed, quality, track, subtitle appearance,
and subtitle offset controls. Vidstack's built-in settings menu is replaced because
it restores font preferences from browser storage. Movi subtitle appearance is scoped
to its element rather than saved to browser storage.

`/api/user/settings` returns HTTP 410 for reads and writes, including requests from
older open clients. No preference hydration request is made by current clients.

Watch history, resume positions, watchlists, profile information, authentication,
passkeys, and account integrations retain their own storage and behavior.
