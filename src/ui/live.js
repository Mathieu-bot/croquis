// Drawing together on screen: the owner starts and stops from the share dialog, a guest arrives by link.
import { $, runBusy } from "./dom.js";
import { drawingName } from "../domain/paths.js";
import { copyButton } from "./share.js";
import { askName, guestName, keepName, suggestName } from "./guest.js";
import { describeError } from "./shell.js";
import { showDrawingTitle } from "./editor-chrome.js";
import { showView, showLoading } from "./screens.js";
import { t } from "./i18n.js";

export const liveAddress = ({ room, token, key }) => `${location.origin}/#live=${room},${token},${key}`;

const nameToWear = () => guestName() || suggestName();

/** Says why a session ended by itself, beside the drawing's name. */
export const showLiveEnd = (reason) => ($("visitBadge").textContent = t(reason === "full" ? "live.full" : "live.ended"));

/** Says when what is drawn may not reach anyone: the link is down, or (for a guest) who saves has left. */
export function showLiveState({ online, hostHere }, guest) {
  $("visitBadge").textContent = !online ? t("live.reconnecting") : !guest ? "" : t(hostHere ? "live.guest" : "live.hostGone");
}

/**
 * The owner's side.
 * @param {object} deps
 * @param {ReturnType<import("../app/live.js").createLiveSession>} deps.session
 * @param {() => Promise<{ room: string, token: string }>} deps.openRoom
 * @param {() => string} deps.newKey
 * @param {() => string | undefined} deps.openPath   the drawing in the editor
 * @param {boolean} deps.available
 * @param {() => void} deps.onChange   the session started or stopped
 */
export function createLivePanel({ session, openRoom, newKey, openPath, available, onChange }) {
  let path = null; // the drawing the dialog is about
  let room = null; // the one being drawn in

  const offered = () => available && Boolean(path) && openPath() === path;

  /** The dialog holds both ways of sharing, one tab each; live only for the drawing in the editor. */
  function showTab(live) {
    $("liveSection").hidden = !live;
    $("linkSection").hidden = live;
    $("tabLive").setAttribute("aria-pressed", live);
    $("tabLink").setAttribute("aria-pressed", !live);
    $("share").setAttribute("aria-labelledby", live ? "liveTitle" : "shareTitle");
  }

  function render() {
    $("shareTabs").hidden = !offered();
    $("liveStart").hidden = session.active;
    $("liveStop").hidden = !session.active;
    $("liveFacts").hidden = session.active;
    $("liveOn").hidden = !session.active;
    // "Cancel" would read as ending the session once it runs.
    $("liveClose").textContent = t(session.active ? "history.close" : "dialog.cancel");
    if (!session.active) return;
    $("liveLink").value = liveAddress(room);
    $("liveName").value = nameToWear();
    $("liveCopy").replaceChildren(copyButton(liveAddress(room)));
  }

  $("tabLink").addEventListener("click", () => showTab(false));
  $("tabLive").addEventListener("click", () => showTab(true));

  $("liveStart").addEventListener("click", () => runBusy($("liveStart"), t("live.starting"), async () => {
    const asked = path;
    $("liveError").textContent = "";
    try {
      // A new room every time: an old one may still hold another drawing's guests, whose scene would merge in here.
      const next = { ...(await openRoom()), key: newKey() };
      if (openPath() !== asked) return; // another drawing by now: it is not the one to share
      room = next;
      const name = nameToWear();
      keepName(name);
      $("visitBadge").textContent = "";
      session.start({ ...room, name, host: true });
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
    onChange();
    render();
  });

  return {
    show(drawing) {
      path = drawing;
      $("liveError").textContent = "";
      $("liveTitle").textContent = t("live.heading", { name: drawingName(drawing) });
      render();
      showTab(offered() && session.active); // during a session, its link is what one comes back for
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
    showDrawingTitle(t("live.drawing"));
    showView("editorView");
    await editor.mount(t("live.drawing"), scene);
    $("visitBadge").textContent = t("live.guest");
    session.start({ ...link, name });
    editor.relanguage();
  } catch (err) {
    console.error(err);
    showLoading(describeError(err));
  }
}
