// Checklist step 20: the home screen with 200 drawings, on the in-memory fake storage, so no real
// repository is touched. Serve the repo root (python3 -m http.server 8137), open
// /tests/browser/budget.html in Chrome, scroll the whole grid, then read the page's memory in the
// browser's task manager (Shift+Esc). The JS heap shown on the page is a lower bound.
import { createFakeStorage } from "../fakes/fake-storage.js";
import { systemClock } from "../../src/ports/clock.js";
import { loadEditorLibraries, createEditor } from "../../src/adapters/editor.js";
import { createSyncEngine } from "../../src/app/sync-engine.js";
import { createWorkspace } from "../../src/app/workspace.js";
import { showSync, saveAndApplyTheme, currentTheme, showAccount, showLanguages } from "../../src/ui/shell.js";
import { showView } from "../../src/ui/screens.js";
import { createDialog } from "../../src/ui/dialog.js";
import { createHome } from "../../src/ui/home.js";
import { createHistory } from "../../src/ui/history.js";
import { createTrash } from "../../src/ui/trash.js";
import { setupDialogs } from "../../src/ui/dom.js";
import { translatePage, OWN_LANGUAGES } from "../../src/ui/i18n.js";

const DRAWINGS = 200;
const ELEMENTS_PER_DRAWING = 40;

// The real page's markup and styles, so the grid is laid out exactly as in the app (its script is not run).
async function loadAppMarkup() {
  const index = new URL("../../index.html", import.meta.url);
  const page = new DOMParser().parseFromString(await (await fetch(index)).text(), "text/html");
  for (const node of page.head.querySelectorAll("style, link[rel=stylesheet]")) document.head.append(node);
  for (const img of page.body.querySelectorAll("img[src]")) img.src = new URL(img.getAttribute("src"), index); // relative to index.html
  document.body.replaceWith(document.adoptNode(page.body));
  translatePage();
  setupDialogs();
  showLanguages(OWN_LANGUAGES);
}

// A drawing of boxes and labels, in the file format the editor reads (it fills in missing fields).
function generatedDrawing(n) {
  const elements = [];
  for (let i = 0; i < ELEMENTS_PER_DRAWING; i++) {
    const x = (i % 8) * 140;
    const y = Math.floor(i / 8) * 90;
    const common = { id: `d${n}e${i}`, x, y, version: 1, versionNonce: i, seed: n * 1000 + i, isDeleted: false };
    elements.push(i % 2
      ? { ...common, type: "text", text: `Idée ${n}.${i}`, fontSize: 20, fontFamily: 5, width: 100, height: 25 }
      : { ...common, type: "rectangle", width: 120, height: 70, strokeColor: "#1e1e1e", roundness: { type: 3 } });
  }
  return JSON.stringify({ type: "excalidraw", version: 2, source: "budget", elements, appState: {}, files: {} });
}

await loadAppMarkup();
const files = {};
for (let n = 1; n <= DRAWINGS; n++) files[`dossier ${n % 10}/dessin ${n}.excalidraw`] = generatedDrawing(n);
const { storage } = createFakeStorage(files);

const editor = createEditor({
  libraries: loadEditorLibraries(),
  container: document.getElementById("editor"),
  getTheme: currentTheme,
  onThemeChange: saveAndApplyTheme,
  onSceneChange: () => {},
});
const engine = createSyncEngine({ storage, clock: systemClock, editor, onStatus: showSync, onSaved: () => {}, onRetarget: () => {}, onError: console.error });
const workspace = createWorkspace({ storage, engine, editor });

saveAndApplyTheme(currentTheme());
const dialog = createDialog({ workspace, engine, onChanged: () => home.render() });
const history = createHistory({ workspace, engine, onChanged: () => home.render(), renderPreview: async (version) => editor.renderPreview(await storage.readAt(version)) });
createTrash({ workspace, engine, onChanged: () => home.render() });
const home = createHome({ workspace, dialog, showHistory: history.open, renderPreview: async (sha) => editor.renderPreview(await storage.read(sha)) });
await workspace.fetchListing();
showAccount("budget");
showView("home");
home.render();
showSync("saved", "Mesure mémoire · stockage en mémoire");

/** JS heap in MB (Chrome only), logged for the record. */
window.heapMB = () => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
console.log(`budget: ${workspace.visibleDrawings().length} drawings listed, JS heap ${window.heapMB()} MB`);
