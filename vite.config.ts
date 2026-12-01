import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// base: "./" keeps asset paths relative, so the build works at
// https://<user>.github.io/<repo>/ without knowing the repo name.
// The single-file plugin inlines everything into one index.html,
// which also makes the build easy to preview anywhere.
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  build: { outDir: "dist", emptyOutDir: true },
});
