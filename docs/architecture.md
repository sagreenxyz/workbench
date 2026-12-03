# Architecture

## Layout

```
┌──┬────────────┬──────────────────────────────────────┐
│A │ Sidebar    │ Tab strip                            │
│c │ (active    ├──────────────────────────────────────┤
│t │  app's     │ Editor area (tab bodies)             │
│i │  view)     │                                      │
│v │            ├──────────────────────────────────────┤
│i │            │ Panel (Output)                       │
│t │            │                                      │
│y │            │                                      │
├──┴────────────┴──────────────────────────────────────┤
│ Status bar                                           │
└──────────────────────────────────────────────────────┘
```

- **Activity bar**: one icon per sub-app, plus Welcome and Command Palette at the bottom. Clicking the active app's icon toggles the sidebar.
- **Sidebar**: each app gets one persistent sidebar view, and only the active app's view is shown.
- **Editor area**: one shared tab strip. Tabs from different apps can sit side by side.
- **Panel**: an Output log that every app can write to.
- **Layout buttons**: at the right of the tab strip, toggles for the sidebar, the Output panel and, when the active tab has one, its side panel (`TabLifecycle.sidePanel`).
- **Status bar**: items belong to an app and show only while that app's tab is active, unless an item is marked `global`.
- **Overlays**: the command palette and quick pick, dialogs, prompts and toasts. These are owned by the shell and offered to apps through the API.

## Code layout

```
src/
  main.ts                 app registry: the only place apps are listed
  shell/
    types.ts              THE PLUGIN CONTRACT (SubApp, AppContext, ShellAPI…)
    shell.ts              layout, tabs, commands, status bar, panel, theme
    overlays.ts           quick pick, dialog, prompt, toasts
    keys.ts               keybinding parsing and formatting
    storage.ts            namespaced localStorage with in-memory fallback
    icons.ts              shared SVG icon set
    shell.css             layout and theme variables
  apps/
    text-editor/
      index.ts            SubApp definition and app logic
      fs.ts               in-browser virtual file system
      explorer.ts         file tree UI
      editor.ts           CodeMirror 6 setup
      text-editor.css
    knowledge-space/
      index.ts            SubApp: sidebar list of spaces, commands, import/export
      model.ts            KST model: prerequisites, states, fringes, learning paths, layout
      store.ts            persistence of all spaces
      designer.ts         one open space: toolbar, modes, canvas, inspector, explore mode, undo
      measure.ts          label measuring and wrapping; box sizes for the canvas and auto layout
      canvas.ts           SVG map (pan, zoom, drag, connect); also used read-only in slides
      presenter.ts        Present mode (the designer's full-screen slide preview), read aloud and auto-play
      narration.ts        text to speech (Web Speech API): speakable text, chunking, Narrator
      ai-export.ts        AI packages (outline + JSON) and the bundled prompts from docs/
      dsm.ts              dependency structure matrix: sequence metrics, optimizer, section matrix, sessions
      matrix-view.ts      Matrix (DSM) mode rendering
      glossary.ts         glossary matching, usage, suggestions, bulk-add parsing, AI prompt
      glossary-view.ts    Glossary mode table editor
      challenges.ts       challenges: parsing, checks, the interactive card, AI prompt and merge
      practice.ts         Practice mode: fringe-based practice and the placement check
      presentation.ts     presentations: scenes, script beats and cues from content; generate, regenerate, status, split/merge, scene state at a beat, parse (no DOM)
      storyboard.ts       Storyboard mode: scene list, stage preview, script and cue editor, scene side panel
      timeline.ts         presentation timeline: scene, beat and cue times (estimated or measured), state at time t (no DOM)
      stage.ts            draws one scene at a state on a 1600×900 stage; shared by Storyboard and the player
      player.ts           the scene player: full-screen playback on the timeline, transitions, read aloud, captions
      narration-ai.ts     narration AI round trip: scope, prompt, checked merge of the reply (no DOM)
      script-export.ts    exports: script markdown, voiceover script JSON, WebVTT captions (no DOM)
      video.ts            video export: snapshots the stage per scene state, composites frames, mixes the voiceover, encodes MP4 (WebCodecs via Mediabunny)
      voiceover.ts        voiceover manifest, what the map file keeps (lengths, word timings, fingerprints), status (no DOM)
      audio-store.ts      voiceover audio in IndexedDB; RecordedVoice plays it for the player and Storyboard
      sample.ts           sample domain shown on first run
      library.ts          Library (downloads files on demand) and local folders
      library-index.ts    index entry for a map file (no browser APIs; also used by vite.config.ts)
      fingerprint.ts      contentKey: a short hash of a space's content, ignoring layout
      knowledge-space.css
```

Outside `src/`, `library/knowledge-spaces/` holds the Knowledge Spaces Library maps. It mirrors the `knowledge-spaces/` folder of the claude.ai Project; add or update maps in both. The build copies these files to `dist/library/knowledge-spaces/` and gives the app only an index (`virtual:ks-library`, declared in `src/virtual-modules.d.ts`); the app downloads a map when it's opened. `tools/d446/` holds the source and converter for the D446 course maps under `library/knowledge-spaces/courses/`. `tools/voiceover/voiceover.py` makes a presentation's voiceover (also bundled into the app for download).

**Rule:** files in `src/apps/<app>/` may import types from `src/shell/types.ts` and helpers from `src/shell/icons.ts`, and nothing else from the shell. Apps never import from each other.

## The plugin contract (summary)

A sub-app is an object:

```ts
export const myApp: SubApp = {
  id: "my-app",
  title: "My App",
  description: "One line for the Welcome tab.",
  icon: icons.presentation,
  activate(ctx) {
    ctx.shell.setSidebarView({ title: "…", render: (el) => { … } });
    ctx.shell.registerCommand({ id: "my-app.new", title: "New…", keybinding: "Alt+N", run: … });
    ctx.shell.openTab({ id: "my-app:thing", title: "Thing", render: (el, tab) => ({ onShow, onHide, canClose, dispose }) });
  },
};
```

`ctx.shell` provides:
- Sidebar: `setSidebarView`, `revealApp`
- Tabs: `openTab`, `getTab`, `listTabs` (a tab's lifecycle can expose a right-hand `sidePanel` for the shell's toggle button)
- Commands: `registerCommand`, `executeCommand`
- Status bar: `createStatusItem`
- Output and toasts: `log`, `notify`
- Modals: `dialog`, `prompt`, `quickPick`
- Sharing: `shareText` (copy or download), `registerAIExport` (contribute to the workspace AI export)
- Theme: `theme`, `onThemeChange`

`ctx.storage` is key/value storage namespaced to the app (`workbench:<app-id>:<key>`).

See `src/shell/types.ts` for the full, commented contract.

### Conventions

- Command ids are `<app-id>.<verb>`, and tab ids are `<app-id>:<something>`.
- Keybindings use `Mod` for Ctrl/Cmd. Avoid combos the browser reserves (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+Tab). Use `whenAppActive` or `when` to scope keys like `Delete` and `F2`.
- Style with the shell's CSS variables (`--bg`, `--fg`, `--accent`, `--border`, `--success`, `--warning`, `--danger`…) so light and dark themes work automatically. Prefix CSS classes with a short app prefix (`te-` for the text editor, `ks-` for knowledge spaces).
- Tabs with unsaved state set `tab.dirty = true` and implement `canClose` to ask before closing.

## Adding a sub-app

1. Create `src/apps/<id>/index.ts` that exports a `SubApp`.
2. Add it to the `apps` array in `src/main.ts`.
3. Record any contract changes in `docs/decisions.md`.

## Build and deploy

- `npm run dev` runs a local dev server. `npm run build` typechecks and builds into `dist/`.
- Runtime dependencies: CodeMirror 6 (text editor) and Mediabunny (MP4 muxing for the video export), both bundled.
- The build is a self-contained `dist/index.html` (`vite-plugin-singlefile`, `base: "./"`) plus the Library's map files under `dist/library/`, which the app downloads on demand.
- `.github/workflows/deploy.yml` builds and deploys to GitHub Pages on every push to `main`.
