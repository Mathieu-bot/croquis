// The presentation tab of the side panel (the slides of the open drawing), and the full-screen show.
import { $, runBusy, svgIcon } from "./dom.js";
import { describeError } from "./shell.js";
import { t } from "./i18n.js";

const REFRESH = 1500; // how often the list follows the drawing while its tab is open
const SWIPE = 50; // pixels
const AWAKE = 2500; // how long the controls stay visible after the pointer moved
const PLAY = "M8 5l11 7-11 7z";

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/presentation.js").createPresentation>} deps.presentation
 * @param {import("../ports/editor.js").Editor} deps.editor
 * @param {{ available: boolean, open: () => Promise<{ room: string, token: string, key: string }>, host: Function, address: (link: object) => string, qr: (text: string) => Promise<SVGElement>, copy: (text: string) => HTMLElement }} [deps.phone]   the phone remote: absent when there is no relay
 */
export function createPresentationPanel({ presentation, editor, phone, onSlide = () => {}, laser = () => false, onStop = () => {}, readOnly = false }) {
  const pictures = new Map(); // slide id → { version, svg }
  let shown = ""; // what the list on screen is made from
  let sleep = 0;
  let remote = null; // the phone remote, while one is open
  let dragged = null; // the slide being dragged to another place: { id, index }

  const nameOf = (slide) => slide.name ?? t("slides.default", { number: slide.number });
  const inTab = () => $("presentBody").parentElement?.id !== "shelf"; // parked in the shelf when its tab is not on screen

  async function draw(box, slide) { // one picture per version of a slide
    let picture = pictures.get(slide.id);
    if (picture?.version !== slide.version) {
      try {
        picture = { version: slide.version, svg: await editor.renderSlide(slide.id, { width: 480 }) };
      } catch (err) {
        shown = ""; // the next tick tries again
        return console.error(err);
      }
      pictures.set(slide.id, picture);
    }
    box.replaceChildren(picture.svg.cloneNode(true));
  }

  const action = (className, key, path, run) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `icon-button ${className}`;
    button.title = t(key);
    button.setAttribute("aria-label", t(key));
    button.append(svgIcon(path, { fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }));
    button.addEventListener("click", run);
    return button;
  };

  function move(slide, by, className) {
    editor.moveSlide(slide.id, by);
    renderList();
    $("slideList").querySelector(`[data-slide="${slide.id}"] .${className}`)?.focus(); // the list was drawn again
  }

  function card(slide, index, all) {
    const item = document.createElement("li");
    item.className = "slide-card";
    item.dataset.slide = slide.id;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "slide";
    open.setAttribute("aria-label", t("slides.show", { number: slide.number }));
    const thumb = document.createElement("span");
    thumb.className = "thumb";
    const number = document.createElement("span");
    number.className = "slide-number";
    number.textContent = String(slide.number);
    open.append(thumb, number);
    open.addEventListener("click", () => editor.showSlide(slide.id));
    open.draggable = !readOnly; // by its picture, so that the text fields below can still be selected
    if (!readOnly) {
      open.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", String(index));
        e.dataTransfer.effectAllowed = "move";
        dragged = { id: slide.id, index };
      });
      open.addEventListener("dragend", () => (dragged = null));
      item.addEventListener("dragover", (e) => {
        if (!dragged || dragged.id === slide.id) return;
        e.preventDefault();
        item.dataset.drop = dragged.index < index ? "after" : "before";
      });
      item.addEventListener("dragleave", () => delete item.dataset.drop);
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation(); // the editor would try to open what is dropped
        delete item.dataset.drop;
        if (!dragged) return;
        const { id, index: from } = dragged;
        dragged = null;
        editor.moveSlide(id, index - from);
        renderList();
      });
    }
    const name = document.createElement("input");
    name.className = "slide-name";
    name.value = slide.name ?? "";
    name.placeholder = t("slides.default", { number: slide.number });
    name.maxLength = 100;
    name.readOnly = readOnly;
    name.setAttribute("aria-label", t("slides.name"));
    name.addEventListener("blur", () => name.value.trim() !== (slide.name ?? "") && editor.renameSlide(slide.id, name.value.trim()));
    const up = action("slide-up", "slides.moveUp", "M6 15l6-6 6 6", () => move(slide, -1, "slide-up"));
    up.disabled = index === 0;
    up.hidden = readOnly;
    const down = action("slide-down", "slides.moveDown", "M6 9l6 6 6-6", () => move(slide, 1, "slide-down"));
    down.disabled = index === all.length - 1;
    down.hidden = readOnly;
    const row = document.createElement("div");
    row.className = "slide-row";
    row.append(name, up, down, action("slide-play", "slides.fromHere", PLAY, () => start(index)));
    const notes = document.createElement("textarea");
    notes.className = "slide-notes";
    notes.rows = 2;
    notes.value = slide.notes;
    notes.placeholder = t("slides.notesHint");
    notes.readOnly = readOnly;
    notes.setAttribute("aria-label", t("slides.notes"));
    let kept = slide.notes;
    let pause = 0;
    const keep = () => {
      clearTimeout(pause);
      if (notes.value === kept) return;
      kept = notes.value;
      editor.setSlideNotes(slide.id, kept);
      remote?.changed(); // the phone reads it as it is written
    };
    notes.addEventListener("input", () => {
      clearTimeout(pause);
      pause = setTimeout(keep, 500);
    });
    notes.addEventListener("blur", keep);
    item.append(open, row, notes);
    return { item, thumb };
  }

  async function renderList() {
    const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) && $("slideList").contains(document.activeElement);
    if (typing) return; // not under someone typing a name or a note
    const slides = editor.slides();
    $("slideEmpty").hidden = slides.length > 0;
    $("slideActions").hidden = slides.length === 0;
    $("slideCreate").hidden = readOnly;
    $("slideMore").disabled = slides.length === 0; // kept in place, so that "Create slide" does not move
    const signature = JSON.stringify(slides.map((s) => [s.id, s.name, s.version, s.notes]));
    if (signature === shown) return;
    shown = signature;
    for (const id of pictures.keys()) if (!slides.some((s) => s.id === id)) pictures.delete(id); // gone slides
    const cards = slides.map(card);
    $("slideList").replaceChildren(...cards.map((c) => c.item));
    for (const [i, { thumb }] of cards.entries()) { // one after the other: a big drawing is not asked for everything at once
      if (shown !== signature) return;
      await draw(thumb, slides[i]);
    }
  }

  $("presentBody").addEventListener("wheel", (e) => e.stopPropagation()); // over a field, the editor would pan the drawing
  setInterval(() => {
    if (inTab()) renderList();
    remote?.changed(); // slides and notes change with the panel closed too
  }, REFRESH);

  function showCount() {
    const { number, count } = presentation.position();
    $("presentCount").textContent = `${number} / ${count}`;
    if (presentation.active) onSlide(number - 1);
    remote?.changed();
  }

  function wake() {
    $("presenter").classList.add("awake");
    clearTimeout(sleep);
    sleep = setTimeout(() => $("presenter").classList.remove("awake"), AWAKE);
  }

  // The mask follows the slide, through the move from one to the next and a change of window.
  function frameSlide() {
    if (!presentation.active) return;
    const box = editor.slideBox?.(presentation.current().id);
    if (box) {
      const page = $("presenter").getBoundingClientRect();
      Object.assign($("presentMask").style, { left: `${box.x - page.left}px`, top: `${box.y - page.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    }
    globalThis.requestAnimationFrame?.(frameSlide);
  }
  globalThis.addEventListener?.("resize", () => presentation.active && editor.showSlide(presentation.current().id, { animate: false }));

  function start(from = 0) {
    if (!presentation.start(from)) return false;
    editor.closeSidebar();
    $("editorView").dataset.presenting = "";
    $("presenter").hidden = false;
    showCount();
    wake();
    frameSlide();
    $("editorView").requestFullscreen?.()?.catch(() => {}); // refused: it still presents, in the window
    return true;
  }

  function stop() {
    if (!presentation.active) return;
    presentation.stop();
    onStop();
    delete $("editorView").dataset.presenting;
    $("presenter").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    remote?.changed();
  }

  const go = (move) => () => {
    move();
    showCount();
    wake();
  };
  const next = go(presentation.next);
  const previous = go(presentation.previous);
  const KEYS = { ArrowRight: next, ArrowDown: next, PageDown: next, " ": next, Enter: next, ArrowLeft: previous, ArrowUp: previous, PageUp: previous, Backspace: previous, Home: go(presentation.first), End: go(presentation.last), Escape: stop };
  document.addEventListener("keydown", (e) => {
    const run = presentation.active && KEYS[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation(); // the editor would act on it as well
    run();
  }, true);
  document.addEventListener("fullscreenchange", () => document.fullscreenElement || stop());

  let pressedAt = null;
  $("presentCatcher").addEventListener("pointerdown", (e) => (pressedAt = e.clientX));
  $("presentCatcher").addEventListener("pointerup", (e) => {
    if (laser()) return;
    const moved = e.clientX - (pressedAt ?? e.clientX);
    if (Math.abs(moved) > SWIPE) (moved < 0 ? next : previous)();
    else (e.clientX < window.innerWidth / 3 ? previous : next)(); // the left third goes back, the rest forward
  });
  $("presenter").addEventListener("pointermove", wake);
  $("presentPrev").addEventListener("click", previous);
  $("presentNext").addEventListener("click", next);
  $("presentExit").addEventListener("click", stop);
  $("presentStart").addEventListener("click", () => start(0));

  $("slideCreate").hidden = readOnly;
  if (!readOnly) $("slideCreate").addEventListener("click", () => {
    $("slideError").textContent = "";
    try {
      editor.addSlide(t("slides.default", { number: editor.slides().length + 1 }));
      renderList();
    } catch (err) {
      console.error(err);
      $("slideError").textContent = describeError(err);
    }
  });
  $("slideMore").addEventListener("click", () => {
    const menu = $("slideMenu");
    menu.showPopover();
    const rect = $("slideMore").getBoundingClientRect();
    menu.style.top = `${Math.min(rect.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
    menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
  });

  // A file of the slides, made in the page and saved by the browser.
  const download = (button, make, extension, type) => button.addEventListener("click", () => runBusy(button, t("slides.fileBusy"), async () => {
    $("slideError").textContent = "";
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([await make()], { type }));
      link.download = `${$("drawingName").textContent || "Skizz"}.${extension}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      console.error(err);
      $("slideError").textContent = describeError(err);
    } finally {
      $("slideMenu").hidePopover();
    }
  }));
  download($("presentPdf"), () => editor.slidesPdf(), "pdf", "application/pdf");
  download($("presentPptx"), () => editor.slidesPptx(), "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation");

  // The phone remote: a room and a key made here, shown as a code; only the listed commands move the show.
  const state = () => {
    const slide = presentation.current();
    const { number, count } = presentation.position();
    if (presentation.active) return { active: true, number, count, name: nameOf(slide), notes: slide.notes ?? "" };
    const slides = editor.slides(); // before the show, the phone has the first slide's notes to read over
    return { active: false, number: 0, count: slides.length, name: slides[0] ? nameOf(slides[0]) : "", notes: slides[0]?.notes ?? "" };
  };
  function closeRemote() {
    remote?.close();
    remote = null;
    $("remoteBox").hidden = true;
    $("remoteOpen").hidden = !phone?.available;
  }
  if (phone?.available) {
    $("remoteOpen").hidden = false;
    $("remoteOpen").addEventListener("click", () => runBusy($("remoteOpen"), t("slides.fileBusy"), async () => {
      $("slideError").textContent = "";
      try {
        const link = await phone.open();
        const address = phone.address(link);
        remote = phone.host({ ...link, state, control: { next, previous, first: go(presentation.first), last: go(presentation.last), start: () => start(0), stop } });
        $("remoteLink").value = address;
        $("remoteCopy").replaceChildren(phone.copy(address));
        $("remoteQr").replaceChildren(await phone.qr(address));
        $("remoteBox").hidden = false;
        $("remoteOpen").hidden = true;
        $("slideMenu").hidePopover();
      } catch (err) {
        console.error(err);
        closeRemote();
        $("slideError").textContent = describeError(err);
      }
    }));
    $("remoteStop").addEventListener("click", closeRemote);
  }

  /** The drawing is left: the show ends and so does the remote. */
  function leave() {
    stop();
    closeRemote();
  }

  return { refresh: renderList, stop, leave, start };
}
