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
export function createPresentationPanel({ presentation, editor, phone }) {
  const pictures = new Map(); // slide id → { version, svg }
  let shown = ""; // what the list on screen is made from
  let sleep = 0;
  let remote = null; // the phone remote, while one is open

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

  function card(slide, index) {
    const item = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "slide";
    const thumb = document.createElement("span");
    thumb.className = "thumb";
    const name = document.createElement("span");
    name.className = "slide-name";
    name.textContent = `${slide.number}. ${nameOf(slide)}`;
    open.append(thumb, name);
    const notes = document.createElement("details");
    notes.className = "slide-notes";
    const summary = document.createElement("summary");
    summary.textContent = t("slides.notes");
    const field = document.createElement("textarea");
    field.rows = 3;
    field.value = slide.notes;
    field.placeholder = t("slides.notesHint");
    notes.open = slide.notes !== "";
    field.addEventListener("blur", () => field.value !== slide.notes && editor.setSlideNotes(slide.id, field.value));
    notes.append(summary, field);
    open.addEventListener("click", () => editor.showSlide(slide.id));
    const play = document.createElement("button");
    play.type = "button";
    play.className = "icon-button slide-play";
    play.title = t("slides.fromHere");
    play.setAttribute("aria-label", t("slides.fromHere"));
    play.append(svgIcon(PLAY, { fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linejoin": "round" }));
    play.addEventListener("click", () => start(index));
    item.append(open, play, notes);
    return { item, thumb };
  }

  async function renderList() {
    if ($("slideList").contains(document.activeElement)) return; // not under someone typing a note
    const slides = editor.slides();
    $("slideEmpty").hidden = slides.length > 0;
    $("slideActions").hidden = slides.length === 0;
    $("slideMore").hidden = slides.length === 0;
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

  setInterval(() => {
    if (inTab()) renderList();
    remote?.changed(); // slides and notes change with the panel closed too
  }, REFRESH);

  function showCount() {
    const { number, count } = presentation.position();
    $("presentCount").textContent = `${number} / ${count}`;
    remote?.changed();
  }

  function wake() {
    $("presenter").classList.add("awake");
    clearTimeout(sleep);
    sleep = setTimeout(() => $("presenter").classList.remove("awake"), AWAKE);
  }

  function start(from = 0) {
    if (!presentation.start(from)) return false;
    editor.closeSidebar();
    $("editorView").dataset.presenting = "";
    $("presenter").hidden = false;
    showCount();
    wake();
    $("editorView").requestFullscreen?.()?.catch(() => {}); // refused: it still presents, in the window
    return true;
  }

  function stop() {
    if (!presentation.active) return;
    presentation.stop();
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
    const moved = e.clientX - (pressedAt ?? e.clientX);
    if (Math.abs(moved) > SWIPE) (moved < 0 ? next : previous)();
    else (e.clientX < window.innerWidth / 3 ? previous : next)(); // the left third goes back, the rest forward
  });
  $("presenter").addEventListener("pointermove", wake);
  $("presentPrev").addEventListener("click", previous);
  $("presentNext").addEventListener("click", next);
  $("presentExit").addEventListener("click", stop);
  $("presentStart").addEventListener("click", () => start(0));

  $("slideCreate").addEventListener("click", () => {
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
