// In every page of a release build: no browser menu on a right click. Where
// there is text to edit or copy the shell shows its own (edit_menu); a page that
// has shown one of its own prevented the event first.
(() => {
  const NOT_TEXT = "button checkbox color file image radio range reset submit".split(" ");

  const over = (selection, { clientX: x, clientY: y }) =>
    selection.toString() !== "" &&
    [...selection.getRangeAt(0).getClientRects()].some(
      (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
    );
  const kindAt = (e) => {
    const at = e.composedPath()[0];
    const field = at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && !NOT_TEXT.includes(at.type));
    if (!field) return at.isContentEditable ? "field" : over(getSelection(), e) ? "selection" : undefined;
    if (at.type === "password") return "password";
    if (!at.readOnly) return "field";
    return at.selectionStart === at.selectionEnd ? undefined : "selection";
  };

  addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const kind = kindAt(e);
    // Refused on a page that is no server's, where there is nobody to tell.
    if (kind) window.__TAURI_INTERNALS__.invoke("edit_menu", { kind }).catch(() => undefined);
  });
})();
