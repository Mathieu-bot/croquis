// The shared folder dialog: share a folder, copy its invitation, see who is in it, remove or leave.
import { $, runBusy, loader } from "./dom.js";
import { copyButton } from "./share.js";
import { baseName } from "../domain/paths.js";
import { describeError } from "./shell.js";
import { t, uiLanguage } from "./i18n.js";

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/shared-folders.js").createSharedFolders>} deps.folders
 * @param {() => void} deps.onChanged   redraws the sidebar
 */
export function createMembers({ folders, onChanged }) {
  let path = null;

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // Runs a change from its button, then shows the folder as it is now.
  const act = (button, busy, change) => runBusy(button, busy, async () => {
    $("membersError").textContent = "";
    try {
      await change();
      onChanged();
      await render();
    } catch (err) {
      console.error(err);
      $("membersError").textContent = describeError(err);
    }
  });

  // Asks for a second click before an action that cannot be taken back.
  function confirming(className, label, busy, change) {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", () => {
      if (!button.dataset.armed) {
        button.dataset.armed = "yes";
        button.textContent = t("members.confirm");
        return;
      }
      act(button, busy, change);
    });
    return button;
  }

  function invitation(record, expires) {
    const value = `${location.origin}/#join=${folders.invitation(record)}`;
    const link = element("input");
    link.readOnly = true;
    link.value = value;
    link.setAttribute("aria-label", t("members.invite"));
    link.addEventListener("focus", () => link.select());
    const text = element("div", "row-text");
    const until = expires < Date.now() ? t("members.expired") : t("members.expires", { date: new Date(expires).toLocaleDateString(uiLanguage()) });
    text.append(element("strong", "", t("members.invite")), link, element("small", "", until));
    const renew = element("button", "restore", t("members.renew"));
    renew.type = "button";
    renew.addEventListener("click", () => act(renew, t("members.removing"), () => folders.renewInvitation(record)));
    const row = element("div", "invite-row");
    row.append(text, renew, copyButton(value));
    return row;
  }

  function memberRow(record, member, ownerId) {
    const text = element("div", "row-text");
    text.append(element("strong", "", member.login), element("small", "", t(member.id === ownerId ? "members.owner" : "members.member")));
    if (member.doubtful) text.append(element("small", "error", t("members.keyChanged")));
    const row = element("li");
    row.append(element("span", "avatar", member.login.slice(0, 1).toUpperCase()), text);
    if (record.owner && member.id !== ownerId) {
      row.append(confirming("restore", t("members.remove"), t("members.removing"), () => folders.remove(record, member.id)));
    }
    return row;
  }

  function start() {
    const button = element("button", "primary", t("members.start"));
    button.type = "button";
    button.addEventListener("click", () => act(button, t("share.creating"), () => folders.share(path)));
    return [element("p", "", t("members.explain")), button];
  }

  async function render() {
    const asked = path;
    const record = folders.at(path);
    $("membersTitle").textContent = t("members.title", { name: baseName(record?.path ?? path) });
    if (!record) return $("membersBody").replaceChildren(...start());
    $("membersBody").replaceChildren(loader(t("members.loading")));
    let members = [];
    let ownerId;
    let inviteExpires;
    try {
      ({ members, ownerId, inviteExpires } = await folders.describe(record));
    } catch (err) {
      console.error(err);
      $("membersError").textContent = describeError(err);
    }
    if (asked !== path) return;
    const list = element("ul", "rows");
    list.append(...members.map((member) => memberRow(record, member, ownerId)));
    const leave = confirming("secondary danger-text", t(record.owner ? "members.stop" : "members.leave"), t("members.removing"), () => folders.stop(record));
    $("membersBody").replaceChildren(...(record.owner ? [invitation(folders.at(path), inviteExpires)] : []), list, element("p", "hint", t("members.keeps")), leave);
  }

  return {
    async open(folder) {
      path = folder;
      $("membersError").textContent = "";
      $("membersBody").replaceChildren(loader(t("members.loading")));
      $("members").showModal();
      try {
        await folders.load();
        await render();
      } catch (err) {
        console.error(err);
        $("membersError").textContent = describeError(err);
      }
    },
  };
}
