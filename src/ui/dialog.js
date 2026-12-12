// The shared dialog, and the prompts built on it: new drawing, new folder, rename or move, delete.
import { $, runBusy } from "./dom.js";
import { AuthError } from "../ports/storage.js";
import { isInside, joinPath, folderOf, baseName, drawingName, drawingPath, validName } from "../domain/paths.js";
import { describeError, showErrorOrLogin } from "./shell.js";
import { navigateToDrawing } from "./address.js";
import { enhanceSelect } from "./select.js";
import { t, plural } from "./i18n.js";

/**
 * Wires the shared dialog, and returns the prompts built on it.
 * @param {object} deps
 * @param {ReturnType<import("../app/workspace.js").createWorkspace>} deps.workspace
 * @param {ReturnType<import("../app/sync-engine.js").createSyncEngine>} deps.engine
 * @param {() => void} deps.onChanged   redraws the screen after an action succeeded
 */
export function createDialog({ workspace, engine, onChanged, sharingNote = () => null }) {
  let dialogAction = null;
  enhanceSelect($("folderSelect"));

  $("dialogForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("nameInput").value.trim();
    if (!$("nameField").hidden && !validName(name)) {
      $("dialogError").textContent = t("dialog.invalidName");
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
  function openDialog({ art, title, text = "", name, folder, folderLabel = t("dialog.folder"), excludeFolder, confirm, busy, danger = false, action }) {
    for (const sketch of $("dialog").querySelectorAll(".art")) sketch.toggleAttribute("hidden", sketch.dataset.art !== art); // one sketch per kind of question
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
    const options = [{ path: "", name: t("dialog.noFolder"), depth: 0 }, ...folders].map((f) => {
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
      art: "draw", title: t("dialog.newDrawing"), name: "", folder: workspace.selectedFolder, confirm: t("dialog.create"), busy: t("dialog.creating"),
      action: async ({ name, folder }) => {
        const path = drawingPath(folder, name);
        await workspace.createDrawing(path);
        return () => navigateToDrawing(path);
      },
    });
  }

  function askNewFolder() {
    openDialog({
      art: "folder", title: t("dialog.newFolder"), name: "", folder: workspace.selectedFolder, folderLabel: t("dialog.in"), confirm: t("dialog.create"), busy: t("dialog.creating"),
      action: ({ name, folder }) => workspace.createFolder(joinPath(folder, name)),
    });
  }

  function askRename({ kind, path }) {
    const isFolder = kind === "folder";
    openDialog({
      art: "rename",
      title: t(isFolder ? "dialog.renameFolder" : "dialog.renameDrawing"),
      name: isFolder ? baseName(path) : drawingName(path),
      folder: folderOf(path),
      folderLabel: t("dialog.in"),
      excludeFolder: isFolder ? path : undefined,
      confirm: t("dialog.save"),
      busy: t("dialog.saving"),
      action: ({ name, folder }) => workspace.moveItem(path, isFolder ? joinPath(folder, name) : drawingPath(folder, name)),
    });
  }

  function askDuplicate({ path }) {
    const taken = new Set(workspace.visibleDrawings().map((d) => d.path));
    const nameOf = (n) => `${drawingName(path)} ${t(n === 1 ? "dialog.copySuffix" : "dialog.copySuffixN", { n })}`;
    let copy = 1;
    while (taken.has(drawingPath(folderOf(path), nameOf(copy)))) copy++; // "(copy)", then "(copy 2)"…
    openDialog({
      art: "rename",
      title: t("dialog.duplicateDrawing"),
      name: nameOf(copy),
      folder: folderOf(path),
      folderLabel: t("dialog.in"),
      confirm: t("dialog.duplicate"),
      busy: t("dialog.duplicating"),
      action: ({ name, folder }) => workspace.duplicateDrawing(path, drawingPath(folder, name)),
    });
  }

  function askDelete({ kind, path }) {
    const isFolder = kind === "folder";
    const inside = workspace.visibleDrawings().filter((d) => isInside(d.path, path)).length;
    const note = sharingNote(kind, path);
    openDialog({
      art: "delete",
      title: t("dialog.deleteTitle", { name: isFolder ? baseName(path) : drawingName(path) }),
      text: [isFolder ? t("dialog.deleteFolder", { count: plural("count.drawings", inside) }) : t("dialog.deleteDrawing"), note && t(note)].filter(Boolean).join(" "),
      confirm: t("dialog.delete"),
      busy: t("dialog.deleting"),
      danger: true,
      action: () => workspace.deleteItem(path),
    });
  }

  /** Asks before joining a shared folder; `join` adds it. */
  function askJoin(name, join) {
    openDialog({ art: "join", title: t("dialog.joinTitle", { name }), text: t("dialog.joinText"), confirm: t("dialog.join"), busy: t("dialog.joining"), action: join });
  }

  return { askNewDrawing, askNewFolder, askRename, askDuplicate, askDelete, askJoin };
}
