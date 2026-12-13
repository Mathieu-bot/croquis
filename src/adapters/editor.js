// The embedded drawing editor (implements src/ports/editor.js), loaded from esm.sh at pinned versions.

import { UserError } from "../domain/errors.js";
import { slidesOf, moveSlide } from "../domain/slides.js";
import { themeOf } from "../domain/slide-themes.js";
import { byAssistant, notesOf } from "../domain/notes.js";
import { editableElements, describeForEdit, readEdits } from "../domain/edits.js";
import { layoutSlide, paginate, SLIDE } from "../domain/slide-layout.js";
import { buildPdf } from "./pdf.js";
import { buildPptx } from "./pptx.js";

const XV = "0.18.0-02fbf77";
const SPARKLE_ICON = "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z";
const REPOSITORY = "https://github.com/Mathieu-bot/croquis";
// GitHub's mark, as in the welcome screen's sign-in button.
const GITHUB_ICON = "M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2z";
const SHARE_ICON = "M10 13a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4M14 11a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4";

// What an empty drawing shows, as on excalidraw.com: the logo, where drawings are kept, first steps.
function welcomeScreen({ React, WelcomeScreen }, welcome) {
  const item = (type, props, ...children) => React.createElement(type, props, ...children);
  const { Center, Hints } = WelcomeScreen;
  return item(WelcomeScreen, { key: "welcome" },
    item(Hints.MenuHint, { key: "menu" }),
    item(Hints.ToolbarHint, { key: "toolbar" }),
    item(Hints.HelpHint, { key: "help" }),
    item(Center, { key: "center" },
      item(Center.Logo, null, item("div", { className: "skizz-welcome" }, item("img", { src: "/logo.png", alt: "" }), "Skizz")),
      item(Center.Heading, null, welcome.heading()),
      item(Center.Menu, null, item(Center.MenuItemLoadScene), item(Center.MenuItemHelp))));
}

// Loads React and the editor. Throws when esm.sh cannot be reached; the caller says so on screen.
export async function loadEditorLibraries() {
  // Fonts and lazy chunks must come from esm.sh: it is the only CDN the CSP allows.
  window.EXCALIDRAW_ASSET_PATH = `https://esm.sh/@excalidraw/excalidraw@${XV}/dist/prod/`;
  // The editor's stylesheet comes with it: in the page head it would hold back the first paint of every screen.
  const style = Object.assign(document.createElement("link"), { rel: "stylesheet", crossOrigin: "anonymous", href: `https://esm.sh/@excalidraw/excalidraw@${XV}/dist/prod/index.css` });
  document.head.append(style);
  // At once, not one after the other: each wait is a round trip on a slow network.
  // "bundle": the editor in a few large files instead of some 170 small ones.
  const [{ default: React }, { createRoot }, { Excalidraw, MainMenu, WelcomeScreen, CommandPalette, serializeAsJSON, loadFromBlob, loadLibraryFromBlob, exportScene, languages, LiveCollaborationTrigger, DefaultSidebar, Sidebar, reconcileElements, restoreElements, CaptureUpdateAction, convertToExcalidrawElements }] = await Promise.all([
    import("https://esm.sh/react@19.3.1"),
    import("https://esm.sh/react-dom@19.3.1/client"),
    import(`https://esm.sh/@excalidraw/excalidraw@${XV}?deps=react@19.3.1,react-dom@19.3.1&bundle`),
  ]);
  return { React, createRoot, Excalidraw, MainMenu, WelcomeScreen, CommandPalette, serializeAsJSON, loadFromBlob, loadLibraryFromBlob, exportScene, languages, LiveCollaborationTrigger, DefaultSidebar, Sidebar, reconcileElements, restoreElements, CaptureUpdateAction, convertToExcalidrawElements };
}

// Cheap fingerprint: every edit bumps an element's version, so scroll/zoom/selection never look like a change.
function sceneFingerprint(elements, appState, files) {
  let sum = 0;
  let nonces = 0; // a change received at the same version only differs here
  for (const el of elements) {
    sum += el.version;
    nonces += el.versionNonce;
  }
  return `${elements.length}:${sum}:${nonces}:${Object.keys(files).length}:${appState.viewBackgroundColor}`;
}

// The editor's own main menu, laid out as on excalidraw.com, with Skizz's sharing and link in place of theirs.
function mainMenu({ React, MainMenu, languages }, share, language, ai) {
  const item = (type, props, ...children) => React.createElement(type, props, ...children);
  const { LoadScene, SaveToActiveFile, Export, SaveAsImage, CommandPalette, SearchMenu, Help, ClearCanvas, Preferences, ToggleTheme, ChangeCanvasBackground } = MainMenu.DefaultItems;
  const github = item("svg", { viewBox: "0 0 24 24", fill: "currentColor" }, item("path", { d: GITHUB_ICON }));
  const link = item("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }, item("path", { d: SHARE_ICON }));
  const items = (...types) => types.map((type, i) => item(type, { key: i }));
  return item(
    MainMenu,
    null,
    ...items(LoadScene, SaveToActiveFile, Export, SaveAsImage),
    share && item(MainMenu.Item, { key: "share", icon: link, onSelect: share.open }, share.label()),
    ai && item(MainMenu.Item, { key: "ai", icon: item("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinejoin: "round" }, item("path", { d: SPARKLE_ICON })), onSelect: ai.open }, ai.label()),
    ...items(CommandPalette, SearchMenu, Help, ClearCanvas).map((entry, i) => React.cloneElement(entry, { key: `after-${i}` })),
    item(MainMenu.Separator),
    item(MainMenu.ItemLink, { href: REPOSITORY, icon: github }, "GitHub"),
    item(MainMenu.Separator),
    ...items(Preferences, ToggleTheme).map((entry, i) => React.cloneElement(entry, { key: `end-${i}` })),
    language && item(MainMenu.ItemCustom, { key: "language" },
      item("div", { className: "skizz-language", ref: (box) => box && language.mount(box, languages) })),
    item(ChangeCanvasBackground, { key: "background" }),
  );
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof loadEditorLibraries>} deps.libraries   still loading: the editor waits for it only
 *   when a drawing is opened or previewed, so the home screen never does
 * @param {HTMLElement} deps.container
 * @param {(codes: string[]) => string} deps.getLanguage   the user's language among the editor's
 * @param {() => "light" | "dark"} deps.getTheme
 * @param {(theme: "light" | "dark") => void} deps.onThemeChange   the editor's own theme switch was used
 * @param {(fingerprint: string) => void} deps.onSceneChange   called on every editor change
 * @param {{ load: () => Promise<object[]>, changed: (items: object[]) => void }} [deps.library]   the shape library
 * @param {{ label: () => string, open: () => void }} [deps.share]   the owner's sharing, top right and in the menu
 * @param {{ label: () => string, open: () => void }} [deps.ai]   the menu entry that asks for a diagram from a sentence
 * @param {{ heading: () => string }} [deps.welcome]   the empty canvas's greeting
 * @param {{ label: () => string, current: (codes: string[]) => string, select: (code: string) => void, mount: (box: HTMLElement, languages: { code: string, label: string }[]) => void }} [deps.language]
 * @param {{ active: () => boolean, open: () => void, pointer: (payload: object) => void, follow: (payload: object) => void }} [deps.live]   drawing together, once a relay is deployed
 * @param {{ id: string, label: () => string, icon: string, node: HTMLElement, shown: () => boolean, opened?: () => void }[]} [deps.tabs]   tabs added to the side panel, each
 *   showing a page element that stays in the document (parked where it was) while its tab is closed
 */
export function createEditor({ libraries, container, getLanguage, getTheme, onThemeChange, onSceneChange, library, share, welcome, language, live, tabs = [], ai }) {
  const parked = tabs.map((tab) => ({ ...tab, home: tab.node.parentElement })); // where each element waits while its tab is closed
  let loaded = null; // the libraries, once there: mount and serialize only run after parse awaited them
  let root = null;
  let api = null; // editor API of the drawing currently mounted
  let view = null; // its scroll, zoom and position on the page
  let viewListener = () => {};
  let render = () => {};
  let before = null; // what presenting changed, to put back
  let editScene = null;
  let lastEditScope = null;
  let mountedReadOnly = false;

  async function parse(json) {
    loaded = await libraries;
    return loaded.loadFromBlob(new Blob([json], { type: "application/json" }), null, null);
  }

  function onChange(elements, appState, files) {
    if (appState.theme !== getTheme()) onThemeChange(appState.theme);
    view = appState;
    viewListener();
    onSceneChange(sceneFingerprint(elements, appState, files));
  }

  async function slidePictures() {
    const pages = [];
    for (const { id, notes } of slidesOf(api.getSceneElementsIncludingDeleted())) pages.push({ ...(await renderSlide(id, { type: "jpeg" })), notes });
    return pages;
  }

  // Every export names its clip paths alike: in one page they would all resolve to the first picture's.
  function ownIds(svg, suffix) {
    for (const node of [svg, ...svg.querySelectorAll("*")]) {
      if (node.id) node.id = `${node.id}-${suffix}`;
      for (const { name, value } of [...node.attributes]) {
        const scoped = value.replace(/url\(#([^)]+)\)/g, `url(#$1-${suffix})`).replace(/^#(.+)$/, name.endsWith("href") ? `#$1-${suffix}` : "#$1");
        if (scoped !== value) node.setAttribute(name, scoped);
      }
    }
    return svg;
  }

  const FAMILIES = { hand: "Excalifont", normal: "Nunito", code: "Comic Shanns" };

  // Widths in the font the editor writes with, so that a text wraps where it will really be drawn.
  async function measurer(family, text) {
    const font = `100px "${family}"`;
    await document.fonts.load(font, text).catch(() => {}); // unavailable: the fallback is what would be drawn too
    const context = document.createElement("canvas").getContext("2d");
    context.font = `${font}, Xiaolai, sans-serif, Segoe UI Emoji`;
    return (words) => context.measureText(words).width / 100;
  }

  /** One slide as a picture: an SVG element, or the bytes of a JPEG with its size. */
  async function renderSlide(id, { type = "svg", width = 1600 } = {}) {
    const elements = api.getSceneElements();
    const frame = elements.find((e) => e.id === id);
    const appState = api.getAppState();
    const data = { elements, appState, files: api.getFiles() };
    if (type === "svg") return ownIds(await loaded.exportScene({ type: "svg", data, config: { exportingFrame: frame, padding: 0, skipInliningFonts: true, maxWidthOrHeight: width } }), id);
    const blob = await loaded.exportScene({ type: "jpeg", data, config: { exportingFrame: frame, padding: 0, maxWidthOrHeight: width, canvasBackgroundColor: appState.viewBackgroundColor, quality: 0.9 } });
    const picture = await createImageBitmap(blob);
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: picture.width, height: picture.height, background: appState.viewBackgroundColor };
  }

  // Where something new of this size goes: under what the drawing holds, or in the middle of the view when empty.
  function freeSpot(width, height) {
    const elements = api.getSceneElements();
    if (elements.length) return { x: Math.min(...elements.map((e) => e.x)), y: Math.max(...elements.map((e) => e.y + (e.height ?? 0))) + 80 };
    const view = api.getAppState();
    return { x: view.width / 2 / view.zoom.value - view.scrollX - width / 2, y: view.height / 2 / view.zoom.value - view.scrollY - height / 2 };
  }

  return {
    parse,

    mount(path, scene, { readOnly = false } = {}) {
      editScene = {};
      mountedReadOnly = readOnly;
      const { React, createRoot, Excalidraw, CommandPalette } = loaded;
      root ??= createRoot(container);
      // Changes count only once the stored library has arrived: an empty one reported before would erase it.
      let libraryArrived = false;
      const libraryItems = library?.load().then((items) => ((libraryArrived = true), items));
      // A fresh `key` remounts the editor, so undo history never leaks between drawings.
      const key = `${path}:${Date.now()}`;
      let ready;
      const mounted = new Promise((resolve) => (ready = resolve)); // the drawing takes others' changes from then on
      // One button: the owner's opens the share dialog (both ways of sharing), a guest's is Excalidraw's people button.
      const topRight = () => share
        ? React.createElement("button", { type: "button", className: live?.active() ? "skizz-share on" : "skizz-share", onClick: share.open }, share.label())
        : React.createElement(loaded.LiveCollaborationTrigger, { isCollaborating: live.active(), onSelect: live.open });
      // The side panel's own tabs (search, library) stay; ours come after, as on Excalidraw+. A tab's element moves
      // in when it opens and back out when it closes, so its state and the page's lookups by id survive.
      const sidebar = () => {
        const shown = parked.filter((tab) => tab.shown());
        if (!shown.length) return null;
        const { DefaultSidebar, Sidebar } = loaded;
        const icon = (path) => React.createElement("svg", { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }, React.createElement("path", { d: path }));
        return React.createElement(DefaultSidebar, null,
          React.createElement(DefaultSidebar.TabTriggers, null, ...shown.map((tab) => React.createElement(Sidebar.TabTrigger, { key: tab.id, tab: tab.id, title: tab.label() }, icon(tab.icon)))),
          ...shown.map((tab) => React.createElement(Sidebar.Tab, { key: tab.id, tab: tab.id },
            React.createElement("div", { className: "skizz-tab", ref: (tab.attach ??= (box) => (box.append(tab.node), tab.opened?.(), () => tab.home.append(tab.node))) }))));
      };
      render = () => root.render(
        React.createElement(Excalidraw, {
          key,
          langCode: getLanguage(loaded.languages.map((l) => l.code)),
          theme: getTheme(),
          viewModeEnabled: readOnly || undefined,
          renderTopRightUI: (share || live) && topRight,
          isCollaborating: live?.active(),
          onPointerUpdate: live && ((payload) => live.pointer({ ...payload, selected: view?.selectedElementIds })),
          onUserFollow: live?.follow,
          // Opening a file would replace the drawing under the others: not while drawing together.
          UIOptions: { canvasActions: { toggleTheme: true, loadScene: !live?.active() } },
          initialData: { elements: scene.elements, appState: scene.appState, files: scene.files, scrollToContent: true, libraryItems },
          onLibraryChange: (items) => libraryArrived && library.changed(items),
          onExcalidrawAPI: (editorApi) => {
            const first = api !== editorApi;
            api = editorApi;
            ready();
            if (first) render(); // a panel that opened its tabs while the editor was starting was not drawn (redraw needs the api)
          },
          onChange,
        }, mainMenu(loaded, share, language, ai), welcome && !readOnly && welcomeScreen(loaded, welcome), React.createElement(CommandPalette), sidebar()),
      );
      render();
      return mounted;
    },

    // Slides: the drawing's frames in reading order (domain/slides.js).
    slides: () => (api ? slidesOf(api.getSceneElementsIncludingDeleted()) : []),

    /** Draws a Mermaid diagram as editable shapes in the middle of the view; one undo takes it back. */
    async insertMermaid(definition) {
      const { parseMermaidToExcalidraw } = await import("https://esm.sh/@excalidraw/mermaid-to-excalidraw@3.6.0"); // loaded only when asked for
      const { elements, files } = await parseMermaidToExcalidraw(definition);
      const shapes = loaded.convertToExcalidrawElements(elements, { regenerateIds: true });
      if (!shapes.length) throw new UserError("error.ai.empty");
      const left = Math.min(...shapes.map((e) => e.x));
      const top = Math.min(...shapes.map((e) => e.y));
      const right = Math.max(...shapes.map((e) => e.x + (e.width ?? 0)));
      const bottom = Math.max(...shapes.map((e) => e.y + (e.height ?? 0)));
      const spot = freeSpot(right - left, bottom - top);
      const dx = spot.x - left;
      const dy = spot.y - top;
      const placed = shapes.map((e) => byAssistant({ ...e, x: e.x + dx, y: e.y + dy }));
      if (files && Object.keys(files).length) api.addFiles(Object.values(files));
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), ...placed],
        captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY,
      });
      api.setViewport({ target: placed, fit: "scale-down", animation: { duration: 300 } });
    },

    /** A short word over the drawing, gone by itself. */
    notify: (message) => api?.setToast({ message, duration: 12_000, closable: true }),

    /** What the assistant reads of the drawing: see domain/notes.js. */
    readNotes: () => notesOf(api.getSceneElements(), api.getAppState().selectedElementIds),

    readForEdit() {
      const elements = api.getSceneElements();
      const selected = api.getAppState().selectedElementIds;
      const eligible = editableElements(elements, selected);
      lastEditScope = {
        elements: describeForEdit(elements, selected),
        ids: Object.fromEntries(eligible.map((e, i) => [`e${i + 1}`, e.id])),
        originals: new Map(eligible.map((e) => [e.id, JSON.stringify(e)])),
        scene: editScene, selected: Object.values(selected ?? {}).some(Boolean),
      };
      return lastEditScope;
    },

    /** Validate everything before the single undoable update; never restore unrelated elements. */
    applyEdits(ops, scope = lastEditScope) {
      const refuse = () => { throw new UserError("error.ai.edits"); };
      if (!api || mountedReadOnly || api.getAppState().viewModeEnabled || !scope || scope.scene !== editScene) refuse();
      const elements = api.getSceneElementsIncludingDeleted();
      const allowed = new Map(editableElements(elements).filter((e) => scope.originals.get(e.id) === JSON.stringify(e)).map((e) => [e.id, e]));
      const ids = Object.fromEntries([...allowed.keys()].map((id) => [id, id]));
      const checked = readEdits(JSON.stringify({ ops }), ids).ops;
      const changed = new Map();
      const change = (id) => {
        if (!allowed.has(id)) refuse();
        if (!changed.has(id)) changed.set(id, structuredClone(allowed.get(id)));
        return changed.get(id);
      };
      for (const op of checked) {
        if (op.op === "add") continue;
        const e = change(op.id);
        if (op.op === "text") {
          if (e.type === "text") e.text = e.originalText = op.text;
          else if (e.type === "frame") e.name = op.text;
          else refuse();
        } else if (op.op === "color") e.strokeColor = op.color;
        else {
          e.width *= op.factor;
          e.height *= op.factor;
          if (e.type === "text") e.fontSize *= op.factor;
          if (e.points) e.points = e.points.map((p) => p.map((n) => n * op.factor));
          for (const bound of e.boundElements ?? []) if (bound.type === "text") change(bound.id).fontSize *= op.factor;
        }
        if (e.containerId) change(e.containerId);
        for (const bound of e.boundElements ?? []) if (bound.type === "text") change(bound.id);
      }
      // Restoration needs every relationship's context, but only the changed ids are merged back.
      const context = elements.map((e) => structuredClone(changed.get(e.id) ?? e));
      const restored = loaded.restoreElements(context, null, { refreshDimensions: true, repairBindings: true }).filter((e) => changed.has(e.id));
      if (restored.length !== changed.size || restored.some((e) => e.isDeleted)) refuse();
      // restoreElements remeasures bound text; keep it centred inside its restored container.
      const restoredById = new Map(restored.map((e) => [e.id, e]));
      for (const e of restored) if (e.type === "text" && e.containerId) {
        const box = restoredById.get(e.containerId);
        if (!box || box.type === "arrow") refuse();
        const room = box.type === "diamond" ? 2 : box.type === "ellipse" ? Math.SQRT2 : 1;
        box.width = Math.max(box.width, e.width * room + 10);
        box.height = Math.max(box.height, e.height * room + 10);
        e.x = box.x + (box.width - e.width) / 2;
        e.y = box.y + (box.height - e.height) / 2;
      }
      const next = elements.map((e) => {
        const edited = restoredById.get(e.id);
        return edited ? byAssistant({ ...edited, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }) : e;
      });
      for (const op of checked) if (op.op === "add") {
        const anchor = allowed.get(op.after);
        // A circumscribed circle also bounds rotated shapes, unlike x + width.
        const x = Math.max(...next.filter((e) => !e.isDeleted).map((e) => e.x + (e.width ?? 0) / 2 + Math.hypot(e.width ?? 0, e.height ?? 0) / 2)) + 80;
        const made = loaded.convertToExcalidrawElements([{ type: "text", text: op.text, x, y: anchor.y, fontSize: 20 }]);
        next.push(...made.map(byAssistant));
      }
      if (checked.length) api.updateScene({ elements: next, captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
    },

    /** Text in the middle of the view, selected, as one undo step. */
    insertNote(text) {
      const [note] = loaded.convertToExcalidrawElements([{ type: "text", text, fontSize: 20, ...freeSpot(400, 200) }]);
      api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), byAssistant(note)], captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
      api.setViewport({ target: note, fit: "scale-down", animation: { duration: 300 } });
    },

    /** An outline as slides: one frame each with its title and bullets, after the last slide. One undo step. */
    async insertSlides(outline) {
      const written = JSON.stringify(outline);
      const measures = new Map();
      for (const slide of outline) {
        const { font } = themeOf(slide.theme);
        if (!measures.has(font)) measures.set(font, await measurer(FAMILIES[font], written));
      }
      const measureOf = (slide) => measures.get(themeOf(slide.theme).font);
      const pages = outline.flatMap((slide) => paginate(slide, measureOf(slide)));
      const elements = api.getSceneElementsIncludingDeleted();
      const last = slidesOf(elements).at(-1);
      const frame = last && elements.find((e) => e.id === last.id);
      const size = SLIDE;
      const spot = frame ? { x: frame.x + frame.width + 80, y: frame.y } : freeSpot(size.width, size.height);
      let { x } = spot;
      const { y } = spot;
      const skeleton = [];
      pages.forEach((slide, i) => {
        const key = `slide${Date.now().toString(36)}-${i}`; // ids are kept, so a second deck must not repeat the first
        const inside = layoutSlide(slide, { x, y, key, measure: measureOf(slide) });
        skeleton.push(...inside, { type: "frame", name: slide.name, children: inside.map((e) => e.id), x, y, ...size });
        x += size.width + 80;
      });
      const made = loaded.convertToExcalidrawElements(skeleton, { regenerateIds: false });
      let at = 0; // the frames come out in the pages' order
      for (const e of made) if (e.type === "frame") {
        // Excalidraw sizes a frame round its children as given, before a centred text moves left: set it back.
        Object.assign(e, { x: spot.x + at * (size.width + 80), y, ...size });
        const { notes } = pages[at++];
        if (notes) e.customData = { ...e.customData, notes };
      }
      for (const e of made) e.customData = byAssistant(e).customData;
      api.updateScene({ elements: [...elements, ...made], captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
      api.setViewport({ target: made.filter((e) => e.type === "frame"), fit: "scale-down", animation: { duration: 300 } });
    },

    /** A new empty slide: a 16:9 frame after the last one, or in the middle of the view when there is none. */
    addSlide(name) {
      const elements = api.getSceneElementsIncludingDeleted();
      const last = slidesOf(elements).at(-1);
      const frames = last && elements.find((e) => e.id === last.id);
      const { width, height, zoom, scrollX, scrollY } = api.getAppState();
      const size = frames ? { width: frames.width, height: frames.height } : { width: 960, height: 540 };
      const at = frames
        ? { x: frames.x + frames.width + 80, y: frames.y }
        : { x: width / 2 / zoom.value - scrollX - size.width / 2, y: height / 2 / zoom.value - scrollY - size.height / 2 };
      const [frame] = loaded.convertToExcalidrawElements([{ type: "frame", name, children: [], ...at, ...size }]);
      api.updateScene({ elements: [...elements, frame], captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
      api.setViewport({ target: frame, fit: "contain", animation: { duration: 300 } });
      return frame.id;
    },

    /** Speaker notes: kept in the frame itself, so they save and travel with the drawing. */
    setSlideNotes(id, notes) {
      api?.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === id
        ? { ...e, customData: { ...e.customData, notes }, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }
        : e)) });
    },

    renameSlide(id, name) {
      api?.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === id
        ? { ...e, name: name || null, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }
        : e)), captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
    },

    /** Moves a slide `by` places (earlier when negative), the ones between shifting up; one undo step. */
    moveSlide(id, by) {
      if (!api) return;
      let elements = api.getSceneElementsIncludingDeleted();
      for (let step = 0; step < Math.abs(by); step++) elements = moveSlide(elements, id, Math.sign(by));
      api.updateScene({ elements, captureUpdate: loaded.CaptureUpdateAction.IMMEDIATELY });
    },

    /** Where a slide is on the page now, or null. */
    slideBox(id) {
      const frame = api?.getSceneElements().find((e) => e.id === id);
      if (!frame) return null;
      const { zoom, scrollX, scrollY, offsetLeft, offsetTop } = api.getAppState();
      return { x: (frame.x + scrollX) * zoom.value + offsetLeft, y: (frame.y + scrollY) * zoom.value + offsetTop, width: frame.width * zoom.value, height: frame.height * zoom.value };
    },

    /** Brings a slide to fill the screen. */
    showSlide(id, { animate = true } = {}) {
      const frame = api?.getSceneElements().find((e) => e.id === id);
      if (frame) api.setViewport({ target: frame, fit: "contain", animation: animate ? { duration: 300 } : false });
    },

    /** Presenting: read-only, without the editor's own controls or the frames' names and outlines; the old look returns after. */
    setPresenting(on) {
      if (!api || (!on && !before)) return;
      if (on) {
        const { frameRendering, viewModeEnabled, zenModeEnabled } = api.getAppState();
        before = { frameRendering, viewModeEnabled, zenModeEnabled };
      }
      api.updateScene({ appState: on
        ? { viewModeEnabled: true, zenModeEnabled: true, frameRendering: { ...before.frameRendering, name: false, outline: false } }
        : { viewModeEnabled: before.viewModeEnabled, zenModeEnabled: before.zenModeEnabled, frameRendering: before.frameRendering } });
    },

    renderSlide,

    /** Every slide on a page of a PDF, as bytes. */
    async slidesPdf() {
      return buildPdf(await slidePictures());
    },

    /** Every slide, with its notes, in a PowerPoint file. */
    async slidesPptx() {
      return buildPptx(await slidePictures());
    },

    /** The side panel: shows one of the tabs added above, closes, and says which one is open (null when closed). */
    openSidebar: (tab) => api?.toggleSidebar({ name: "default", tab, force: true }),
    closeSidebar: () => api?.toggleSidebar({ name: "default", force: false }),
    sidebarTab: () => (view?.openSidebar?.name === "default" ? view.openSidebar.tab ?? null : null),

    /** Redraws the open drawing's controls in the language now picked; the drawing itself is untouched. */
    redraw: () => api && render(),

    /** The shapes of a ".excalidrawlib" file. */
    async parseLibrary(json) {
      loaded = await libraries;
      return loaded.loadLibraryFromBlob(new Blob([json], { type: "application/json" }), "published");
    },

    /** Calls `run` whenever the canvas may have moved under what is drawn over it. */
    watchView: (run) => (viewListener = run),

    /** Where a point of the drawing is on the page, or null when no drawing is shown. */
    toScreen: ({ x, y }) => view && { x: (x + view.scrollX) * view.zoom.value + view.offsetLeft, y: (y + view.scrollY) * view.zoom.value + view.offsetTop },

    /** The point of the drawing under a point of the page. */
    toScene: (x, y) => view && { x: (x - view.offsetLeft) / view.zoom.value - view.scrollX, y: (y - view.offsetTop) / view.zoom.value - view.scrollY },

    /** Brings a point of the drawing to the middle of the screen. */
    focusOn: ({ x, y }) => view && api?.updateScene({ appState: { scrollX: view.width / 2 / view.zoom.value - x, scrollY: view.height / 2 / view.zoom.value - y } }),

    /** Shows a newer version of the open drawing, keeping where the user is looking. */
    refresh(scene) {
      api?.addFiles(Object.values(scene.files ?? {}));
      api?.updateScene({ elements: scene.elements, appState: { viewBackgroundColor: scene.appState.viewBackgroundColor } });
    },

    // Drawing together (src/app/live.js). Deleted elements are included: a deletion has to travel.
    liveElements: () => api?.getSceneElementsIncludingDeleted() ?? [],

    /** Merges others' elements into the drawing; they stay out of the local undo history. */
    applyRemote(elements) {
      if (!api) return;
      const { reconcileElements, restoreElements, CaptureUpdateAction } = loaded;
      const merged = reconcileElements(api.getSceneElementsIncludingDeleted(), restoreElements(elements, null), api.getAppState());
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
    },

    setCollaborators: (collaborators) => api?.updateScene({ collaborators }),
    files: () => api?.getFiles() ?? {},
    addFiles: (files) => api?.addFiles(files),
    // The part of the drawing on screen, so a follower sees it whatever the size of their own screen.
    viewport: () => view && { x: -view.scrollX, y: -view.scrollY, width: view.width / view.zoom.value, height: view.height / view.zoom.value },
    showViewport({ x, y, width, height }) {
      if (!view) return;
      const zoom = Math.min(30, Math.max(0.1, Math.min(view.width / width, view.height / height)));
      api?.updateScene({ appState: { scrollX: view.width / 2 / zoom - (x + width / 2), scrollY: view.height / 2 / zoom - (y + height / 2), zoom: { value: zoom } } });
    },

    /** Shows `items` in the open editor's library. */
    setLibrary: (items) => api?.updateLibrary({ libraryItems: items }),

    unmount() {
      editScene = null;
      lastEditScope = null;
      api = null;
      view = null;
      root?.render(null);
    },

    get mounted() {
      return api !== null;
    },

    serialize: () => loaded.serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local"),

    emptyDrawing: async () => (await libraries).serializeAsJSON([], {}, {}, "local"),

    // A drawing as a picture file of its own, unlike the preview: its fonts inside, its background painted.
    async exportPicture(json, type) {
      const scene = await parse(json);
      const elements = scene.elements.filter((el) => !el.isDeleted);
      if (!elements.length) throw new UserError("error.emptyExport");
      const config = { padding: 8, canvasBackgroundColor: scene.appState.viewBackgroundColor, ...(type === "png" && { scale: 2 }) }; // sharper than the screen
      const picture = await loaded.exportScene({ type, data: { elements, appState: scene.appState, files: scene.files }, config });
      if (type === "png") return picture;
      picture.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      return new Blob([new XMLSerializer().serializeToString(picture)], { type: "image/svg+xml" });
    },

    // An SVG preview of a drawing's content, or null when it has nothing visible.
    async renderPreview(json) {
      const scene = await parse(json);
      const elements = scene.elements.filter((el) => !el.isDeleted);
      if (!elements.length) return null;
      return loaded.exportScene({
        type: "svg",
        data: { elements, appState: scene.appState, files: scene.files },
        config: { canvasBackgroundColor: false, padding: 8, skipInliningFonts: true }, // the page already loads the editor's fonts
      });
    },
  };
}
