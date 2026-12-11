// The name a guest of a share link goes by: asked when they join, kept in this browser.
import { $ } from "./dom.js";
import { t } from "./i18n.js";
import { folderColor } from "../domain/listing.js";

const NAME_STORE = "skizz-comment-name";

export const guestName = () => localStorage.getItem(NAME_STORE) ?? "";
export const keepName = (name) => localStorage.setItem(NAME_STORE, name);

export function suggestName(random = Math.random) {
  const pick = (words) => words.split(",")[Math.floor(random() * words.split(",").length)];
  return t("pseudonym.pattern", { adjective: pick(t("pseudonym.adjectives")), animal: pick(t("pseudonym.animals")) });
}

/** A round badge with the initial of `name`, in a color that name keeps. */
export function paintAvatar(node, name) {
  node.className = "avatar-badge";
  node.textContent = [...name.trim()][0]?.toUpperCase() ?? "?";
  node.style.background = folderColor(name);
  return node;
}

/** Asks the guest's name, offering one; resolves with it once the dialog closes, however it is closed. */
export function askName({ title, canEdit }) {
  const dialog = $("joinDialog");
  const input = $("joinName");
  const offered = guestName() || suggestName();
  const preview = () => paintAvatar($("joinAvatar"), input.value || offered);
  $("joinTitle").textContent = t("join.guestTitle", { name: title });
  $("joinRights").textContent = t(canEdit ? "join.canEdit" : "join.canComment");
  input.value = offered;
  input.placeholder = offered;
  input.oninput = preview;
  $("joinReroll").onclick = () => {
    input.value = suggestName();
    preview();
  };
  preview();
  dialog.showModal();
  input.select();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      const name = input.value.trim() || offered;
      localStorage.setItem(NAME_STORE, name);
      resolve(name);
    }, { once: true });
  });
}
