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
export function handleUndo(e: KeyboardEvent, undo: () => void) {
  const t = e.target;
  if (
    !undoShortcut(
      e,
      t instanceof HTMLElement &&
        (t.isContentEditable ||
          !!t.closest('input,textarea,select,[role="textbox"]')),
    )
  )
    return;
  e.preventDefault();
  undo();
}

export function wheelAction(e: WheelEvent, directZoom: boolean) {
  if ((e.ctrlKey || e.metaKey) && e.deltaY) return "zoom";
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return "pan";
  return directZoom ? "zoom" : "scroll";
}
