// The app on made-up drawings held in memory: the README's pictures are taken here, so they never show a
// real repository. Serve the repo root (python3 -m http.server 8137) and open /tests/browser/demo.html.
import { createFakeStorage } from "../fakes/fake-storage.js";
import { systemClock } from "../../src/ports/clock.js";
import { loadEditorLibraries, createEditor } from "../../src/adapters/editor.js";
import { createSyncEngine } from "../../src/app/sync-engine.js";
import { createWorkspace } from "../../src/app/workspace.js";
import { showSync, saveAndApplyTheme, currentTheme } from "../../src/ui/shell.js";
import { $ } from "../../src/ui/dom.js";
import { showView } from "../../src/ui/screens.js";
import { createDialog } from "../../src/ui/dialog.js";
import { createHome } from "../../src/ui/home.js";
import { createHistory } from "../../src/ui/history.js";
import { createTrash } from "../../src/ui/trash.js";
import { initLanguage } from "../../src/ui/i18n.js";
import { loadAppMarkup } from "./harness.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createServerClient } from "../../src/adapters/server-client.js";
import { createSpaceRecords } from "../../src/app/space-records.js";
import { createSharing } from "../../src/app/sharing.js";
import { createShare } from "../../src/ui/share.js";
import { createSharedFolders } from "../../src/app/shared-folders.js";
import { createMembers } from "../../src/ui/members.js";
import { createComments } from "../../src/app/comments.js";
import { createCommentsPanel } from "../../src/ui/comments.js";
import { createPresentation } from "../../src/app/presentation.js";
import { createPresentationPanel } from "../../src/ui/presentation.js";

const { convertToExcalidrawElements, serializeAsJSON } = await import("https://esm.sh/@excalidraw/excalidraw@0.18.0-02fbf77?deps=react@19.3.1,react-dom@19.3.1&bundle");

const BLUE = "#a5d8ff", GREEN = "#b2f2bb", YELLOW = "#ffec99", RED = "#ffc9c9", VIOLET = "#d0bfff", ORANGE = "#ffd8a8";
const shape = (type, x, y, width, height, color, text, extra) =>
  ({ type, x, y, width, height, backgroundColor: color, fillStyle: "hachure", ...(text && { label: { text, fontSize: 20 } }), ...extra });
const box = (...args) => shape("rectangle", ...args);
const oval = (...args) => shape("ellipse", ...args);
const diamond = (...args) => shape("diamond", ...args);
const path = (type, [x, y], to, extra) => ({ type, x, y, points: [[0, 0], ...to.map(([px, py]) => [px - x, py - y])], ...extra });
const arrow = (from, to, extra) => path("arrow", from, [to], extra);
const line = (from, ...to) => path("line", from, to);
const text = (x, y, value, fontSize = 22, strokeColor = "#1e1e1e") => ({ type: "text", x, y, text: value, fontSize, strokeColor });

const DRAWINGS = {
  "projects/App architecture": [
    box(0, 100, 170, 90, BLUE, "Browser"), box(260, 100, 170, 90, VIOLET, "API"), oval(520, 90, 170, 110, GREEN, "Database"),
    diamond(255, 260, 180, 110, YELLOW, "Cache?"), arrow([175, 145], [255, 145]), arrow([435, 145], [515, 145]), arrow([345, 195], [345, 255]),
    text(0, 0, "How a request travels", 32),
  ],
  "personal/Ideas": [
    oval(250, 170, 210, 100, VIOLET, "Side project"), oval(0, 20, 170, 80, BLUE, "Design"), oval(540, 20, 170, 80, GREEN, "Code"),
    oval(0, 340, 170, 80, ORANGE, "Share"), oval(540, 340, 170, 80, RED, "Learn"),
    arrow([280, 190], [150, 90]), arrow([430, 190], [565, 90]), arrow([280, 250], [150, 355]), arrow([430, 250], [565, 355]),
  ],
  "courses/Forces on a slope": [
    line([0, 350], [560, 350], [560, 90], [0, 350]), box(300, 130, 110, 80, RED, "m"),
    arrow([355, 170], [355, 330], { strokeColor: "#e03131", strokeWidth: 4 }), arrow([355, 170], [290, 40], { strokeColor: "#1971c2", strokeWidth: 4 }),
    arrow([355, 170], [490, 110], { strokeColor: "#2f9e44", strokeWidth: 4 }),
    text(370, 300, "P = m g", 26, "#e03131"), text(240, 10, "N", 30, "#1971c2"), text(500, 85, "f", 30, "#2f9e44"), text(80, 310, "α = 25°"),
  ],
  "courses/Sequences": [
    line([40, 0], [40, 340], [600, 340]),
    path("line", [40, 330], [[130, 310], [210, 250], [290, 150], [380, 90], [470, 66], [580, 58]], { strokeColor: "#6741d9", strokeWidth: 4, roundness: { type: 2 } }),
    line([40, 50], [590, 50]), text(450, 12, "limit L", 26), text(120, 90, "uₙ → L", 40, "#6741d9"), text(580, 355, "n"),
    ...[[130, 310], [210, 250], [290, 150], [380, 90], [470, 66]].map(([x, y]) => oval(x - 9, y - 9, 18, 18, "#6741d9", "", { fillStyle: "solid" })),
  ],
  "projects/Database schema": [
    box(0, 40, 190, 60, BLUE, "users"), box(0, 100, 190, 130, "transparent", "id\nname\nemail"),
    box(300, 0, 190, 60, GREEN, "drawings"), box(300, 60, 190, 130, "transparent", "id\nowner_id\ntitle"),
    box(300, 260, 190, 60, ORANGE, "versions"), box(300, 320, 190, 100, "transparent", "id\ndrawing_id"),
    arrow([195, 150], [295, 100]), arrow([395, 195], [395, 255]),
  ],
  "projects/Home wireframe": [
    box(0, 0, 640, 420, "transparent"), box(0, 0, 150, 420, VIOLET), text(25, 25, "Skizz", 30),
    box(180, 25, 300, 40, "transparent", "search"), box(510, 25, 105, 40, BLUE, "+ New"),
    ...[0, 1, 2].flatMap((i) => [box(180 + i * 150, 100, 135, 95, [YELLOW, GREEN, RED][i]), box(180 + i * 150, 220, 135, 95, [ORANGE, BLUE, YELLOW][i])]),
  ],
  "personal/Trip plan": [
    box(0, 60, 160, 150, YELLOW, "Day 1\nbeach"), box(240, 0, 160, 150, GREEN, "Day 2\nforest"), box(480, 90, 160, 150, BLUE, "Day 3\nold town"),
    arrow([165, 110], [235, 80]), arrow([405, 80], [478, 140]), oval(220, 240, 190, 100, RED, "Book train!"),
  ],
  "courses/Git branches": [
    line([0, 220], [640, 220]), path("line", [120, 220], [[220, 90], [420, 90], [520, 220]], { strokeColor: "#2f9e44" }),
    ...[40, 120, 320, 520, 600].map((x) => oval(x - 25, 195, 50, 50, BLUE, "", { fillStyle: "solid" })),
    ...[240, 340].map((x) => oval(x - 25, 65, 50, 50, GREEN, "", { fillStyle: "solid" })),
    text(0, 270, "main", 30), text(250, 15, "feature", 30, "#2f9e44"),
  ],
};
const AGES_IN_HOURS = [1, 3, 5, 7, 40, 60, 300, 500]; // today, this week, earlier

await loadAppMarkup();
initLanguage({ getItem: () => "en" }, ["en"]);
const { translatePage } = await import("../../src/ui/i18n.js");
translatePage();
await document.fonts.load("20px Excalifont"); // text boxes are measured with it

const drawingOf = (skeleton) => serializeAsJSON(convertToExcalidrawElements(skeleton), { viewBackgroundColor: "#ffffff" }, {}, "local");
const files = Object.fromEntries(Object.entries(DRAWINGS).map(([name, skeleton]) => [`${name}.excalidraw`, drawingOf(skeleton)]));
// Deleted at once, to fill "Recently deleted".
files["personal/Old moodboard.excalidraw"] = files["archive/.keep"] = "";
// ?folders=40 adds empty folders, to see the sidebar with a long list.
for (let n = 1; n <= Number(new URLSearchParams(location.search).get("folders")); n++) files[`topic ${n}/.keep`] = "";
const { storage } = createFakeStorage(files);
// The in-memory storage dates every past state alike: spread them, so the lists read like real ones.
const spread = (list, hours) => list.map((entry, i) => ({ ...entry, date: new Date(Date.now() - (i + 1) * hours * 3_600_000) }));
const { history: versions, deletions } = storage;
storage.history = async (path) => spread(await versions(path), 7);
storage.deletions = async () => spread(await deletions(), 30);

// Three versions of one drawing, for its history.
const REWORKED = "courses/Forces on a slope";
for (const upTo of [2, 5, DRAWINGS[REWORKED].length]) {
  const { entries } = await storage.list();
  const sha = entries.find((e) => e.path === `${REWORKED}.excalidraw`).sha;
  await storage.write(`${REWORKED}.excalidraw`, drawingOf(DRAWINGS[REWORKED].slice(0, upTo)), sha);
}

let demoLanguage = "en";
const editor = createEditor({
  libraries: loadEditorLibraries(),
  container: document.getElementById("editor"),
  getLanguage: () => demoLanguage,
  tabs: [{ id: "comments", label: () => "Comments", icon: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z", node: document.getElementById("commentsBody"), shown: () => true },
    { id: "presentation", label: () => "Presentation", icon: "M3 5h18v11H3zM8 20h8M12 16v4", node: document.getElementById("presentBody"), shown: () => true, opened: () => slides.refresh() }],
  getTheme: currentTheme,
  onThemeChange: saveAndApplyTheme,
  onSceneChange: (fingerprint) => engine.noteChange(fingerprint),
  share: { label: () => "Share", open: () => engine.current && share.open(engine.current.path) },
  welcome: { heading: () => "Your drawings are saved in your GitHub repository." },
  language: { label: () => "Language", current: () => demoLanguage, select: (next) => { demoLanguage = next; editor.redraw(); } },
});
const engine = createSyncEngine({ storage, clock: systemClock, editor, onStatus: showSync, onSaved: (path) => sharing.saved(path), onRetarget: () => {}, onError: console.error });
const workspace = createWorkspace({ storage, engine, editor });
// Share links work when served by `node scripts/dev.mjs`, which signs the demo user in.
const bases = new Map();
// ?as=name opens the demo as another account, to try shared folders with two tabs.
const who = new URLSearchParams(location.search).get("as");
const DEV_TICKET = who ? `/dev/ticket?login=${encodeURIComponent(who)}&id=2` : "/dev/ticket?login=demo";
const shared = {
  storage, engine, cipher: createCipher(), records: createSpaceRecords({ storage }),
  spaces: createServerClient({ getTicket: async () => (await fetch(DEV_TICKET)).text() }),
  bases: { load: (id) => structuredClone(bases.get(id) ?? {}), save: (id, base) => bases.set(id, base), drop: (id) => bases.delete(id) },
  onPulled: (paths) => console.log("pulled", paths.join()),
  onError: console.error,
};
const sharing = createSharing(shared);
const folders = createSharedFolders(shared);
const members = createMembers({ folders, onChanged: () => home.render() });
const share = createShare({ sharing });
const threads = createComments({ spaces: createServerClient({ getTicket: async () => (await fetch(DEV_TICKET)).text() }), cipher: createCipher() });
const slides = createPresentationPanel({ presentation: createPresentation({ editor }), editor });
const comments = createCommentsPanel({ comments: threads, editor, signedIn: () => true, owns: true });

saveAndApplyTheme(currentTheme());
const dialog = createDialog({ workspace, engine, onChanged: () => home.render() });
const history = createHistory({ workspace, engine, onChanged: () => home.render(), renderPreview: async (version) => editor.renderPreview(await storage.readAt(version)) });
createTrash({ workspace, engine, onChanged: () => home.render() });
const pins = new Set();
const home = createHome({ prefs: { isPinned: (p) => pins.has(p), setPinned: (p, on) => (on ? pins.add(p) : pins.delete(p)), sort: () => "recent", setSort() {} }, openThreads: (path) => threads.openThreads(sharing.links(path)), workspace, dialog, showHistory: history.open, showShare: share.open, showMembers: members.open, isSharedFolder: (path) => folders.at(path)?.path === path, renderPreview: async (sha) => editor.renderPreview(await storage.read(sha)), renderPicture: async (sha, kind) => editor.exportPicture(await storage.read(sha), kind) });
await engine.exclusive(() => workspace.deleteItem("personal/Old moodboard.excalidraw"));
await engine.exclusive(() => workspace.deleteItem("archive"));
await workspace.fetchListing();
Object.keys(DRAWINGS).map((name) => `${name}.excalidraw`).forEach((name, i) => workspace.recordModified(name, workspace.drawingEntry(name).sha, new Date(Date.now() - AGES_IN_HOURS[i] * 3_600_000)));
// Not showAccount: it would fetch the picture of whoever owns that name on GitHub.
$("avatar").textContent = "D";
$("accountName").textContent = "demo";
showView("home");
home.render();
showSync("saved");

/** Opens a demo drawing full screen, as the app does. */
window.openDemo = async (name) => {
  const json = await storage.read(workspace.drawingEntry(`${name}.excalidraw`).sha);
  showView("editorView");
  const entry = workspace.drawingEntry(`${name}.excalidraw`);
  engine.open({ path: `${name}.excalidraw`, sha: entry.sha, json });
  editor.mount(name, await editor.parse(json));
  await sharing.load();
  comments.show(sharing.commentSpaces(`${name}.excalidraw`), { startNotes: () => sharing.startNotes(`${name}.excalidraw`) });
};
window.theme = saveAndApplyTheme;
window.demo = { home, engine, sharing, folders, members, storage, workspace, share, editor };
