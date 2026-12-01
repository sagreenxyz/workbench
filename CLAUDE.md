# Workbench: notes for AI assistants

Read `docs/vision.md` and `docs/architecture.md` before making changes.

- The plugin contract is `src/shell/types.ts`. Sub-apps import only types from there and icons from `src/shell/icons.ts`. Apps never import each other or shell internals.
- If a change needs a new shell capability, add it to `types.ts` first, implement it in `shell.ts`, and add an entry to `docs/decisions.md`.
- New sub-apps go in `src/apps/<id>/` and are registered in `src/main.ts`.
- Style only with the shell's CSS variables, and prefix app CSS classes (`te-` for the text editor).
- Every user action should be a command (`<app-id>.<verb>`) so it appears in the palette.
- Keep `docs/roadmap.md` current when features ship.
- Run `npm run build` (it typechecks) before committing. Deploys happen on push to `main`.
