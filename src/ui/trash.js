// Recently deleted (R5): the drawings and folders deleted from Skizz, each restorable.
import { $, runBusy, loader, svgIcon } from "./dom.js";
import { baseName, drawingName, folderOf, isDrawing } from "../domain/paths.js";
import { folderColor } from "../domain/listing.js";
import { describeError, showErrorOrLogin } from "./shell.js";
import { AuthError } from "../ports/storage.js";
import { t, uiLanguage } from "./i18n.js";

const DRAWING_ICON = "M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4";
const FOLDER_ICON = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const BACK_ICON = "M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10";
const CHECK_ICON = "M5 12.5l4.5 4.5L19 7.5";
const LINE = { class: "glyph" };

/**
 * Wires the "Recently deleted" button and its dialog.
 * @param {object} deps
 * @param {ReturnType<import("../app/workspace.js").createWorkspace>} deps.workspace
 * @param {ReturnType<import("../app/sync-engine.js").createSyncEngine>} deps.engine
 * @param {() => void} deps.onChanged   redraws the screen after a restore
 */
export function createTrash({ workspace, engine, onChanged }) {
  function fail(err) {
    if (err instanceof AuthError) {
      $("trash").close();
      return showErrorOrLogin(err);
    }
    console.error(err);
    $("trashError").textContent = describeError(err);
  }

  function showAllClear() {
    const box = document.createElement("div");
    box.className = "all-clear";
    const badge = document.createElement("span");
    badge.className = "dialog-icon";
    badge.append(svgIcon(CHECK_ICON, LINE));
    box.append(badge, t("trash.empty"));
    $("trashStatus").replaceChildren(box);
  }

  function restoreButton(deletion, item) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "restore";
    button.append(svgIcon(BACK_ICON, LINE), t("trash.restore"));
    button.addEventListener("click", () => runBusy(button, t("history.restoring"), async () => {
      $("trashError").textContent = "";
      try {
        await engine.exclusive(() => workspace.restoreDeleted(deletion));
        item.remove();
        if (!$("trashList").children.length) showAllClear();
        onChanged();
      } catch (err) {
        fail(err);
      }
    }));
    return button;
  }

  function row(deletion) {
    const drawing = isDrawing(deletion.path);
    const icon = document.createElement("span");
    icon.className = "row-icon";
    icon.style.setProperty("--tone", drawing ? "var(--accent)" : folderColor(baseName(deletion.path)));
    icon.append(svgIcon(drawing ? DRAWING_ICON : FOLDER_ICON, LINE));
    const name = document.createElement("strong");
    name.textContent = drawing ? drawingName(deletion.path) : baseName(deletion.path);
    const detail = document.createElement("small");
    const date = deletion.date.toLocaleDateString(uiLanguage(), { dateStyle: "long" });
    detail.textContent = [folderOf(deletion.path), t("trash.deletedOn", { date })].filter(Boolean).join(" · ");
    const text = document.createElement("span");
    text.className = "row-text";
    text.append(name, detail);
    const item = document.createElement("li");
    item.append(icon, text, restoreButton(deletion, item));
    return item;
  }

  $("openTrash").addEventListener("click", async () => {
    $("trashList").replaceChildren();
    $("trashError").textContent = "";
    $("trashStatus").replaceChildren(loader(t("history.loading")));
    $("trash").showModal();
    try {
      const deletions = await engine.exclusive(() => workspace.deletedItems());
      $("trashList").replaceChildren(...deletions.map(row));
      if (deletions.length) $("trashStatus").replaceChildren();
      else showAllClear();
    } catch (err) {
      $("trashStatus").replaceChildren();
      fail(err);
    }
  });
}
