// The editor's island: back button, the drawing's name, and when it was last saved.
import { $ } from "./dom.js";
import { drawingName, folderOf } from "../domain/paths.js";
import { navigateHome } from "./address.js";

/**
 * Wires the back button, and the name button that renames or moves the open drawing.
 * @param {{ engine: ReturnType<import("../app/sync-engine.js").createSyncEngine>, askRename: (item: { kind: "drawing", path: string }) => void }} deps
 */
export function setupEditorChrome({ engine, askRename }) {
  $("backHome").addEventListener("click", navigateHome);
  $("drawingName").addEventListener("click", () => engine.current && askRename({ kind: "drawing", path: engine.current.path }));
}

export function showDrawingTitle(path) {
  const name = drawingName(path);
  const folder = folderOf(path);
  document.title = `${name} — Croquis`;
  $("drawingName").textContent = name;
  $("drawingName").title = `${folder ? `${folder} / ` : ""}${name} — cliquer pour renommer ou déplacer`;
}

export function resetTitle() {
  document.title = "Croquis";
}

export function showSaveTime(date) {
  document.querySelector(".island .sync").title = `Enregistré à ${date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}
