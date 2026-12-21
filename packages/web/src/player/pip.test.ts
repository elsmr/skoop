import { expect, test } from "bun:test";
import { keyAction, type KeyContext } from "./keys";
import { pipKind, pipLeavesPage, pipOpens, pipReason } from "./pip";

test("pipKind: our own window where the browser has one, else the video's, never the video's while casting", () => {
  expect(pipKind({ document: true, video: true }, false)).toBe("document");
  expect(pipKind({ document: true, video: false }, true)).toBe("document");
  expect(pipKind({ document: false, video: true }, false)).toBe("video");
  expect(pipKind({ document: false, video: true }, true)).toBe("none");
  expect(pipKind({ document: false, video: false }, false)).toBe("none");
});

test("pipReason: the media session's word, anything else is other", () => {
  expect(pipReason("useraction")).toBe("useraction");
  expect(pipReason("contentoccluded")).toBe("contentoccluded");
  expect(pipReason("something-new")).toBe("other");
  expect(pipReason(undefined)).toBe("other");
});

test("a tab switch opens a window only with the setting on, and never leaves the full player", () => {
  expect(pipOpens("contentoccluded", false)).toBe(false);
  expect(pipOpens("contentoccluded", true)).toBe(true);
  expect(pipLeavesPage("contentoccluded")).toBe(false);
});

test("a click, a key or the browser's menu opens a window whatever the setting, and leaves the page", () => {
  for (const reason of ["useraction", "other"] as const) {
    expect(pipOpens(reason, false)).toBe(true);
    expect(pipLeavesPage(reason)).toBe(true);
  }
});

const ctx = (over: Partial<KeyContext> = {}): KeyContext => ({
  local: true,
  mini: false,
  canStep: false,
  time: 0,
  duration: 100,
  volume: 1,
  toggle: () => {},
  skip: () => {},
  seek: () => {},
  setVolume: () => {},
  mute: () => {},
  fullscreen: () => {},
  cycleSubtitles: () => {},
  rate: () => {},
  close: () => {},
  pip: () => {},
  ...over,
});
// keyAction asks whether the target is an element; bun has no DOM.
Object.assign(globalThis, { HTMLElement: function HTMLElement() {} });
const press = (key: string, c: KeyContext) =>
  keyAction({ key, metaKey: false, ctrlKey: false, altKey: false, target: null }, c)?.();

test("P toggles the floating window, I the corner", () => {
  const did: string[] = [];
  press("p", ctx({ pip: () => did.push("pip") }));
  press("i", ctx({ corner: () => did.push("corner") }));
  press("i", ctx());
  expect(did).toEqual(["pip", "corner"]);
});
