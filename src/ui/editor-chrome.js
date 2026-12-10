// The editor's island: back button, the drawing's name, and when it was last saved.
import { $ } from "./dom.js";
import { drawingName, folderOf } from "../domain/paths.js";
import { navigateHome } from "./address.js";
import { t, uiLanguage } from "./i18n.js";

/**
 * Wires the back button, and the name button that renames or moves the open drawing.
 * @param {{ engine: ReturnType<import("../app/sync-engine.js").createSyncEngine>, askRename: (item: { kind: "drawing", path: string }) => void, showShare: (path: string) => void }} deps
 */
export function setupEditorChrome({ engine, askRename, showShare }) {
  $("shareDrawing").addEventListener("click", () => engine.current && showShare(engine.current.path));
  $("backHome").addEventListener("click", navigateHome);
  $("drawingName").addEventListener("click", () => engine.current && askRename({ kind: "drawing", path: engine.current.path }));
}

export function showDrawingTitle(path) {
  const name = drawingName(path);
  const folder = folderOf(path);
  document.title = `${name} — Skizz`;
  $("drawingName").textContent = name;
  $("drawingName").title = t("editor.rename", { path: folder ? `${folder} / ${name}` : name });
}

export function resetTitle() {
  document.title = "Skizz";
}

export function showSaveTime(date) {
  const time = date.toLocaleTimeString(uiLanguage(), { hour: "2-digit", minute: "2-digit" });
  document.querySelector(".island .sync").title = t("editor.savedAt", { time });
}
