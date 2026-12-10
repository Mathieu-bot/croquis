// The history of a drawing (R5): its versions, a preview of the one picked, and restoring it.
import { $, runBusy } from "./dom.js";
import { drawingName } from "../domain/paths.js";
import { describeError, showErrorOrLogin } from "./shell.js";
import { AuthError } from "../ports/storage.js";
import { t, uiLanguage } from "./i18n.js";

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/workspace.js").createWorkspace>} deps.workspace
 * @param {ReturnType<import("../app/sync-engine.js").createSyncEngine>} deps.engine
 * @param {(version: import("../ports/storage.js").Version) => Promise<SVGSVGElement | null>} deps.renderPreview
 * @param {() => void} deps.onChanged   redraws the screen after a restore
 * @returns {{ open: (path: string) => Promise<void> }}
 */
export function createHistory({ workspace, engine, renderPreview, onChanged }) {
  let path = "";
  let picked = null; // the version shown, which "restore" brings back

  function fail(err) {
    if (err instanceof AuthError) {
      $("history").close();
      return showErrorOrLogin(err);
    }
    console.error(err);
    $("historyError").textContent = describeError(err);
  }

  async function pick(button, version) {
    picked = version;
    for (const other of $("versions").querySelectorAll("button")) other.removeAttribute("aria-current");
    button.setAttribute("aria-current", "true");
    $("historyRestore").disabled = false;
    $("versionPreview").replaceChildren(t("history.loading"));
    try {
      const svg = await renderPreview(version);
      if (picked === version) $("versionPreview").replaceChildren(svg ?? t("home.thumbEmpty"));
    } catch (err) {
      if (picked === version) $("versionPreview").replaceChildren(t("home.thumbUnavailable"));
      fail(err);
    }
  }

  function row(version) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = version.date.toLocaleString(uiLanguage(), { dateStyle: "medium", timeStyle: "short" });
    button.addEventListener("click", () => pick(button, version));
    const item = document.createElement("li");
    item.append(button);
    return item;
  }

  async function open(drawing) {
    path = drawing;
    picked = null;
    $("historyTitle").textContent = t("history.title", { name: drawingName(path) });
    $("historyError").textContent = "";
    $("historyRestore").disabled = true;
    $("versions").replaceChildren();
    $("versionPreview").replaceChildren(t("history.loading"));
    $("history").showModal();
    try {
      const versions = await engine.exclusive(() => workspace.versionsOf(drawing));
      if (path !== drawing) return; // another history was opened meanwhile
      $("versions").replaceChildren(...versions.map(row));
      $("versions").querySelector("button")?.click(); // the current version
    } catch (err) {
      $("versionPreview").replaceChildren();
      fail(err);
    }
  }

  $("historyClose").addEventListener("click", () => $("history").close());
  $("historyRestore").addEventListener("click", () => runBusy($("historyRestore"), t("history.restoring"), async () => {
    try {
      await engine.exclusive(() => workspace.restoreVersion(path, picked));
      $("history").close();
      onChanged();
    } catch (err) {
      fail(err);
    }
  }));

  return { open };
}
