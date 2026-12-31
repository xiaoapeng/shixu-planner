// Use a separate modal so the draft stays mounted, including selection and scroll.
export function confirmDiscard(message = "关闭后，本次未保存的内容将丢失。") {
  const host = Array.from(document.querySelectorAll("dialog[open]")).at(-1);
  if (host?.classList.contains("discardPrompt")) return Promise.resolve(false);
  const box = document.createElement("dialog");
  box.className = "discardPrompt";
  box.setAttribute("role", "alertdialog");
  box.setAttribute("aria-labelledby", "discardTitle");
  box.setAttribute("aria-describedby", "discardInfo");
  const content = document.createElement("div");
  const title = document.createElement("h2");
  title.id = "discardTitle";
  title.textContent = "放弃未保存的修改？";
  const info = document.createElement("p");
  info.id = "discardInfo";
  info.textContent = message;
  const stay = document.createElement("button");
  stay.type = "button";
  stay.className = "primary";
  stay.textContent = "继续编辑";
  const discard = document.createElement("button");
  discard.type = "button";
  discard.className = "btn red";
  discard.textContent = "放弃修改";
  const actions = document.createElement("div");
  actions.appendChild(stay);
  actions.appendChild(discard);
  content.appendChild(title);
  content.appendChild(info);
  content.appendChild(actions);
  box.appendChild(content);
  document.body.appendChild(box);
  return new Promise<boolean>((resolve) => {
    function finish(ok = false) {
      box.close();
      box.remove();
      const confirmed = ok && (!host || host.isConnected);
      // Only the dialog whose draft was explicitly discarded may clear its
      // own tab cache. Ordinary unmounts and cancelled navigation keep it.
      if (confirmed) host?.dispatchEvent(new Event("discarddraft"));
      else if (
        !ok &&
        host?.isConnected &&
        (document.activeElement === document.body ||
          document.activeElement === host)
      ) {
        // A live refresh may have replaced the control that opened the
        // prompt. Let the original dialog choose its current focus target.
        host.dispatchEvent(new Event("resumedraft"));
      }
      resolve(confirmed);
    }
    stay.onclick = () => finish();
    discard.onclick = () => finish(true);
    box.oncancel = (e) => {
      e.preventDefault();
      finish();
    };
    box.onclick = (e) => {
      if (e.target === box) finish();
    };
    box.showModal();
    stay.focus({ preventScroll: true });
  });
}
