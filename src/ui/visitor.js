// A drawing opened through a share link: no account, no home screen. Read links show the owner's last save;
// edit links save through the same engine as the owner's drawings, over the shared space, and join the
// drawing's live room.
import { $ } from "./dom.js";
import { showLoading } from "./screens.js";
import { showDrawingTitle } from "./editor-chrome.js";
import { showView } from "./screens.js";
import { showSync, describeError } from "./shell.js";
import { createSpaceStorage } from "../app/space-storage.js";
import { createSyncEngine } from "../app/sync-engine.js";
import { createLive } from "../app/live.js";
import { createChatPanel } from "./chat.js";
import { t } from "./i18n.js";

const POLL = 10_000;

/**
 * @param {object} deps
 * @param {{ id: string, key: string }} deps.link
 * @param {import("../ports/spaces.js").Spaces} deps.spaces
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {import("../ports/clock.js").Clock} deps.clock
 * @param {import("../ports/room.js").Rooms} deps.rooms
 * @param {(onSceneChange: (fingerprint: string) => void, onPointer: Function) => object} deps.makeEditor
 * @param {(editor: object) => { show: (spaces: object[]) => void, hide: () => void }} deps.makeComments
 */
export async function openVisit({ link, spaces, rooms, cipher, clock, makeEditor, makeComments }) {
  showLoading(t("visit.opening"));
  let engine = null;
  let live = null;
  let canEdit = false;
  const editor = makeEditor(
    (fingerprint) => {
      engine.noteChange(fingerprint);
      live.changed();
    },
    (...pointer) => live.pointed(...pointer),
  );
  const guest = t("live.guest", { n: String(Math.floor(Math.random() * 900) + 100) });
  live = createLive({ rooms, cipher, editor, clock, name: () => guest, chat: createChatPanel() });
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
    latest: async () => {
      const { entry } = await load();
      return canEdit && entry ? { sha: entry.sha, json: await storage.read(entry.sha) } : null;
    },
  });

  async function load() {
    const { entries, meta } = await storage.list();
    const docId = engine.current?.sha.split(":")[0] ?? "main";
    const entry = entries.find((e) => e.sha.startsWith(`${docId}:`));
    return { entry, canEdit: meta.mode === "edit", policy: meta.comments };
  }

  // Shows what the others saved, unless this visitor's own edit is on its way: the next save settles that.
  // Live changes arrive sooner; this covers whoever could not join the room, and pictures too large for it.
  async function poll() {
    try {
      if (!document.hidden && !engine.hasUnsavedEdit) {
        await engine.exclusive(async () => {
          const { entry } = await load();
          if (!entry || entry.sha === engine.current.sha) return;
          const json = await storage.read(entry.sha);
          if (canEdit) return engine.absorb({ sha: entry.sha, json });
          const scene = await editor.parse(json);
          engine.open({ path: entry.path, sha: entry.sha, json });
          editor.refresh(scene);
        });
      }
    } catch (err) {
      console.error(err);
      if (err.key === "error.shareGone") {
        live.leave();
        commentsPanel.hide();
        return showLoading(describeError(err)); // revoked: stop asking
      }
    }
    setTimeout(poll, POLL);
  }

  try {
    const { entry, canEdit: editable, policy } = await load();
    canEdit = editable;
    if (!entry) return showLoading(t("error.shareGone"));
    const json = await storage.read(entry.sha);
    const scene = await editor.parse(json);
    engine.open({ path: entry.path, sha: entry.sha, json });
    showDrawingTitle(entry.path);
    $("editorView").dataset.visit = canEdit ? "edit" : "read";
    $("visitBadge").textContent = t(canEdit ? "visit.edit" : "visit.read");
    editor.mount(entry.path, scene, { readOnly: !canEdit });
    showView("editorView");
    if (canEdit) live.join({ id: link.id, key: link.key, writeToken });
    commentsPanel.show([{ id: link.id, key: link.key, comments: policy }]);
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
