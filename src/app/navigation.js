// Which screen shows which drawing. The address names the open drawing: Back returns home, a reload reopens it.
import { drawingName } from "../domain/paths.js";

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {ReturnType<import("./workspace.js").createWorkspace>} deps.workspace
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {{ showHome: () => void, showOpening: (path: string) => void, showOpenedDrawing: (path: string) => void, showEditorAgain: () => void }} deps.screen
 *   showOpening: a drawing was asked for and is loading; showOpenedDrawing: it was just loaded (it is saved);
 *   showEditorAgain: back to the drawing already open
 */
export function createNavigation({ storage, engine, workspace, editor, screen }) {
  // Reads the wanted path inside the queue, so a quick Back/Forward is judged against the state left by the
  // operation before it. `readPath` may throw on a malformed address.
  function follow(readPath) {
    return engine.exclusive(async () => {
      const path = readPath();
      const open = engine.current;
      if (path && path !== open?.path) await mountDrawing(path);
      else if (!path && open) await unmountDrawing();
      else if (!path) screen.showHome();
      else screen.showEditorAgain(); // same drawing, e.g. back from the login form
    });
  }

  // Only call inside the queue.
  async function mountDrawing(path) {
    screen.showOpening(path);
    await workspace.saveThenFetchListing(); // fresh sha, or the first save would look like a conflict
    const entry = workspace.drawingEntry(path);
    if (!entry) throw new Error(`Le dessin « ${drawingName(path)} » est introuvable.`);
    const json = await storage.read(entry.sha);
    const scene = await editor.parse(json);
    engine.open({ path, sha: entry.sha, json });
    editor.mount(path, scene);
    screen.showOpenedDrawing(path);
  }

  // Only call inside the queue. Saves first, and stays on the drawing if that fails.
  async function unmountDrawing() {
    await workspace.saveThenFetchListing();
    engine.close();
    editor.unmount();
    screen.showHome();
  }

  return { follow };
}
