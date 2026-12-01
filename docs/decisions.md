# Decision log

Newest first. Each entry records what we chose, the alternatives, and why.

## 2026-11-30 · Sub-apps are in-process modules, not iframes
**Chose:** each sub-app is a TypeScript module that renders into DOM elements the shell gives it.
**Alternatives:** iframes per app; module federation.
**Why:** every app is ours, so we don't need isolation. In-process apps share the theme, keyboard handling and dialogs with no messaging layer. The contract in `types.ts` only exposes DOM elements and callbacks, so a later move to iframes is still possible.

## 2026-11-30 · No UI framework in the shell
**Chose:** plain TypeScript and DOM for the shell.
**Alternatives:** React, Svelte, Vue.
**Why:** the shell is a small, stable frame. Staying framework-free means each sub-app can use whatever suits it, or nothing, without the shell forcing a choice.

## 2026-11-30 · CodeMirror 6 for text editing
**Chose:** CodeMirror 6.
**Alternatives:** Monaco (VS Code's editor); a plain `<textarea>`.
**Why:** it's modular and much smaller than Monaco, bundles into a single file cleanly and works well on mobile. A textarea lacks syntax highlighting, search and line numbers.

## 2026-11-30 · Storage is browser localStorage
**Chose:** each app gets namespaced key/value storage backed by localStorage, with an in-memory fallback.
**Alternatives:** IndexedDB; a backend; GitHub as storage.
**Why:** it's the simplest thing that works on GitHub Pages. The trade-offs are a limit of about 5 MB per site and data that stays on one browser. Revisit when the presentation app needs images, which will likely mean IndexedDB, or when sync becomes a goal.

## 2026-11-30 · Single-file build, deployed to GitHub Pages via Actions
**Chose:** Vite with `vite-plugin-singlefile` and `base: "./"`, deployed by a GitHub Actions workflow.
**Why:** relative paths work at `/<repo>/`, and a single-file build can be previewed anywhere.

## 2026-11-30 · Unsaved edits are kept as drafts
**Chose:** dirty editor contents are written to storage as drafts (debounced, and flushed when the page hides). Closing a dirty tab asks Save / Don't Save / Cancel.
**Why:** a browser tab can be closed or reloaded at any time. This mirrors VS Code's "hot exit".
