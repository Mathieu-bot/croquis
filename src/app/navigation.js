// Which screen shows which drawing. The address names the open drawing: Back returns home, a reload reopens it.
import { drawingName } from "../domain/paths.js";
import { UserError } from "../domain/errors.js";

/**
 * @param {object} deps
 * @param {import("../ports/storage.js").Storage} deps.storage
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {ReturnType<import("./workspace.js").createWorkspace>} deps.workspace
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {{ showHome: () => void, showPending: (path: string) => void, showLeaving: () => void, showOpening: (path: string) => void, showOpenedDrawing: (path: string) => void, showEditorAgain: () => void }} deps.screen
 *   showPending: on the click, a drawing was asked for and waits its turn; showLeaving: on the click, home
 *   shows while the drawing, still open out of sight, saves; showOpening: the drawing is loading;
 *   showOpenedDrawing: it was just loaded (it is saved); showEditorAgain: back to the drawing already open
 */
export function createNavigation({ storage, engine, workspace, editor, screen }) {
  // Reads the wanted path inside the queue, so a quick Back/Forward is judged against the state left by the
  // operation before it. `readPath` may throw on a malformed address.
  function follow(readPath) {
    announce(readPath);
    return engine.exclusive(async () => {
      const path = readPath();
      const open = engine.current;
      if (path && path !== open?.path) await mountDrawing(path, readPath);
      else if (!path && open) await unmountDrawing(readPath);
      else if (!path) screen.showHome();
      else screen.showEditorAgain(); // same drawing, e.g. back from the login form
    });
  }

  // At once, before the queue: a click answers even while a save runs. The queue then decides.
  function announce(readPath) {
    let path;
    try {
      path = readPath();
    } catch {
      return; // reported by the queued step
    }
    const open = engine.current;
    if (path && path !== open?.path) screen.showPending(path);
    else if (path) screen.showEditorAgain(); // back to it while it was saving out of sight
    else screen.showLeaving(); // even with no drawing open yet: one may still be loading
  }

  // Only call inside the queue. Gives up if the address changed while loading: the next step in the queue
  // follows the new one.
  async function mountDrawing(path, readPath) {
    screen.showOpening(path);
    await workspace.saveThenFetchListing(); // fresh sha, or the first save would look like a conflict
    const entry = workspace.drawingEntry(path);
    if (!entry) throw new UserError("error.missing", { name: drawingName(path) });
    const json = await storage.read(entry.sha);
    const scene = await editor.parse(json);
    if (readPath() !== path) return;
    engine.open({ path, sha: entry.sha, json });
    editor.mount(path, scene);
    screen.showOpenedDrawing(path);
  }

  // Only call inside the queue. Saves first; the drawing stays open until then, and comes back on screen
  // if that fails (see main.js followHash). It stays open too if the user came back to it meanwhile.
  async function unmountDrawing(readPath) {
    await workspace.saveThenFetchListing();
    if (readPath() === engine.current.path) return;
    engine.close();
    editor.unmount();
    screen.showHome();
  }

  return { follow };
}
