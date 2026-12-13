// Drawing together on screen: the owner starts and stops from the share dialog, a guest arrives by link.
import { $, runBusy } from "./dom.js";
import { drawingName } from "../domain/paths.js";
import { copyButton } from "./share.js";
import { askName, guestName, keepName, suggestName } from "./guest.js";
import { describeError } from "./shell.js";
import { showDrawingTitle } from "./editor-chrome.js";
import { showView, showLoading } from "./screens.js";
import { t } from "./i18n.js";

export const liveAddress = ({ room, token, key, pub, priv, presentPub, comments }) => {
  const shared = (comments ?? []).map((space) => `${space.id}.${space.key}.${space.comments}`).join(";"); // the links that take comments, so a guest can add them too
  return `${location.origin}/#live=${[room, token, key, pub, priv].filter(Boolean).join(",")}${presentPub ? `&present=${presentPub}` : ""}${shared ? `&comments=${shared}` : ""}`;
};
/** The same room, for someone who may only look: the private key stays out. */
export const liveViewAddress = ({ priv, ...room }) => liveAddress(room);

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
 * @param {() => Promise<{ publicKey: string, privateKey: string }>} deps.newSigner   keys that decide who may change the drawing
 * @param {() => string | undefined} deps.openPath   the drawing in the editor
 * @param {boolean} deps.available
 * @param {() => void} deps.onChange   the session started or stopped
 */
export function createLivePanel({ session, openRoom, newKey, newSigner, openPath, commentSpaces, available, onChange }) {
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
    $("liveViewLink").value = liveViewAddress(room);
    $("liveViewCopy").replaceChildren(copyButton(liveViewAddress(room)));
  }

  $("tabLink").addEventListener("click", () => showTab(false));
  $("tabLive").addEventListener("click", () => showTab(true));

  // One comment space travels with the room: the most open link of the drawing. Attaching every link would hand
  // the live guests the keys of share links meant for someone else.
  const commentSpace = (drawing) => {
    const spaces = (commentSpaces?.(drawing) ?? []).filter((space) => space.kind === "share" && space.comments !== "off");
    const chosen = spaces.find((space) => space.comments === "anyone") ?? spaces.find((space) => space.comments === "signed-in");
    return chosen ? [{ id: chosen.id, key: chosen.key, comments: chosen.comments }] : [];
  };

  $("liveStart").addEventListener("click", () => runBusy($("liveStart"), t("live.starting"), async () => {
    const asked = path;
    $("liveError").textContent = "";
    try {
      // A new room every time: an old one may still hold another drawing's guests, whose scene would merge in here.
      const { publicKey, privateKey } = await newSigner();
      const presenter = await newSigner(); // its private key stays here, never in either invitation
      const next = { ...(await openRoom()), key: newKey(), pub: publicKey, priv: privateKey, presentPub: presenter.publicKey, presentPriv: presenter.privateKey, comments: commentSpace(asked) };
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
    const name = await askName({ title: t("live.title"), canEdit: session.canWrite(link) });
    const scene = await editor.parse(await editor.emptyDrawing());
    $("editorView").dataset.visit = "edit";
    showDrawingTitle(t("live.drawing"));
    showView("editorView");
    await editor.mount(t("live.drawing"), scene, { readOnly: !session.canWrite(link) });
    $("visitBadge").textContent = t(session.canWrite(link) ? "live.guest" : "live.viewer");
    session.start({ ...link, name });
    editor.redraw();
  } catch (err) {
    console.error(err);
    showLoading(describeError(err));
  }
}
