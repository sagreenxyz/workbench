import "./shell/shell.css";
import { Shell } from "./shell/shell";
import { textEditorApp } from "./apps/text-editor";
import { knowledgeSpaceApp } from "./apps/knowledge-space";

/**
 * App registry. To add a sub-app:
 *   1. Create src/apps/<your-app>/index.ts exporting a SubApp (see src/shell/types.ts).
 *   2. Import it here and add it to this list.
 * Order here is the order of icons in the activity bar.
 */
const apps = [textEditorApp, knowledgeSpaceApp];

const shell = new Shell(document.getElementById("app")!);
for (const app of apps) shell.registerApp(app);
void shell.boot();
