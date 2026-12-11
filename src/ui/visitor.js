// A drawing opened through a share link: no account, no home screen. Read links show the owner's last save;
// edit links save through the same engine as the owner's drawings, over the shared space.
import { $ } from "./dom.js";
import { showLoading } from "./screens.js";
import { showDrawingTitle } from "./editor-chrome.js";
import { showView } from "./screens.js";
import { showSync, describeError } from "./shell.js";
import { createSpaceStorage } from "../app/space-storage.js";
import { createSyncEngine } from "../app/sync-engine.js";
import { askName, guestName, paintAvatar } from "./guest.js";
import { drawingName } from "../domain/paths.js";
import { t } from "./i18n.js";

const POLL = 10_000;

/**
 * @param {object} deps
 * @param {{ id: string, key: string }} deps.link
 * @param {import("../ports/spaces.js").Spaces} deps.spaces
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {import("../ports/clock.js").Clock} deps.clock
 * @param {(onSceneChange: (fingerprint: string) => void) => object} deps.makeEditor
 * @param {(editor: object) => { show: (spaces: object[]) => void, hide: () => void }} deps.makeComments
 * @param {() => boolean} deps.signedIn   a signed-in visitor goes by their GitHub name
 */
export async function openVisit({ link, spaces, cipher, clock, makeEditor, makeComments, signedIn }) {
  showLoading(t("visit.opening"));
  let engine = null;
  const editor = makeEditor((fingerprint) => engine.noteChange(fingerprint));
  const commentsPanel = makeComments(editor);
  const writeToken = await cipher.tokenFor(link.key, "write");
  const storage = createSpaceStorage({ spaces, cipher, space: { id: link.id, key: link.key, writeToken } });
  engine = createSyncEngine({
    storage,
    clock,
    editor,
    onStatus: showSync,
    onSaved: () => {},
    onRetarget: showDrawingTitle,
    onError: (err) => showSync("error", err.key ?? "sync.retry"),
  });

  // A guest who may write picks the name the others will see, once, while the drawing shows behind.
  function welcomeGuest(path, canEdit) {
    const button = $("guestName");
    const wear = (name) => {
      paintAvatar($("guestAvatar"), name);
      button.title = `${name} · ${t("join.rename")}`;
      button.setAttribute("aria-label", button.title);
      button.hidden = false;
    };
    const choose = async () => wear(await askName({ title: drawingName(path), canEdit }));
    button.onclick = choose;
    if (guestName()) wear(guestName());
    else choose();
  }

  async function load() {
    const { entries, meta } = await storage.list();
    const docId = engine.current?.sha.split(":")[0] ?? "main";
    const entry = entries.find((e) => e.sha.startsWith(`${docId}:`));
    return { entry, canEdit: meta.mode === "edit", policy: meta.comments };
  }

  // Shows what the others saved, unless this visitor's own edit is on its way: the next save settles that.
  async function poll() {
    try {
      if (!document.hidden && !engine.hasUnsavedEdit) {
        await engine.exclusive(async () => {
          const { entry } = await load();
          if (!entry || entry.sha === engine.current.sha) return;
          const json = await storage.read(entry.sha);
          const scene = await editor.parse(json);
          if (engine.hasUnsavedEdit) return;
          engine.open({ path: entry.path, sha: entry.sha, json });
          editor.refresh(scene);
        });
      }
    } catch (err) {
      console.error(err);
      if (err.key === "error.shareGone") {
        commentsPanel.hide();
        return showLoading(describeError(err)); // revoked: stop asking
      }
    }
    setTimeout(poll, POLL);
  }

  try {
    const { entry, canEdit, policy } = await load();
    if (!entry) return showLoading(t("error.shareGone"));
    const json = await storage.read(entry.sha);
    const scene = await editor.parse(json);
    engine.open({ path: entry.path, sha: entry.sha, json });
    showDrawingTitle(entry.path);
    $("editorView").dataset.visit = canEdit ? "edit" : "read";
    $("visitBadge").textContent = t(canEdit ? "visit.edit" : "visit.read");
    editor.mount(entry.path, scene, { readOnly: !canEdit });
    showView("editorView");
    commentsPanel.show([{ id: link.id, key: link.key, comments: policy }]);
    if (!signedIn() && (canEdit || policy === "anyone")) welcomeGuest(entry.path, canEdit);
    window.addEventListener("beforeunload", (e) => {
      if (!engine.hasPendingWork) return;
      engine.flush();
      e.preventDefault();
    });
    document.addEventListener("visibilitychange", () => document.hidden && engine.hasUnsavedEdit && engine.flush());
    setTimeout(poll, POLL);
  } catch (err) {
    console.error(err);
    showLoading(describeError(err));
  }
}
