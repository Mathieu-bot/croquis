// The share dialog: create a link for a drawing, copy it, revoke it.
import { $, runBusy, svgIcon, loader } from "./dom.js";
import { drawingName } from "../domain/paths.js";
import { describeError } from "./shell.js";
import { enhanceSelect } from "./select.js";
import { t, uiLanguage } from "./i18n.js";

const REVOKE_ICON = "M6 6l12 12M18 6 6 18";
const CHECK_ICON = "M5 13l4 4L19 7";
const COPIED_FOR = 2000;

export const shareLink = (record) => `${location.origin}/#view=${record.id}.${record.key}`;

// What each choice means, under its name in the card that holds the list.
const MODES = {
  read: ["share.read", "share.readHelp", "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  edit: ["share.edit", "share.editHelp", "M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4"],
};
const COMMENTS = {
  off: ["share.commentsOff", "share.commentsOffHelp"],
  anyone: ["share.commentsAnyone", "share.commentsAnyoneHelp"],
  "signed-in": ["share.commentsSigned", "share.commentsSignedHelp"],
};
// How long a new link works, chosen before it is made: label, explanation, lifetime in ms (undefined: until revoked).
const EXPIRY = {
  "24h": ["share.expiry24h", "share.expiry24hHelp", 24 * 60 * 60 * 1000],
  "7d": ["share.expiry7d", "share.expiry7dHelp", 7 * 24 * 60 * 60 * 1000],
  "30d": ["share.expiry30d", "share.expiry30dHelp", 30 * 24 * 60 * 60 * 1000],
  never: ["share.expiryNever", "share.expiryNeverHelp", undefined],
};

// The lifetime card of the link tab, wired to its hidden select.
function wireExpiry() {
  const select = $("shareExpiry");
  const paint = () => {
    const [name, help] = EXPIRY[select.value] ?? EXPIRY["30d"];
    $("shareExpiryName").textContent = t(name);
    $("shareExpiryHelp").textContent = t(help);
  };
  enhanceSelect(select, { trigger: $("shareExpiryCard"), describe: (value) => t(EXPIRY[value][1]) });
  select.addEventListener("change", paint);
  paint();
  return select;
}

// Wires one pair of choice cards (mode and comments) to its hidden selects. Two pairs share the modal:
// "share" for a link, "live" for the room, so each keeps its own rights.
export function wireChoices(prefix) {
  const mode = $(`${prefix}Mode`);
  const comments = $(`${prefix}Comments`);
  const paint = () => {
    const [name, help, icon] = MODES[mode.value] ?? MODES.read;
    $(`${prefix}ModeName`).textContent = t(name);
    $(`${prefix}ModeHelp`).textContent = t(help);
    $(`${prefix}ModeIcon`).replaceChildren(svgIcon(icon, { class: "glyph" }));
    const [label, detail] = COMMENTS[comments.value] ?? COMMENTS.off;
    $(`${prefix}CommentsName`).textContent = t(label);
    $(`${prefix}CommentsHelp`).textContent = t(detail);
  };
  enhanceSelect(mode, { trigger: $(`${prefix}ModeCard`), describe: (value) => t(MODES[value][1]) });
  enhanceSelect(comments, { trigger: $(`${prefix}CommentsCard`), describe: (value) => t(COMMENTS[value][1]) });
  mode.addEventListener("change", paint);
  comments.addEventListener("change", paint);
  paint();
  return { mode, comments };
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

// A refused clipboard is only logged: the link stays selectable in its row.
async function copy(value, button) {
  try {
    await navigator.clipboard.writeText(value);
    if (button) showCopied(button);
  } catch (err) {
    console.error(err);
  }
}

export function copyButton(value) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "restore copy";
  button.textContent = t("share.copy");
  button.addEventListener("click", () => copy(value, button));
  return button;
}

/** @param {{ sharing: ReturnType<import("../app/sharing.js").createSharing>, onChanged?: (path: string) => void, onOpen?: (path: string) => void }} deps */
export function createShare({ sharing, onChanged = () => {}, onOpen = () => {} }) {
  let path = null;
  const { mode, comments } = wireChoices("share");
  wireChoices("live"); // the room's own rights, read when the session starts
  const expiry = wireExpiry();

  $("shareCreate").addEventListener("click", () => runBusy($("shareCreate"), t("share.creating"), async () => {
    const asked = path;
    $("shareError").textContent = "";
    try {
      const lifetime = (EXPIRY[expiry.value] ?? EXPIRY["30d"])[2];
      const record = await sharing.create(asked, { mode: mode.value, comments: comments.value, ...(lifetime !== undefined && { expiresIn: lifetime }) });
      onChanged(asked);
      if (path !== asked) return;
      render();
      const button = $("shareLinks").querySelector(`[data-id="${CSS.escape(record.id)}"] .copy`);
      button?.scrollIntoView({ block: "nearest" }); // the new link may sit below the fold
      copy(shareLink(record), button);
    } catch (err) {
      console.error(err);
      $("shareError").textContent = describeError(err);
    }
  }));

  function expires(record) {
    if (record.expiresAt == null) return t("share.noExpiry");
    const date = new Date(record.expiresAt).toLocaleDateString(uiLanguage(), { dateStyle: "medium" });
    return t(record.expiresAt <= Date.now() ? "share.expiredOn" : "share.expiresOn", { date });
  }

  function row(record) {
    const mode = document.createElement("strong");
    mode.textContent = [t(record.mode === "edit" ? "share.edit" : "share.read"), record.comments !== "off" && t("comments.title")].filter(Boolean).join(" · ");
    const link = document.createElement("input");
    link.readOnly = true;
    link.value = shareLink(record);
    link.setAttribute("aria-label", t("share.link"));
    link.addEventListener("focus", () => link.select());
    const until = document.createElement("small");
    until.textContent = expires(record);
    const text = document.createElement("div");
    text.className = "row-text";
    text.append(mode, link, until);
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
    item.append(text, copyButton(shareLink(record)), revoke);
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
      onOpen(drawing);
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
