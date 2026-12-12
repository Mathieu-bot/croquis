// The comments of the open drawing: a pin per thread over the canvas, the thread beside its pin, and a
// panel listing them all. Texts are only ever set with textContent: they come from anyone holding the link.
import { $, runBusy, svgIcon } from "./dom.js";
import { describeError } from "./shell.js";
import { enhanceSelect } from "./select.js";
import { asMention, candidates, mentions, normalized, pieces } from "../domain/mentions.js";
import { REACTIONS } from "../app/comments.js";
import { guestName, paintAvatar } from "./guest.js";
import { t, plural, uiLanguage } from "./i18n.js";
import { relativeTime } from "../domain/time.js";

const POLL = 10_000;
const SEEN = "skizz-comments-seen"; // { thread id: time of the latest message read }
const EMPTY = { open: "comments.none", mine: "comments.noneMine", resolved: "comments.noneResolved" };
const ICON = { fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" };
const SEND = "M12 19V5M6 11l6-6 6 6";
const CHECK = "M5 12l5 5 9-10";
const REOPEN = "M4 12a8 8 0 1 0 3-6M4 4v4h4";
const CLOSE = "M6 6l12 12M18 6 6 18";
const TRASH = "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13";
const PINS = "skizz-pins"; // "off": the pins are hidden on this device
const LOCK = "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z";
const GAP = 18; // between a pin and the thread beside it

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function iconButton(label, path, onClick) {
  const button = element("button", "icon-button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(svgIcon(path, ICON));
  button.addEventListener("click", () => onClick(button));
  return button;
}

const authorOf = (comment) => comment.author || t("comments.anonymous");
const face = (comment) => paintAvatar(document.createElement("span"), authorOf(comment), comment.verified ? comment.author : "");

function byline(comment) {
  const head = element("div", "comment-head");
  const author = element("strong", "", authorOf(comment));
  head.append(face(comment), author);
  if (comment.verified) {
    const mark = element("span", "verified", "✓");
    mark.title = t("comments.verified");
    head.append(mark);
  }
  head.append(element("small", "", relativeTime(new Date(comment.created), new Date(), uiLanguage())));
  return head;
}

// The text with each @name set apart; the one that names the reader stands out more.
function body(text, me) {
  const paragraph = element("p");
  for (const piece of pieces(text)) {
    if (!piece.mention) paragraph.append(piece.text);
    else paragraph.append(element("span", mentions(piece.text, me) ? "mention me" : "mention", piece.text));
  }
  return paragraph;
}

const message = (comment, me) => {
  const box = element("div", "comment-message");
  box.append(byline(comment), body(comment.text, me));
  return box;
};

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/comments.js").createComments>} deps.comments
 * @param {{ openSidebar: (tab: string) => void, closeSidebar: () => void, sidebarTab: () => string | null, redraw: () => void, toScreen: (at: object) => object | null, toScene: (x: number, y: number) => object | null, focusOn: (at: object) => void, watchView: (run: () => void) => void }} deps.editor
 * @param {() => boolean} deps.signedIn
 * @param {() => string} [deps.me]   the name others write after "@" to mention the reader
 * @param {boolean} [deps.owns]   the spaces shown are this account's own (never so for a visitor): signed in, it may delete their comments
 */
export function createCommentsPanel({ comments, editor, signedIn, owns = false, me = () => guestName() }) {
  let links = []; // the spaces of the open drawing that take comments
  let generation = 0; // changes with each drawing, so a slow answer about the previous one is not taken for this one
  let startNotes = null; // the owner's way to open the private notes of this drawing, made on the first comment
  let threads = [];
  let timer = null;
  let view = "open"; // "open" | "resolved" | "mine"
  let open = null; // what the popover shows: { id, at } for a thread, { at } for a new comment

  const mayPost = (space) => space.comments === "anyone" || signedIn();
  const isPrivate = (space) => space.kind === "notes";
  // Where a new comment can go: the private notes first (made on the first comment), then each link that takes comments.
  const destinations = () => [
    ...(startNotes ? [{ label: t("comments.private"), space: () => {
      const mine = generation;
      return links.find(isPrivate) ?? startNotes().then((space) => (mine === generation && (links = [...links, space]), space));
    } }] : []),
    ...links.filter((space) => !isPrivate(space) && mayPost(space)).map((space) => ({ label: t("comments.viaLink", { mode: t(space.mode === "edit" ? "share.edit" : "share.read") }), space: () => space })),
  ];
  const target = () => destinations()[0];

  const panelOpen = () => editor.sidebarTab() === "comments";
  $("commentsButton").addEventListener("click", () => (panelOpen() ? closePanel() : openPanel()));
  $("commentAdd").addEventListener("click", () => {
    closePopover();
    $("pinCatcher").hidden = false;
    $("commentHint").textContent = t("comments.place");
  });
  $("commentPins").checked = localStorage.getItem(PINS) !== "off";
  $("commentPins").addEventListener("change", () => {
    localStorage.setItem(PINS, $("commentPins").checked ? "on" : "off");
    $("pins").hidden = !$("commentPins").checked;
  });
  $("pinCatcher").addEventListener("click", (e) => {
    stopPlacing();
    writeAt(editor.toScene(e.clientX, e.clientY));
  });
  for (const [id, shows] of [["commentsOpen", "open"], ["commentsMine", "mine"], ["commentsResolved", "resolved"]]) {
    $(id).addEventListener("click", () => {
      view = shows;
      renderList();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (!open && $("pinCatcher").hidden)) return;
    e.stopPropagation(); // the editor would deselect as well
    stopPlacing();
    closePopover();
  }, true);
  editor.watchView(placeAll);

  function stopPlacing() {
    $("pinCatcher").hidden = true;
    $("commentHint").textContent = "";
  }

  function openPanel() {
    editor.openSidebar("comments");
    refresh();
  }

  function closePanel() {
    if (panelOpen()) editor.closeSidebar();
    stopPlacing();
    closePopover();
  }

  function closePopover() {
    open = null;
    $("commentPopover").hidden = true;
    $("commentPopover").replaceChildren();
  }

  // The writing field of a new comment, or of a reply when `parentId` is given. Enter sends.
  function composer({ space, at, parentId, done }) { // `space`: a function giving the space to write in, or a promise of it
    const node = element("form", "composer");
    const text = element("textarea");
    text.placeholder = t(parentId ? "comments.reply" : "comments.write");
    text.setAttribute("aria-label", text.placeholder);
    text.maxLength = 2000;
    text.required = true;
    text.rows = 1;
    const send = element("button", "send");
    send.setAttribute("aria-label", t("comments.send"));
    send.title = t("comments.send");
    send.append(svgIcon(SEND, ICON));
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    const list = element("ul", "mention-list");
    list.hidden = true;
    list.setAttribute("role", "listbox");
    node.append(text, send, list, error);
    // Typing "@" offers the names on this drawing; arrows and Enter (or a tap) pick one.
    let offered = [];
    let chosen = 0;
    const caret = () => text.selectionStart ?? text.value.length;
    const typed = () => /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_.-]*)$/u.exec(text.value.slice(0, caret()));
    const closeList = () => (list.hidden = true, (offered = []));
    function pick(name) {
      const found = typed();
      if (!found) return closeList();
      const start = found.index + found[1].length;
      const after = text.value.slice(caret());
      text.value = `${text.value.slice(0, start)}@${asMention(name)} ${after}`;
      text.selectionStart = text.selectionEnd = start + asMention(name).length + 2;
      closeList();
      text.focus();
    }
    function offer() {
      const found = typed();
      offered = found ? candidates(threads, found[2]).slice(0, 5) : [];
      list.hidden = !offered.length;
      chosen = 0;
      list.replaceChildren(...offered.map((name, i) => {
        const item = element("li", i === chosen ? "on" : "", name);
        item.setAttribute("role", "option");
        item.addEventListener("pointerdown", (e) => (e.preventDefault(), pick(name))); // before the field loses its focus
        return item;
      }));
    }
    text.addEventListener("input", offer);
    text.addEventListener("blur", closeList);
    text.addEventListener("keydown", (e) => {
      if (offered.length) { // the names offered take the keys first
        const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (move) {
          e.preventDefault();
          chosen = (chosen + move + offered.length) % offered.length;
          [...list.children].forEach((item, i) => item.classList.toggle("on", i === chosen));
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          return pick(offered[chosen]); // a pick, not a send
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          return closeList();
        }
      }
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      node.requestSubmit();
    });
    node.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!text.value.trim()) return;
      runBusy(send, "", async () => {
        try {
          await comments.add(await space(), { text: text.value.trim(), name: signedIn() ? undefined : guestName(), at, parentId });
          text.value = "";
          error.textContent = "";
          done?.();
          await refresh();
        } catch (err) {
          console.error(err);
          error.textContent = describeError(err);
        }
      });
    });
    return node;
  }

  function showPopover(state, children) {
    open = state;
    $("commentPopover").replaceChildren(...children);
    $("commentPopover").hidden = false;
    placePopover();
    $("commentPopover").querySelector("textarea")?.focus();
  }

  function writeAt(at) {
    const head = element("header");
    head.append(element("strong", "", t("comments.new")), iconButton(t("history.close"), CLOSE, closePopover));
    const where = destinations();
    let chosen = where[0];
    const parts = [head];
    let choice = null;
    if (where.length > 1) { // private notes and a link: who sees it is asked, and said in plain words
      choice = element("select");
      choice.setAttribute("aria-label", t("comments.where"));
      choice.append(...where.map((place, i) => new Option(place.label, i)));
      choice.addEventListener("change", () => (chosen = where[Number(choice.value)]));
      parts.push(choice);
    }
    parts.push(composer({ space: () => chosen.space(), at, done: closePopover }));
    showPopover({ at }, parts);
    if (choice) {
      enhanceSelect(choice); // needs its place in the page
      placePopover();
    }
  }

  // A message of the open thread. The owner deletes it after a second click: gone for everyone, a thread with its replies.
  // The emojis on a message, each with its count (pressed when the reader's own); "+" opens the few on offer.
  function reactionsRow(comment) {
    const row = element("div", "reactions");
    const mine = (authors) => Boolean(me()) && authors.some((author) => normalized(author) === normalized(me()));
    const toggle = (emoji, on) => runBusy(row, "", async () => {
      row.setAttribute("aria-busy", "true"); // the row dims and ignores clicks until the server has answered
      try {
        await comments.react(comment.space, comment.parentId ?? comment.id, comment.id, emoji, on, signedIn() ? undefined : guestName());
        await refresh();
      } catch (err) {
        console.error(err);
        $("commentHint").textContent = describeError(err);
      } finally {
        row.removeAttribute("aria-busy");
      }
    });
    for (const { emoji, authors } of comment.reactions) {
      const chip = element("button", "chip", `${emoji} ${authors.length}`);
      chip.type = "button";
      chip.title = authors.join(", ");
      chip.setAttribute("aria-pressed", String(mine(authors)));
      if (mayPost(comment.space)) chip.addEventListener("click", () => toggle(emoji, !mine(authors)));
      row.append(chip);
    }
    if (!mayPost(comment.space)) return row;
    const more = element("button", "chip add", "☺");
    more.type = "button";
    more.title = t("comments.react");
    more.setAttribute("aria-label", t("comments.react"));
    const picker = element("span", "picker");
    picker.hidden = true;
    for (const emoji of REACTIONS) {
      const choice = element("button", "chip", emoji);
      choice.type = "button";
      choice.addEventListener("click", () => {
        picker.hidden = true;
        toggle(emoji, !mine(comment.reactions.find((r) => r.emoji === emoji)?.authors ?? []));
      });
      picker.append(choice);
    }
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", () => {
      picker.hidden = !picker.hidden;
      more.setAttribute("aria-expanded", String(!picker.hidden));
    });
    row.append(more, picker);
    return row;
  }

  function entry(comment) {
    const box = message(comment, me());
    box.append(reactionsRow(comment));
    if (!owns || !signedIn()) return box;
    const question = comment.replies.length ? plural("comments.deleteThread", comment.replies.length) : t("comments.confirmDelete");
    const button = iconButton(t("comments.delete"), TRASH, (target) => {
      if (target.dataset.armed) return runBusy(target, "", () => removeComment(comment));
      target.dataset.armed = "yes";
      target.textContent = question;
      target.title = question;
      target.setAttribute("aria-label", question);
    });
    button.className = "icon-button delete";
    box.querySelector(".comment-head").append(button);
    return box;
  }

  async function removeComment(comment) {
    try {
      await comments.remove(comment.space, comment.id);
      if (comment.id === open?.id) closePopover();
      await refresh();
    } catch (err) {
      console.error(err);
      $("commentHint").textContent = describeError(err);
    }
  }

  // The reader's inbox: threads that name them, or that they wrote in and someone else answered or reacted to.
  const writtenByMe = (c) => Boolean(me()) && normalized(c.author) === normalized(me());
  const concernsMe = (thread) => {
    const messages = [thread, ...thread.replies];
    if (messages.some((c) => !writtenByMe(c) && mentions(c.text, me()))) return true;
    return messages.some(writtenByMe) && messages.some((c) => !writtenByMe(c) || c.reactions.some((r) => r.authors.some((a) => normalized(a) !== normalized(me()))));
  };
  // What this device has read: the time of the latest message of each thread when it was last opened.
  // Others' messages, and their reactions to the reader's own.
  const newsIn = (c) => (writtenByMe(c) ? c.reactions.flatMap((r) => r.dates.filter((_, i) => normalized(r.authors[i]) !== normalized(me()))) : [c.created]);
  const latest = (thread) => Math.max(...[thread, ...thread.replies].flatMap(newsIn), 0);
  const seen = () => {
    try {
      return JSON.parse(localStorage.getItem(SEEN)) ?? {};
    } catch {
      return {};
    }
  };
  const unread = (thread) => concernsMe(thread) && latest(thread) > (seen()[thread.id] ?? 0);
  function markRead(thread) {
    if (!unread(thread)) return;
    const kept = Object.entries({ ...seen(), [thread.id]: latest(thread) }).slice(-500); // bounded on a shared device
    localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(kept)));
    renderList();
  }

  function openThread(thread) {
    markRead(thread);
    const head = element("header");
    const actions = element("div");
    if (mayPost(thread.space)) {
      actions.append(iconButton(t(thread.resolved ? "comments.reopen" : "comments.resolve"), thread.resolved ? REOPEN : CHECK, (button) => runBusy(button, "", async () => {
        try {
          await comments.resolve(thread.space, thread.id, !thread.resolved);
          closePopover();
          await refresh();
        } catch (err) {
          console.error(err);
          $("commentHint").textContent = describeError(err);
        }
      })));
    }
    actions.append(iconButton(t("history.close"), CLOSE, closePopover));
    head.append(element("strong", "", t("comments.thread")), actions);
    const messages = element("div", "messages");
    messages.append(...[thread, ...thread.replies].map(entry));
    const reply = mayPost(thread.space) && !thread.resolved ? [composer({ space: () => thread.space, parentId: thread.id })] : [];
    showPopover({ id: thread.id, at: thread.at }, [head, messages, ...reply]);
  }

  // The open thread was deleted elsewhere (by the drawing's owner): said where it stood, rather than vanishing.
  function showGone() {
    const head = element("header");
    head.append(element("strong", "", t("error.threadGone")), iconButton(t("history.close"), CLOSE, closePopover));
    showPopover({ at: open.at }, [head]);
  }

  // New replies show in the open thread without touching what is being typed there.
  function updatePopover() {
    if (!open?.id) return;
    const thread = threads.find((th) => th.id === open.id);
    if (!thread) return showGone();
    $("commentPopover").querySelector(".messages").replaceChildren(...[thread, ...thread.replies].map(entry));
    if (!document.hidden) markRead(thread); // what just arrived is on screen
  }

  // "👍 2 ❤️ 1" over a whole thread, for the side list where a card cannot hold buttons.
  function reactionSummary(messages) {
    const counts = new Map();
    for (const { reactions } of messages) for (const { emoji, authors } of reactions) counts.set(emoji, (counts.get(emoji) ?? 0) + authors.length);
    return [...counts].map(([emoji, n]) => `${emoji} ${n}`).join("  ");
  }

  function card(thread) {
    const item = element("li");
    const button = element("button", unread(thread) ? "card unread" : "card");
    button.type = "button";
    button.append(byline(thread), body(thread.text, me()));
    if (isPrivate(thread.space)) {
      const lock = element("span", "lock");
      lock.title = t("comments.private");
      lock.append(svgIcon(LOCK, ICON));
      button.querySelector(".comment-head").append(lock);
    }
    if ([thread, ...thread.replies].some((c) => mentions(c.text, me()))) button.append(element("small", "mentioned-note", t("comments.mentionsYou")));
    const summary = reactionSummary([thread, ...thread.replies]);
    if (summary) button.append(element("small", "reaction-summary", summary));
    if (thread.replies.length) button.append(element("small", "replies", plural("comments.replies", thread.replies.length)));
    button.addEventListener("click", () => {
      if (thread.at) editor.focusOn(thread.at);
      openThread(thread);
    });
    item.append(button);
    return item;
  }

  function renderList() {
    $("commentsOpen").setAttribute("aria-pressed", String(view === "open"));
    $("commentsMine").setAttribute("aria-pressed", String(view === "mine"));
    $("commentsResolved").setAttribute("aria-pressed", String(view === "resolved"));
    const waiting = threads.filter(unread).length;
    $("commentsMine").textContent = waiting ? `${t("comments.mine")} (${waiting})` : t("comments.mine");
    const shown = view === "mine" ? threads.filter(concernsMe) : threads.filter((th) => th.resolved === (view === "resolved"));
    $("commentList").replaceChildren(...shown.map(card));
    if (!shown.length) $("commentList").replaceChildren(element("li", "none", t(EMPTY[view])));
  }

  function render() {
    const pending = threads.filter((th) => !th.resolved);
    $("commentCount").textContent = pending.length || "";
    $("commentCount").classList.toggle("mentioned", pending.some((th) => [th, ...th.replies].some((c) => mentions(c.text, me())))); // someone wrote to the reader
    renderList();
    updatePopover();
    $("commentAdd").hidden = !target();
    $("commentSignIn").hidden = Boolean(target());
    $("pins").hidden = localStorage.getItem(PINS) === "off";
    $("pins").replaceChildren(...pending.filter((th) => th.at).map((thread) => {
      const pin = element("button", "pin");
      pin.type = "button";
      pin.setAttribute("aria-label", t("comments.pin", { name: authorOf(thread) }));
      pin.append(face(thread));
      pin.at = thread.at;
      pin.addEventListener("click", () => openThread(thread));
      return pin;
    }));
    placeAll();
  }

  // The thread stands to the right of its point, or to its left near the edge; off screen, the style sheet places it.
  function placePopover() {
    const box = $("commentPopover");
    const point = open?.at && editor.toScreen(open.at);
    box.style.transform = "";
    box.classList.toggle("anchored", Boolean(point));
    if (!point) return;
    const x = point.x + GAP + box.offsetWidth < window.innerWidth ? point.x + GAP : point.x - GAP - box.offsetWidth;
    const y = Math.min(point.y - 28, window.innerHeight - box.offsetHeight - 8);
    box.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }

  function placeAll() {
    for (const pin of $("pins").children) {
      const point = editor.toScreen(pin.at);
      pin.hidden = !point;
      if (point) pin.style.transform = `translate(${point.x}px, ${point.y}px)`;
    }
    placePopover();
  }

  async function refresh() {
    const asked = links;
    try {
      const lists = await Promise.all(asked.map((space) => comments.list(space)));
      if (asked !== links) return; // another drawing meanwhile
      threads = lists.flat().sort((a, b) => a.created - b.created);
      render();
    } catch (err) {
      console.error(err);
      $("commentHint").textContent = describeError(err);
    }
  }

  function hide() {
    generation++;
    links = [];
    startNotes = null;
    threads = [];
    view = "open";
    clearInterval(timer);
    closePanel();
    $("commentsButton").hidden = true;
    $("pins").replaceChildren();
    $("commentList").replaceChildren();
    editor.redraw(); // the side panel loses its comments tab
  }

  return {
    hide,
    refresh,
    /** Whether the open drawing takes comments: the editor then shows the tab. */
    available: () => links.length > 0 || Boolean(startNotes),
    /**
     * @param {{ id: string, key: string, comments: string, kind?: string }[]} spaces   the links and notes of the drawing just opened
     * @param {{ startNotes?: () => Promise<object> }} [options]   given to the owner only: opens the private notes when there are none yet
     */
    show(spaces, options = {}) {
      hide();
      links = spaces.filter((s) => s.comments !== "off");
      startNotes = options.startNotes ?? null;
      if (!links.length && !startNotes) return;
      editor.redraw(); // the side panel gains its comments tab
      $("commentsButton").hidden = false;
      refresh();
      timer = setInterval(() => document.hidden || refresh(), POLL);
    },
  };
}
