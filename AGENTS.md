# Agent notes

- Primary live Obsidian driving/verification: Obsidian CLI (`bun run test:e2e`), headless and isolated.
- Never touch the user's running Obsidian or `~/o/sisi2`; E2E uses a temporary vault/profile/runtime dir and cleans up.
- Use the mock harness (`bun test`) for fast non-UI checks; Obsidian CLI `dev:cdp` is for keyboard events in E2E.
- Network/CDP flags are not needed to launch the app (`--ozone-platform=headless --disable-gpu`), and Electron env must include `ELECTRON_IS_DEV=0` and `ELECTRON_FORCE_IS_PACKAGED=true` so the Obsidian CLI wrapper shares the single-instance lock.
- Fast checks before E2E: `bun run verify:fast`.
