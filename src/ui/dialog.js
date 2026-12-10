// The shared dialog, and the prompts built on it: new drawing, new folder, rename or move, delete.
import { $, runBusy } from "./dom.js";
import { AuthError } from "../ports/storage.js";
import { isInside, joinPath, folderOf, baseName, drawingName, drawingPath, validName } from "../domain/paths.js";
import { describeError, showErrorOrLogin } from "./shell.js";
import { navigateToDrawing } from "./address.js";

export const countLabel = (n) => `${n} dessin${n > 1 ? "s" : ""}`;

/**
 * Wires the shared dialog, and returns the prompts built on it.
 * @param {object} deps
 * @param {ReturnType<import("../app/workspace.js").createWorkspace>} deps.workspace
 * @param {ReturnType<import("../app/sync-engine.js").createSyncEngine>} deps.engine
 * @param {() => void} deps.onChanged   redraws the screen after an action succeeded
 */
export function createDialog({ workspace, engine, onChanged }) {
  let dialogAction = null;

  $("dialogForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("nameInput").value.trim();
    if (!$("nameField").hidden && !validName(name)) {
      $("dialogError").textContent = "Nom invalide : il ne doit pas être vide, ni contenir « / », « \\ » ou « .. », ni commencer par un point.";
      return;
    }
    const { action, busy } = dialogAction; // the dialog may be reopened for another item while this waits in the queue
    $("dialogCancel").disabled = true;
    await runBusy($("dialogConfirm"), busy, async () => {
      try {
        const afterClose = await engine.exclusive(() => action({ name, folder: $("folderSelect").value }));
        $("dialog").close();
        onChanged();
        afterClose?.();
      } catch (err) {
        if (err instanceof AuthError) {
          $("dialog").close();
          showErrorOrLogin(err);
        } else {
          console.error(err);
          $("dialogError").textContent = describeError(err);
        }
      }
    });
    $("dialogCancel").disabled = false;
  });

  $("dialogCancel").addEventListener("click", () => $("dialog").close());
  // While its action runs, the dialog stays open so a failure is never shown in a closed dialog.
  $("dialog").addEventListener("cancel", (e) => $("dialogConfirm").disabled && e.preventDefault());

  // Shows the shared dialog. `name` / `folder` left undefined hide their field; `action` gets { name, folder },
  // runs inside the storage queue, and may return a function to run once the dialog is closed. `busy`
  // replaces the confirm label while it runs.
  function openDialog({ title, text = "", name, folder, folderLabel = "Dossier", excludeFolder, confirm, busy, danger = false, action }) {
    $("dialogTitle").textContent = title;
    $("dialogText").textContent = text;
    $("dialogText").hidden = !text;
    $("nameField").hidden = name === undefined;
    $("nameInput").value = name ?? "";
    $("folderField").hidden = folder === undefined;
    $("folderLabel").textContent = folderLabel;
    fillFolderSelect(folder ?? "", excludeFolder);
    $("dialogError").textContent = "";
    $("dialogConfirm").textContent = confirm;
    $("dialogConfirm").classList.toggle("danger", danger);
    dialogAction = { action, busy };
    $("dialog").showModal();
    if (name !== undefined) $("nameInput").select();
  }

  function fillFolderSelect(selected, excludeFolder) {
    const folders = workspace.folders().filter((f) => !excludeFolder || !isInside(f.path, excludeFolder));
    const options = [{ path: "", name: "Aucun dossier", depth: 0 }, ...folders].map((f) => {
      const option = document.createElement("option");
      option.value = f.path;
      option.textContent = "   ".repeat(f.depth) + f.name;
      option.selected = f.path === selected;
      return option;
    });
    $("folderSelect").replaceChildren(...options);
  }

  function askNewDrawing() {
    openDialog({
      title: "Nouveau dessin", name: "", folder: workspace.selectedFolder, confirm: "Créer", busy: "Création…",
      action: async ({ name, folder }) => {
        const path = drawingPath(folder, name);
        await workspace.createDrawing(path);
        return () => navigateToDrawing(path);
      },
    });
  }

  function askNewFolder() {
    openDialog({
      title: "Nouveau dossier", name: "", folder: workspace.selectedFolder, folderLabel: "Dans", confirm: "Créer", busy: "Création…",
      action: ({ name, folder }) => workspace.createFolder(joinPath(folder, name)),
    });
  }

  function askRename({ kind, path }) {
    const isFolder = kind === "folder";
    openDialog({
      title: isFolder ? "Renommer ou déplacer le dossier" : "Renommer ou déplacer le dessin",
      name: isFolder ? baseName(path) : drawingName(path),
      folder: folderOf(path),
      folderLabel: "Dans",
      excludeFolder: isFolder ? path : undefined,
      confirm: "Enregistrer",
      busy: "Enregistrement…",
      action: ({ name, folder }) => workspace.moveItem(path, isFolder ? joinPath(folder, name) : drawingPath(folder, name)),
    });
  }

  function askDelete({ kind, path }) {
    const isFolder = kind === "folder";
    const inside = workspace.visibleDrawings().filter((d) => isInside(d.path, path)).length;
    openDialog({
      title: `Supprimer « ${isFolder ? baseName(path) : drawingName(path)} » ?`,
      text: isFolder
        ? `Le dossier et ses ${countLabel(inside)} disparaissent de Skizz. Ils restent récupérables dans l'historique du dépôt GitHub.`
        : "Le dessin disparaît de Skizz. Il reste récupérable dans l'historique du dépôt GitHub.",
      confirm: "Supprimer",
      busy: "Suppression…",
      danger: true,
      action: () => workspace.deleteItem(path),
    });
  }

  return { askNewDrawing, askNewFolder, askRename, askDelete };
}
