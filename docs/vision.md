# Vision

**Workbench** is a browser-based shell, modeled on VS Code's layout, that hosts small sub-applications. The shell provides the frame, and each app provides the content.

## What it is

- One web app, hosted on GitHub Pages, with no server and no accounts.
- A consistent frame: activity bar, sidebar, tabbed editor area, output panel, status bar and command palette.
- A home for several sub-apps that feel like one product: the same keyboard habits, the same theme and the same way of working.

## What it isn't (for now)

- Not a cloud product. Data lives in the browser (localStorage) on one device.
- Not a third-party extension platform. Every sub-app lives in this repo and is written by us.
- Not a replacement for VS Code. It borrows the layout, not the feature list.

## Sub-apps

| App | Status | Purpose |
|---|---|---|
| Text Editor | v0.1 shipped | Notes, Markdown and code files in tabs, with an explorer |
| Knowledge Spaces | v0.1 shipped | Design instruction with knowledge space theory: map concepts and prerequisites, explore knowledge states, and preview the learning sequence as slides (Present mode is a development preview, not the finished presentation) |
| Present | Planned | The production presentation tool: delivers a finished presentation built from a knowledge space |
| Compile | Planned | Builds a stand-alone presentation from a knowledge space and exports it as a web page or other formats |

## Principles

1. **The contract comes first.** Sub-apps talk to the shell only through `src/shell/types.ts`. If an app needs something new, the contract grows deliberately.
2. **Feels like one product.** Apps use the shell's theme variables, commands, dialogs and status bar instead of inventing their own.
3. **Keyboard-first, mouse-friendly.** Every action is a command in the palette, and common ones have shortcuts.
4. **Never lose work.** Unsaved edits survive a page reload.
5. **Small and dependency-light.** Pull in a library only when it does something hard, like code editing.
