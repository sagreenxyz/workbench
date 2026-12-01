import { basicSetup } from "codemirror";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import { markdown } from "@codemirror/lang-markdown";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import type { Theme } from "../../shell/types";

export interface Language {
  name: string;
  extension: () => Extension;
}

const plain: Language = { name: "Plain Text", extension: () => [] };

const byExtension: Record<string, Language> = {
  md: { name: "Markdown", extension: () => markdown() },
  markdown: { name: "Markdown", extension: () => markdown() },
  js: { name: "JavaScript", extension: () => javascript() },
  mjs: { name: "JavaScript", extension: () => javascript() },
  cjs: { name: "JavaScript", extension: () => javascript() },
  jsx: { name: "JavaScript JSX", extension: () => javascript({ jsx: true }) },
  ts: { name: "TypeScript", extension: () => javascript({ typescript: true }) },
  tsx: { name: "TypeScript JSX", extension: () => javascript({ typescript: true, jsx: true }) },
  html: { name: "HTML", extension: () => html() },
  htm: { name: "HTML", extension: () => html() },
  css: { name: "CSS", extension: () => css() },
  json: { name: "JSON", extension: () => json() },
};

export function languageFor(path: string): Language {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return plain;
  return byExtension[path.slice(dot + 1).toLowerCase()] ?? plain;
}

const baseTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "14px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.55" },
  ".cm-content": { paddingBottom: "40vh" },
  "&.cm-focused": { outline: "none" },
});

const lightTheme = EditorView.theme(
  {
    "&": { backgroundColor: "var(--bg)", color: "var(--fg-strong)" },
    ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--fg-faint)", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--fg-strong)" },
    ".cm-activeLine": { backgroundColor: "rgba(0,0,0,0.035)" },
  },
  { dark: false },
);

const darkOverrides = EditorView.theme(
  {
    "&": { backgroundColor: "var(--bg)" },
    ".cm-gutters": { backgroundColor: "var(--bg)", border: "none" },
  },
  { dark: true },
);

export const themeExtension = (theme: Theme): Extension =>
  theme === "dark" ? [oneDark, darkOverrides] : lightTheme;

export interface EditorHandles {
  view: EditorView;
  setTheme(theme: Theme): void;
  setWrap(wrap: boolean): void;
  setLanguage(path: string): Language;
}

export function createEditor(opts: {
  parent: HTMLElement;
  doc: string;
  path: string;
  theme: Theme;
  wrap: boolean;
  onChange(): void;
  onCursor(): void;
}): EditorHandles {
  const themeC = new Compartment();
  const wrapC = new Compartment();
  const langC = new Compartment();
  const view = new EditorView({
    parent: opts.parent,
    state: EditorState.create({
      doc: opts.doc,
      extensions: [
        basicSetup,
        baseTheme,
        themeC.of(themeExtension(opts.theme)),
        wrapC.of(opts.wrap ? EditorView.lineWrapping : []),
        langC.of(languageFor(opts.path).extension()),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) opts.onChange();
          if (u.docChanged || u.selectionSet) opts.onCursor();
        }),
      ],
    }),
  });
  return {
    view,
    setTheme: (t) => view.dispatch({ effects: themeC.reconfigure(themeExtension(t)) }),
    setWrap: (w) => view.dispatch({ effects: wrapC.reconfigure(w ? EditorView.lineWrapping : []) }),
    setLanguage: (path) => {
      const lang = languageFor(path);
      view.dispatch({ effects: langC.reconfigure(lang.extension()) });
      return lang;
    },
  };
}
