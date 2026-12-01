import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { indexEntry } from "./src/apps/knowledge-space/library-index";

const LIBRARY_DIR = join(__dirname, "library", "knowledge-spaces");
const LIBRARY_URL = "library/knowledge-spaces/";
const VIRTUAL = "virtual:ks-library";

/** Every .json file under the library folder, as paths relative to it ("nursing/endocrine/thyroid.json"). */
function libraryFiles(dir = LIBRARY_DIR): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    if (name.startsWith(".")) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return libraryFiles(full);
    return name.toLowerCase().endsWith(".json") ? [relative(LIBRARY_DIR, full).split(sep).join("/")] : [];
  });
}

/**
 * The Knowledge Spaces Library. The app gets only a small index (titles and content
 * fingerprints, via `virtual:ks-library`); the map files themselves are copied next to
 * index.html and downloaded by the app when the user opens one.
 */
function knowledgeLibrary(): Plugin {
  return {
    name: "workbench-knowledge-library",
    resolveId: (id) => (id === VIRTUAL ? "\0" + VIRTUAL : null),
    load(id) {
      if (id !== "\0" + VIRTUAL) return null;
      this.addWatchFile(LIBRARY_DIR);
      const index = libraryFiles().flatMap((path) => {
        const full = join(LIBRARY_DIR, path);
        this.addWatchFile(full);
        const entry = indexEntry(path, readFileSync(full, "utf8"));
        if (!entry) this.warn(`library/knowledge-spaces/${path} isn't a valid knowledge space and was left out of the Library.`);
        return entry ? [entry] : [];
      });
      return `export default ${JSON.stringify(index)};`;
    },
    // Build: copy the files into dist/ so the deployed site serves them.
    generateBundle() {
      for (const path of libraryFiles()) {
        this.emitFile({ type: "asset", fileName: LIBRARY_URL + path, source: readFileSync(join(LIBRARY_DIR, path)) });
      }
    },
    // Dev server: serve the files from the repo folder.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0]);
        const i = url.indexOf("/" + LIBRARY_URL);
        if (i < 0) return next();
        const path = url.slice(i + 1 + LIBRARY_URL.length);
        if (!libraryFiles().includes(path)) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(readFileSync(join(LIBRARY_DIR, path)));
      });
    },
  };
}

// base: "./" keeps asset paths relative, so the build works at
// https://<user>.github.io/<repo>/ without knowing the repo name.
// The single-file plugin inlines the app into one index.html, which also makes the
// build easy to preview anywhere (the Library needs the site, since it downloads files).
export default defineConfig({
  base: "./",
  plugins: [knowledgeLibrary(), viteSingleFile()],
  build: { outDir: "dist", emptyOutDir: true },
});
