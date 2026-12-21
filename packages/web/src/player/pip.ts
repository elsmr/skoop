import { attempt } from "@skoop/std/result";

// The media session's auto-PiP action is newer than lib.dom.
declare global {
  interface MediaSession {
    setActionHandler(
      action: "enterpictureinpicture",
      handler: ((details: { enterPictureInPictureReason?: string }) => void) | null,
    ): void;
  }
}

// Why a window is opening: a click or a key, the tab going out of sight, or
// the browser's own menu.
export type PipReason = "useraction" | "contentoccluded" | "other";
export const pipReason = (raw: string | undefined): PipReason =>
  raw === "useraction" || raw === "contentoccluded" ? raw : "other";

// Our own player in a window where the browser has Document PiP; otherwise
// the <video>'s own, which has nothing to show while the TV plays.
export const pipKind = (has: { document: boolean; video: boolean }, casting: boolean) =>
  has.document ? "document" : has.video && !casting ? "video" : "none";

// A tab switch opens a window only when asked to, and never leaves the full
// player: the tab coming back closes the window into it. Asked for, the
// window stands in for the player in the tab.
export const pipOpens = (reason: PipReason, auto: boolean) => reason !== "contentoccluded" || auto;
export const pipLeavesPage = (reason: PipReason) => reason !== "contentoccluded";

// The window renders our sheets, so it gets a copy of each, and the theme.
export const copyStyles = (to: Document) => {
  for (const sheet of document.styleSheets) {
    if (sheet.href) {
      const link = to.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      to.head.append(link);
      continue;
    }
    // A sheet from another origin refuses its rules; it is skipped.
    attempt("pip", () => [...sheet.cssRules].map((r) => r.cssText).join("\n")).map((css) => {
      const style = to.createElement("style");
      style.textContent = css;
      to.head.append(style);
    });
  }
  to.documentElement.className = document.documentElement.className;
  to.documentElement.style.colorScheme = document.documentElement.style.colorScheme;
  to.body.className = "m-0 bg-scrim";
};
