function keysFor(platform: string) {
  const apple = /Mac|iP(ad|hone|od)/i.test(platform);
  const windows = /^Win/i.test(platform);
  const undo = apple ? "Meta+Z" : "Control+Z";
  const redo = apple
    ? "Meta+Shift+Z"
    : windows
      ? "Control+Y"
      : "Control+Shift+Z";
  return {
    apple,
    windows,
    undo,
    redo,
    undoLabel: apple ? "⌘Z" : "Ctrl+Z",
    redoLabel: apple ? "⌘⇧Z" : redo.replace("Control", "Ctrl"),
  };
}
export const historyKeys = keysFor(globalThis.navigator?.platform ?? "");

export function composing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

// A modal can take focus or close between two keydowns of one physical
// press. Never let the repeat activate the button that just received focus.
export function guardButtonRepeats() {
  const held = new Map<string, EventTarget | null>();
  const down = (event: KeyboardEvent) => {
    const { key, target } = event;
    if ((key !== "Enter" && key !== " ") || composing(event)) return;
    if (!event.repeat) held.set(key, target);
    else if (target instanceof HTMLButtonElement && target !== held.get(key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const up = (event: KeyboardEvent) => held.delete(event.key);
  const clear = () => held.clear();
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", clear);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", clear);
  };
}

export function undoShortcut(e: KeyboardEvent, editing: boolean) {
  return (
    !editing &&
    !e.defaultPrevented &&
    !e.isComposing &&
    !e.repeat &&
    !e.altKey &&
    !e.shiftKey &&
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "z"
  );
}
export function redoShortcut(
  e: KeyboardEvent,
  editing: boolean,
  platform: string,
) {
  if (editing || e.defaultPrevented || e.isComposing || e.repeat || e.altKey)
    return false;
  const key = e.key.toLowerCase();
  const { apple, windows } = keysFor(platform);
  if (apple) return !!(e.metaKey && !e.ctrlKey && e.shiftKey && key === "z");
  if (!e.ctrlKey || e.metaKey) return false;
  return windows ? !e.shiftKey && key === "y" : !!e.shiftKey && key === "z";
}

export function handleUndo(
  e: KeyboardEvent,
  undo?: () => void,
  redo?: () => void,
  root?: HTMLElement | null,
) {
  const t = e.target;
  if (!(t instanceof HTMLElement) || root === null) return;
  const owner = root?.closest("dialog[open]") ?? null;
  if (
    (owner !== t.closest("dialog[open]") &&
      !(
        owner &&
        t === document.body &&
        document.querySelectorAll("dialog[open]").length === 1
      )) ||
    root?.querySelector('[data-gesture-active="true"]') ||
    (!owner && document.querySelector("dialog[open]")) ||
    root?.closest("[hidden],[inert]")
  )
    return;
  const editing =
    t.isContentEditable ||
    !!t.closest(
      'textarea,[role="textbox"],input:not([type=range],[type=checkbox],[type=radio],[type=date],[type=month],[type=button],[type=submit])',
    );
  const action = undoShortcut(e, editing)
    ? undo
    : redoShortcut(e, editing, navigator.platform)
      ? redo
      : undefined;
  if (!action) return;
  e.preventDefault();
  action();
}

export function wheelAction(e: WheelEvent, directZoom: boolean) {
  if ((e.ctrlKey || e.metaKey) && e.deltaY) return "zoom";
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return "pan";
  return directZoom ? "zoom" : "scroll";
}
