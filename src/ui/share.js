// The share dialog: create a link for a drawing, copy it, revoke it.
import { $, runBusy, svgIcon, loader } from "./dom.js";
import { drawingName } from "../domain/paths.js";
import { describeError } from "./shell.js";
import { t } from "./i18n.js";

const REVOKE_ICON = "M6 6l12 12M18 6 6 18";
const CHECK_ICON = "M5 13l4 4L19 7";
const COPIED_FOR = 2000;

export const shareLink = (record) => `${location.origin}/#view=${record.id}.${record.key}`;

/** @param {{ sharing: ReturnType<import("../app/sharing.js").createSharing>, onChanged?: (path: string) => void }} deps */
export function createShare({ sharing, onChanged = () => {} }) {
  let path = null;

  $("shareCreate").addEventListener("click", () => runBusy($("shareCreate"), t("share.creating"), async () => {
    const asked = path;
    $("shareError").textContent = "";
    try {
      const record = await sharing.create(asked, { mode: $("shareMode").value, comments: $("shareComments").value });
      onChanged(asked);
      if (path !== asked) return;
      render();
      copy(record, $("shareLinks").querySelector(`[data-id="${CSS.escape(record.id)}"] .restore`));
    } catch (err) {
      console.error(err);
      $("shareError").textContent = describeError(err);
    }
  }));

  // The link also stays selectable in its row, for browsers that refuse the clipboard.
  async function copy(record, button) {
    try {
      await navigator.clipboard.writeText(shareLink(record));
      if (button) showCopied(button);
    } catch (err) {
      console.error(err);
    }
  }

  // Unmistakable for a moment: the button turns green with a tick, then offers to copy again.
  function showCopied(button) {
    clearTimeout(Number(button.dataset.revert));
    button.classList.add("copied");
    button.replaceChildren(svgIcon(CHECK_ICON, { class: "glyph", fill: "none", stroke: "currentColor", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" }), t("share.copied"));
    button.dataset.revert = setTimeout(() => {
      button.classList.remove("copied");
      button.textContent = t("share.copy");
    }, COPIED_FOR);
  }

  function row(record) {
    const mode = document.createElement("strong");
    mode.textContent = [t(record.mode === "edit" ? "share.edit" : "share.read"), record.comments !== "off" && t("comments.title")].filter(Boolean).join(" · ");
    const link = document.createElement("input");
    link.readOnly = true;
    link.value = shareLink(record);
    link.setAttribute("aria-label", t("share.link"));
    link.addEventListener("focus", () => link.select());
    const text = document.createElement("div");
    text.className = "row-text";
    text.append(mode, link);
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "restore copy";
    copyButton.textContent = t("share.copy");
    copyButton.addEventListener("click", () => copy(record, copyButton));
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.className = "icon-button revoke";
    revoke.title = t("share.revoke");
    revoke.setAttribute("aria-label", t("share.revoke"));
    revoke.append(svgIcon(REVOKE_ICON, { fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round" }));
    revoke.addEventListener("click", () => runBusy(revoke, "", async () => {
      try {
        await sharing.revoke(record.id);
        onChanged(path);
        render();
      } catch (err) {
        console.error(err);
        $("shareError").textContent = describeError(err);
      }
    }));
    const item = document.createElement("li");
    item.dataset.id = record.id;
    item.append(text, copyButton, revoke);
    return item;
  }

  const render = () => $("shareLinks").replaceChildren(...sharing.links(path).map(row));

  return {
    async open(drawing) {
      path = drawing;
      $("shareTitle").textContent = t("share.title", { name: drawingName(drawing) });
      $("shareError").textContent = "";
      $("shareLinks").replaceChildren();
      $("shareStatus").replaceChildren(loader(t("share.loading")));
      $("share").showModal();
      try {
        await sharing.load();
        if (path === drawing) render();
      } catch (err) {
        console.error(err);
        $("shareError").textContent = describeError(err);
      }
      $("shareStatus").replaceChildren();
    },
  };
}
