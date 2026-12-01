# Workbench

A VS Code–style shell for the browser that hosts small sub-applications. The first is a **Text Editor**, and a **Presentation** app is next.

**Live:** https://sagreenxyz.github.io/workbench/

## Develop

```bash
npm install
npm run dev      # local dev server
npm run build    # typecheck + build to dist/index.html
```

Pushing to `main` deploys to GitHub Pages automatically.

## Docs

- [Vision](docs/vision.md): what this is and isn't
- [Architecture](docs/architecture.md): layout, code structure and the plugin contract
- [Decision log](docs/decisions.md): why things are the way they are
- [Roadmap](docs/roadmap.md)

## Keyboard

| Action | Keys |
|---|---|
| All commands | Ctrl+Shift+P or F1 |
| Go to file | Ctrl+P |
| New file / folder | Alt+N / Alt+Shift+N |
| Save / Save all | Ctrl+S / Ctrl+Alt+S |
| Close tab | Alt+W |
| Toggle sidebar / panel | Ctrl+B / Ctrl+J |
| Rename / delete (in explorer) | F2 / Delete |
| Word wrap | Alt+Z |

On a Mac, use Cmd in place of Ctrl.
