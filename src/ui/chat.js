// The chat of a live drawing: shown while connected to its room, kept only as long as the page stays in it.
// Texts are only ever set with textContent: they come from anyone holding the link. One per page.
import { $ } from "./dom.js";
import { t } from "./i18n.js";

export function createChatPanel() {
  let say = () => {};
  let unread = 0;

  const count = (n) => {
    unread = n;
    $("chatCount").textContent = n || "";
  };
  const open = () => {
    $("commentsClose").click(); // the two panels share the same place
    $("chatPanel").hidden = false;
    count(0);
    $("chatText").focus();
  };
  const close = () => ($("chatPanel").hidden = true);

  $("chatButton").addEventListener("click", () => ($("chatPanel").hidden ? open() : close()));
  $("commentsButton").addEventListener("click", close);
  $("chatClose").addEventListener("click", close);
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("chatText").value.trim();
    if (!text || $("chatSend").disabled) return;
    $("chatText").value = "";
    say(text);
  });

  return {
    onSend: (send) => (say = send),

    /** In the room, with `others` people besides this one: alone, there is nobody to send to. */
    show(others) {
      $("chatButton").hidden = false;
      $("chatAlone").hidden = others > 0;
      $("chatSend").disabled = others === 0;
    },

    add({ name, text, own }) {
      const item = document.createElement("li");
      if (own) item.className = "own";
      const author = document.createElement("strong");
      author.textContent = own ? t("chat.you") : name;
      const body = document.createElement("p");
      body.textContent = text;
      item.append(author, body);
      $("chatList").append(item);
      item.scrollIntoView({ block: "nearest" });
      if ($("chatPanel").hidden && !own) count(unread + 1);
    },

    hide() {
      close();
      count(0);
      $("chatButton").hidden = true;
      $("chatList").replaceChildren();
      $("chatText").value = "";
    },
  };
}
