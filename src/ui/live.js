// Drawing together on screen: the owner starts and stops from the share dialog, a guest arrives by link.
import { $, runBusy } from "./dom.js";
import { copyButton } from "./share.js";
import { askName, guestName, keepName, suggestName } from "./guest.js";
import { describeError } from "./shell.js";
import { showDrawingTitle } from "./editor-chrome.js";
import { showView, showLoading } from "./screens.js";
import { t } from "./i18n.js";

const ROOMS = "skizz-live"; // drawing path -> its room, found again for as long as its pass lasts

export const liveAddress = ({ room, token, key }) => `${location.origin}/#live=${room},${token},${key}`;

const nameToWear = () => guestName() || suggestName();

/** Says why a session ended by itself, beside the drawing's name. */
export const showLiveEnd = (reason) => ($("visitBadge").textContent = t(reason === "full" ? "live.full" : "live.ended"));

/**
 * The owner's side.
 * @param {object} deps
 * @param {ReturnType<import("../app/live.js").createLiveSession>} deps.session
 * @param {() => Promise<{ room: string, token: string }>} deps.openRoom
 * @param {() => string} deps.newKey
 * @param {() => string | undefined} deps.openPath   the drawing in the editor
 * @param {boolean} deps.available
 * @param {() => void} deps.onChange   the session started or stopped
 * @param {Storage} [deps.store]
 * @param {() => number} [deps.now]
 */
export function createLivePanel({ session, openRoom, newKey, openPath, available, onChange, store = localStorage, now = Date.now }) {
  let path = null; // the drawing the dialog is about
  let room = null; // the one being drawn in

  const rooms = () => {
    try {
      return JSON.parse(store.getItem(ROOMS)) ?? {};
    } catch {
      return {};
    }
  };
  const remember = (name, value) => store.setItem(ROOMS, JSON.stringify({ ...rooms(), [name]: value }));

  function render() {
    $("liveSection").hidden = !available || !path || openPath() !== path;
    $("liveStart").hidden = session.active;
    $("liveOn").hidden = !session.active;
    if (!session.active) return;
    $("liveLink").value = liveAddress(room);
    $("liveName").value = nameToWear();
    $("liveCopy").replaceChildren(copyButton(liveAddress(room)));
  }

  $("liveStart").addEventListener("click", () => runBusy($("liveStart"), t("live.starting"), async () => {
    const asked = path;
    $("liveError").textContent = "";
    try {
      const kept = rooms()[asked];
      const next = kept && Number(kept.token.split(".")[0]) > now() ? kept : { ...(await openRoom()), key: newKey() };
      if (openPath() !== asked) return; // another drawing by now: it is not the one to share
      remember(asked, next);
      room = next;
      const name = nameToWear();
      keepName(name);
      $("visitBadge").textContent = "";
      session.start({ ...room, name });
      onChange();
      render();
    } catch (err) {
      console.error(err);
      $("liveError").textContent = describeError(err);
    }
  }));

  $("liveName").addEventListener("change", () => {
    const name = $("liveName").value.trim();
    if (!name) return;
    keepName(name);
    session.rename(name);
  });

  $("liveStop").addEventListener("click", () => {
    session.stop();
    remember(path, undefined); // the next session gets a new room
    onChange();
    render();
  });

  return {
    show(drawing) {
      path = drawing;
      $("liveError").textContent = "";
      render();
    },

    /** The drawing is left: stop before another one is shown. */
    leave() {
      $("visitBadge").textContent = "";
      if (!session.active) return;
      session.stop();
      onChange();
    },
  };
}

/** A guest's side: a name, an empty drawing the room fills, nothing stored. */
export async function joinLive({ link, editor, session }) {
  showLoading(t("live.joining"));
  try {
    const name = await askName({ title: t("live.title"), canEdit: true });
    const scene = await editor.parse(await editor.emptyDrawing());
    $("editorView").dataset.visit = "edit";
    showDrawingTitle(t("live.title"));
    showView("editorView");
    await editor.mount(t("live.title"), scene);
    $("visitBadge").textContent = t("live.guest");
    session.start({ ...link, name });
    editor.relanguage();
  } catch (err) {
    console.error(err);
    showLoading(describeError(err));
  }
}
