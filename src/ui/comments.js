// The comments of the open drawing: pins over the canvas and a side panel. Texts are only ever set with
// textContent: they come from anyone holding the link.
import { $, runBusy } from "./dom.js";
import { describeError } from "./shell.js";
import { t, uiLanguage } from "./i18n.js";

const NAME_STORE = "skizz-comment-name";
const POLL = 10_000;

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/comments.js").createComments>} deps.comments
 * @param {{ toScreen: (at: object) => object | null, toScene: (x: number, y: number) => object | null, watchView: (run: () => void) => void }} deps.editor
 * @param {() => boolean} deps.signedIn
 */
export function createCommentsPanel({ comments, editor, signedIn }) {
  let links = []; // the spaces of the open drawing that take comments
  let threads = [];
  let timer = null;
  let placing = null; // the point of the comment being written

  const mayPost = (space) => space.comments === "anyone" || signedIn();
  const target = () => links.find(mayPost);

  $("commentsButton").addEventListener("click", () => ($("commentsPanel").hidden ? openPanel() : closePanel()));
  $("commentsClose").addEventListener("click", closePanel);
  $("commentAdd").addEventListener("click", () => {
    cancelDraft();
    $("pinCatcher").hidden = false;
    $("commentHint").textContent = t("comments.place");
  });
  $("pinCatcher").addEventListener("click", (e) => {
    $("pinCatcher").hidden = true;
    placing = editor.toScene(e.clientX, e.clientY);
    $("commentHint").textContent = "";
    $("commentDraft").replaceChildren(form({ space: target(), at: placing, done: cancelDraft }));
    $("commentDraft").querySelector("textarea").focus();
  });
  editor.watchView(placePins);

  function cancelDraft() {
    placing = null;
    $("pinCatcher").hidden = true;
    $("commentHint").textContent = "";
    $("commentDraft").replaceChildren();
  }

  function openPanel() {
    $("commentsPanel").hidden = false;
    refresh();
  }

  function closePanel() {
    $("commentsPanel").hidden = true;
    cancelDraft();
  }

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // A new comment, or a reply when `parentId` is given.
  function form({ space, at, parentId, done }) {
    const node = element("form", "comment-form");
    const name = element("input");
    name.placeholder = t("comments.name");
    name.setAttribute("aria-label", t("comments.name"));
    name.maxLength = 40;
    name.value = localStorage.getItem(NAME_STORE) ?? "";
    name.required = true;
    const text = element("textarea");
    text.placeholder = t(parentId ? "comments.reply" : "comments.write");
    text.setAttribute("aria-label", text.placeholder);
    text.maxLength = 2000;
    text.required = true;
    text.rows = parentId ? 1 : 3;
    const send = element("button", "primary", t("comments.send"));
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    if (!signedIn()) node.append(name);
    node.append(text, send, error);
    node.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!text.value.trim()) return;
      runBusy(send, t("sync.saving"), async () => {
        try {
          if (!signedIn()) localStorage.setItem(NAME_STORE, name.value.trim());
          await comments.add(space, { text: text.value.trim(), name: signedIn() ? undefined : name.value.trim(), at, parentId });
          text.value = "";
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

  function message(comment) {
    const box = element("div", "comment-message");
    const when = new Date(comment.created).toLocaleString(uiLanguage(), { dateStyle: "short", timeStyle: "short" });
    const head = element("div", "comment-head");
    head.append(element("strong", "", comment.author || t("comments.anonymous")), element("small", "", when));
    box.append(head, element("p", "", comment.text));
    return box;
  }

  function threadItem(thread) {
    const item = element("li", thread.resolved ? "thread resolved" : "thread");
    item.dataset.id = thread.id;
    item.append(message(thread), ...thread.replies.map(message));
    if (!mayPost(thread.space)) return item;
    const resolve = element("button", "restore", t(thread.resolved ? "comments.reopen" : "comments.resolve"));
    resolve.type = "button";
    resolve.addEventListener("click", () => runBusy(resolve, "", async () => {
      try {
        await comments.resolve(thread.space, thread.id, !thread.resolved);
        await refresh();
      } catch (err) {
        console.error(err);
        $("commentHint").textContent = describeError(err);
      }
    }));
    if (!thread.resolved) item.append(form({ space: thread.space, parentId: thread.id }));
    item.append(resolve);
    return item;
  }

  // A reply being typed is never thrown away by a refresh.
  const typing = () => [...$("commentList").querySelectorAll("textarea")].some((area) => area.value);

  function render() {
    const open = threads.filter((th) => !th.resolved);
    $("commentCount").textContent = open.length || "";
    if (!typing()) {
      $("commentList").replaceChildren(...[...open, ...threads.filter((th) => th.resolved)].map(threadItem));
      if (!threads.length) $("commentList").replaceChildren(element("li", "none", t("comments.none")));
    }
    $("commentAdd").hidden = !target();
    $("commentSignIn").hidden = Boolean(target());
    $("pins").replaceChildren(...open.filter((th) => th.at).map((thread, i) => {
      const pin = element("button", "pin", String(i + 1));
      pin.type = "button";
      pin.setAttribute("aria-label", t("comments.pin", { name: thread.author || t("comments.anonymous") }));
      pin.at = thread.at;
      pin.addEventListener("click", () => {
        openPanel();
        $("commentList").querySelector(`[data-id="${CSS.escape(thread.id)}"]`)?.scrollIntoView({ block: "nearest" });
      });
      return pin;
    }));
    placePins();
  }

  function placePins() {
    for (const pin of $("pins").children) {
      const point = editor.toScreen(pin.at);
      pin.hidden = !point;
      if (point) pin.style.transform = `translate(${point.x}px, ${point.y}px)`;
    }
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
    links = [];
    threads = [];
    clearInterval(timer);
    closePanel();
    $("commentsButton").hidden = true;
    $("pins").replaceChildren();
    $("commentList").replaceChildren();
  }

  return {
    hide,
    /** @param {{ id: string, key: string, comments: string }[]} spaces   the shares of the drawing just opened */
    show(spaces) {
      hide();
      links = spaces.filter((s) => s.comments !== "off");
      if (!links.length) return;
      $("commentsButton").hidden = false;
      refresh();
      timer = setInterval(() => document.hidden || refresh(), POLL);
    },
  };
}
