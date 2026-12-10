// Recently deleted (R5): the drawings and folders deleted from Skizz, each restorable.
import { $, runBusy } from "./dom.js";
import { drawingName, isDrawing } from "../domain/paths.js";
import { describeError, showErrorOrLogin } from "./shell.js";
import { AuthError } from "../ports/storage.js";
import { t, uiLanguage } from "./i18n.js";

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

  function row(deletion) {
    const name = document.createElement("span");
    name.textContent = isDrawing(deletion.path) ? drawingName(deletion.path) : deletion.path;
    const date = document.createElement("small");
    date.textContent = deletion.date.toLocaleDateString(uiLanguage(), { dateStyle: "medium" });
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = t("trash.restore");
    const item = document.createElement("li");
    item.append(name, date, button);
    button.addEventListener("click", () => runBusy(button, t("history.restoring"), async () => {
      $("trashError").textContent = "";
      try {
        await engine.exclusive(() => workspace.restoreDeleted(deletion));
        item.remove();
        $("trashStatus").hidden = $("trashList").children.length > 0; // then it says there is nothing left
        onChanged();
      } catch (err) {
        fail(err);
      }
    }));
    return item;
  }

  $("openTrash").addEventListener("click", async () => {
    $("trashList").replaceChildren();
    $("trashError").textContent = "";
    $("trashStatus").textContent = t("history.loading");
    $("trashStatus").hidden = false;
    $("trash").showModal();
    try {
      const deletions = await engine.exclusive(() => workspace.deletedItems());
      $("trashList").replaceChildren(...deletions.map(row));
      $("trashStatus").textContent = t("trash.empty");
      $("trashStatus").hidden = deletions.length > 0;
    } catch (err) {
      $("trashStatus").hidden = true;
      fail(err);
    }
  });
  $("trashClose").addEventListener("click", () => $("trash").close());
}
