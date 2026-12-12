// The home screen: folder sidebar, drawings grid with previews, search, and the item menu.
import { $, runBusy, svgIcon } from "./dom.js";
import { enhanceSelect } from "./select.js";
import { isInside, baseName, folderOf, drawingName } from "../domain/paths.js";
import { folderColor, matchesSearch } from "../domain/listing.js";
import { relativeTime, groupByRecency } from "../domain/time.js";
import { t, plural, uiLanguage } from "./i18n.js";
import { navigateToDrawing } from "./address.js";

const FOLDER_ICON = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const MORE_ICON = "M5 12h.01M12 12h.01M19 12h.01";
const PEOPLE_ICON = "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 14c2 .6 3 2.500 3 5";
const COMMENT_ICON = "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z";
const PIN_ICON = "M9 4h6l-1 6 3 3H7l3-3zM12 13v7";
const GROUP_LABELS = { pinned: "home.pinned", today: "home.today", week: "home.thisWeek", earlier: "home.earlier" };

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/workspace.js").createWorkspace>} deps.workspace
 * @param {(sha: string) => Promise<SVGSVGElement | null>} deps.renderPreview   preview of one stored version
 * @param {ReturnType<import("./dialog.js").createDialog>} deps.dialog   the prompts for new, rename, delete
 * @param {(path: string) => void} deps.showHistory   the versions of a drawing
 * @param {(path: string) => Promise<number>} [deps.openThreads]   open comment threads of a drawing; 0 without a request when it takes no comments
 * @returns {{ render: () => void, countComments: () => void }}   render: redraws the sidebar and the grid from the workspace
 */
export function createHome({ enhance = enhanceSelect, importFiles = async () => {}, workspace, renderPreview, dialog, showHistory, showShare, showMembers, isSharedFolder = () => false, openThreads = async () => 0, prefs = { isPinned: () => false, setPinned() {}, sort: () => "recent", setSort() {} }, startPresentation = () => {}, onError = console.error }) {
  const { askNewDrawing, askNewFolder, askRename, askDuplicate, askDelete } = dialog;
  let menuItem = null; // { kind: "drawing" | "folder", path } the menu was opened for
  const thumbnails = new Map(); // blob sha -> Promise<SVGSVGElement | null>; a blob never changes, so neither does its preview

  const openCounts = new Map(); // drawing path -> its open comment threads, as last counted
  const badges = new Map(); // drawing path -> the badge on its card, for the cards shown
  let counting = 0; // the latest count asked, so an older answer never overwrites it

  $("allDrawings").addEventListener("click", () => selectFolder(""));
  $("search").addEventListener("input", render);
  $("newDrawing").addEventListener("click", askNewDrawing);
  $("sortSelect").replaceChildren(...[["recent", "home.sortRecent"], ["name", "home.sortName"]].map(([value, key]) => Object.assign(document.createElement("option"), { value, textContent: t(key) })));
  $("sortSelect").value = prefs.sort();
  enhance($("sortSelect"));
  $("sortSelect").addEventListener("change", () => {
    prefs.setSort($("sortSelect").value);
    render();
  });
  $("importDrawing").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", () => runBusy($("importDrawing"), t("home.importing"), async () => {
    const files = [...$("importFile").files];
    $("importFile").value = "";
    try {
      await importFiles(await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() }))), workspace.selectedFolder);
    } catch (err) {
      onError(err);
    }
  }));
  $("newFolder").addEventListener("click", askNewFolder);
  $("itemRename").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    askRename(menuItem);
  });
  $("itemDuplicate").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    askDuplicate(menuItem);
  });
  $("itemPin").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    prefs.setPinned(menuItem.path, !prefs.isPinned(menuItem.path));
    render();
  });
  $("itemPresent").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    startPresentation(menuItem.path);
  });
  $("itemExportPng").addEventListener("click", () => exportPicture(menuItem.path, "png"));
  $("itemExportSvg").addEventListener("click", () => exportPicture(menuItem.path, "svg"));
  $("itemShare").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    if (menuItem.kind === "folder") showMembers(menuItem.path);
    else showShare(menuItem.path);
  });
  $("itemHistory").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    showHistory(menuItem.path);
  });
  $("itemDelete").addEventListener("click", () => {
    $("itemMenu").hidePopover();
    askDelete(menuItem);
  });
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest("input, select, textarea, [contenteditable]");
    if (e.key === "/" && !typing && !$("home").hidden) {
      e.preventDefault();
      $("search").focus();
    }
  });

  // ---------- sidebar ----------

  function moreButton(label, item) {
    const button = document.createElement("button");
    button.className = "icon-button more";
    button.setAttribute("aria-label", label);
    button.append(svgIcon(MORE_ICON, { fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round" }));
    button.addEventListener("click", () => openItemMenu(button, item));
    return button;
  }

  function renderSidebar(drawingCount) {
    const selectedFolder = workspace.selectedFolder;
    $("allCount").textContent = drawingCount;
    if (selectedFolder) $("allDrawings").removeAttribute("aria-current");
    else $("allDrawings").setAttribute("aria-current", "page");
    const rows = workspace.folders().map((folder) => {
      const open = document.createElement("button");
      open.className = "nav-item";
      open.style.paddingLeft = `${10 + folder.depth * 16}px`;
      open.style.setProperty("--folder", folderColor(folder.name));
      if (folder.path === selectedFolder) open.setAttribute("aria-current", "page");
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = folder.name;
      if (folder.depth) label.dataset.parent = folderOf(folder.path).replaceAll("/", " / "); // shown before the name on phone chips (home.css)
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = folder.count;
      open.append(svgIcon(FOLDER_ICON, { class: "folder-icon" }), label, count);
      if (isSharedFolder(folder.path)) {
        count.before(svgIcon(PEOPLE_ICON, { class: "shared-mark", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }));
        open.title = t("home.sharedFolder", { name: folder.name });
      }
      open.addEventListener("click", () => selectFolder(folder.path));
      const row = document.createElement("li");
      row.className = "folder-row";
      row.append(open, moreButton(t("home.folderActions", { name: folder.name }), { kind: "folder", path: folder.path }));
      return row;
    });
    $("folders").replaceChildren(...rows);
  }

  function selectFolder(path) {
    workspace.selectFolder(path);
    render();
  }

  // ---------- drawings grid ----------

  function render() {
    thumbnailObserver.disconnect(); // the cards are rebuilt below; drop the ones being replaced
    badges.clear();
    const selectedFolder = workspace.selectedFolder;
    const drawings = workspace.visibleDrawings();
    renderSidebar(drawings.length);
    const query = $("search").value;
    const shown = drawings.filter((d) => (!selectedFolder || isInside(d.folder, selectedFolder)) && matchesSearch(d, query));
    $("viewTitle").textContent = selectedFolder ? baseName(selectedFolder) : t("home.all");
    $("drawingCount").textContent = plural("count.drawings", shown.length);
    const now = new Date();
    const pinned = shown.filter((d) => prefs.isPinned(d.path));
    const rest = shown.filter((d) => !prefs.isPinned(d.path)); // a pinned drawing shows once, at the top
    const byName = prefs.sort() === "name";
    $("sortSelect").value = prefs.sort(); // loaded after the screen was first drawn
    const sorted = byName ? [{ key: "all", drawings: [...rest].sort((a, b) => a.name.localeCompare(b.name, uiLanguage())) }] : groupByRecency(rest, now);
    const groups = [...(pinned.length ? [{ key: "pinned", drawings: pinned }] : []), ...sorted].map(({ key, drawings: list }) => {
      const heading = document.createElement("h2");
      heading.textContent = key === "all" ? "" : t(GROUP_LABELS[key]);
      heading.hidden = key === "all";
      const grid = document.createElement("div");
      grid.className = "grid";
      grid.append(...list.map((d) => drawingCard(d, now)));
      const section = document.createElement("section");
      section.className = "group";
      section.append(heading, grid);
      return section;
    });
    $("drawings").replaceChildren(...(groups.length ? groups : [emptyState(query.trim())]));
  }

  function emptyState(query) {
    const message = document.createElement("p");
    message.textContent = query ? t("home.noMatch", { query })
      : t(workspace.selectedFolder ? "home.emptyFolder" : "home.noDrawings");
    const box = document.createElement("div");
    box.className = "empty";
    box.append(message);
    if (!query) {
      const create = document.createElement("button");
      create.className = "primary";
      create.textContent = t("home.newDrawing");
      create.addEventListener("click", askNewDrawing);
      box.append(create);
    }
    return box;
  }

  function drawingCard(drawing, now) {
    const thumb = document.createElement("div");
    thumb.className = "thumb";
    thumb.dataset.sha = drawing.sha;
    thumb.setAttribute("aria-hidden", "true"); // the drawing's own text would garble the card's name
    thumbnailObserver.observe(thumb);
    const name = document.createElement("span");
    name.className = "card-name";
    name.textContent = drawing.name;
    const meta = document.createElement("span");
    meta.className = "card-meta";
    const folder = drawing.folder === workspace.selectedFolder ? "" : drawing.folder;
    meta.textContent = [folder, relativeTime(drawing.modified, now, uiLanguage())].filter(Boolean).join(" · ");
    const open = document.createElement("button");
    open.className = "open";
    const badge = document.createElement("span");
    badge.className = "comment-badge";
    badge.setAttribute("role", "img");
    badges.set(drawing.path, badge);
    showBadge(badge, openCounts.get(drawing.path) ?? 0);
    const pin = prefs.isPinned(drawing.path) ? [Object.assign(svgIcon(PIN_ICON, { class: "pin-mark", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linejoin": "round" }), { title: t("home.pinned") })] : [];
    open.append(thumb, ...pin, name, meta, badge);
    open.addEventListener("click", () => navigateToDrawing(drawing.path));
    const card = document.createElement("article");
    card.className = "card";
    if (prefs.isPinned(drawing.path)) card.className = "card pinned";
    card.append(open, moreButton(t("home.drawingActions", { name: drawing.name }), { kind: "drawing", path: drawing.path }));
    return card;
  }

  // ---------- open comments ----------

  function showBadge(badge, n) {
    badge.hidden = !n;
    if (!n) return;
    const label = plural("home.openComments", n);
    badge.setAttribute("aria-label", label);
    badge.title = label;
    badge.replaceChildren(svgIcon(COMMENT_ICON, { fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linejoin": "round" }), String(n));
  }

  /** Counts the open comments of the shared drawings, once the grid shows. A failure costs only its badge. */
  function countComments() {
    const asked = ++counting;
    for (const { path } of workspace.visibleDrawings()) {
      openThreads(path).then((n) => {
        if (asked !== counting) return;
        openCounts.set(path, n);
        const badge = badges.get(path);
        if (badge) showBadge(badge, n);
      }, (err) => console.error(err));
    }
  }

  // ---------- thumbnails ----------

  function fillThumbnail(box) {
    const sha = box.dataset.sha;
    if (!thumbnails.has(sha)) thumbnails.set(sha, renderPreview(sha));
    thumbnails.get(sha).then(
      (svg) => box.replaceChildren(svg ? svg.cloneNode(true) : t("home.thumbEmpty")),
      (err) => {
        console.error(err);
        thumbnails.delete(sha); // retried on the next render
        box.textContent = t("home.thumbUnavailable");
      },
    );
  }

  // Only previews cards near the screen: each one costs a storage request.
  const thumbnailObserver = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      thumbnailObserver.unobserve(target);
      fillThumbnail(target);
    }
  }, { rootMargin: "200px" });

  // ---------- quick export ----------

  // A picture of the drawing as stored, without opening it: the card's own preview, at full size.
  async function exportPicture(path, kind) {
    $("itemMenu").hidePopover();
    try {
      const svg = (await renderPreview(workspace.drawingEntry(path).sha)).cloneNode(true);
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const text = new XMLSerializer().serializeToString(svg);
      const name = drawingName(path);
      if (kind === "svg") return save(new Blob([text], { type: "image/svg+xml" }), `${name}.svg`);
      const image = new Image();
      const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
      await new Promise((resolve, reject) => Object.assign(image, { onload: resolve, onerror: reject, src: url }));
      const scale = 2; // sharper than the screen
      const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth * scale, height: image.naturalHeight * scale });
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => save(blob, `${name}.png`));
    } catch (err) {
      onError(err);
    }
  }

  function save(blob, filename) {
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }

  // ---------- item menu ----------

  function openItemMenu(button, item) {
    menuItem = item;
    $("itemHistory").hidden = item.kind !== "drawing";
    for (const id of ["itemPin", "itemPresent", "itemExportPng", "itemExportSvg"]) $(id).hidden = item.kind !== "drawing";
    $("itemPin").querySelector("span").textContent = t(prefs.isPinned(item.path) ? "menu.unpin" : "menu.pin");
    $("itemDuplicate").hidden = item.kind !== "drawing";
    $("itemShare").querySelector("span").textContent = t(item.kind === "folder" ? "menu.shareFolder" : "menu.share");
    const menu = $("itemMenu");
    menu.showPopover();
    const rect = button.getBoundingClientRect();
    menu.style.top = `${Math.min(rect.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
    menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
  }

  return { render, countComments };
}
