// The phone's screen: the slide's name and notes, and two big buttons.
import { $ } from "./dom.js";
import { showView, showLoading } from "./screens.js";
import { t } from "./i18n.js";

/** @param {{ link: { room: string, token: string, key: string }, remote: ReturnType<import("../app/remote.js").createRemote> }} deps */
export function showRemote({ link, remote }) {
  showLoading(t("remote.joining"));
  let state = null;
  const phone = remote.phone({
    ...link,
    onState(next) {
      state = next;
      $("remoteStatus").textContent = "";
      $("remoteCount").textContent = next.active ? `${next.number} / ${next.count}` : t("remote.waiting", { count: next.count });
      $("remoteName").textContent = next.name;
      $("remoteNotes").textContent = next.notes;
      $("remoteToggle").textContent = t(next.active ? "remote.end" : "remote.begin");
      $("remotePrev").disabled = $("remoteNext").disabled = !next.active;
    },
    onClosed: (reason) => ($("remoteStatus").textContent = t(reason === "full" ? "live.full" : "remote.ended")),
  });
  $("remoteStatus").textContent = t("remote.looking");
  $("remoteCount").textContent = "";
  $("remoteName").textContent = "";
  $("remoteNotes").textContent = "";
  $("remoteToggle").textContent = t("remote.begin");
  $("remotePrev").disabled = $("remoteNext").disabled = true; // until the presentation says where it is
  showView("remoteView");
  $("remotePrev").addEventListener("click", () => phone.go("previous"));
  $("remoteNext").addEventListener("click", () => phone.go("next"));
  $("remoteToggle").addEventListener("click", () => phone.go(state?.active ? "stop" : "start"));
  let pressed = null;
  document.addEventListener("pointerdown", (e) => (pressed = e.clientX));
  document.addEventListener("pointerup", (e) => { // a swipe, as well as the buttons
    const moved = e.clientX - (pressed ?? e.clientX);
    if (Math.abs(moved) > 60 && e.target.closest("button") === null) phone.go(moved < 0 ? "next" : "previous");
  });
}
