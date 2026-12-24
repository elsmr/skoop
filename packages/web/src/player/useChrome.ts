import { attemptAsync } from "@skoop/std/result";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { pipKind, type PipReason } from "@/player/pip";

// The player's controls sit back after this long without the pointer or a key,
// but not while a menu or tooltip inside `el` is open: Radix marks their
// triggers `data-state="open"`, `"delayed-open"` or `"instant-open"`.
export const useIdle = (el: RefObject<HTMLElement | null>, ms = 3_000) => {
  const [idle, setIdle] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = () => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => (el.current?.querySelector('[data-state$="open"]') ? wake() : setIdle(true)), ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return { idle, wake };
};

export const useFullscreen = (el: RefObject<HTMLElement | null>) => {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onFull = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onFull);
    return () => document.removeEventListener("fullscreenchange", onFull);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.current?.requestFullscreen();
  };
  return { full, toggle };
};

// Skips keep their key across presses so the bubble stays put and the total climbs.
export type Flash = {
  key: number;
  icon: "play" | "pause" | "fwd" | "back" | "vol" | "mute";
  text?: string;
  skipped?: number;
};
// The bubble that acknowledges a key or a click, gone after a moment.
export const useFlash = () => {
  const [flash, setFlash] = useState<Flash>();
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(undefined), 700);
    return () => clearTimeout(t);
  }, [flash]);
  const show = (icon: Flash["icon"], text?: string) => setFlash({ key: Date.now(), icon, text });
  const skipped = (by: number) => {
    const icon = by > 0 ? "fwd" : "back";
    setFlash((f) => {
      const total = (f?.icon === icon ? (f.skipped ?? 0) : 0) + by;
      return {
        key: f?.icon === icon ? f.key : Date.now(),
        icon,
        skipped: total,
        text: `${total > 0 ? "+" : "−"}${Math.abs(total)}s`,
      };
    });
  };
  return { flash, show, skipped };
};

// Our own player in a window of its own (Document PiP), where the browser has
// one: `open` is absent where it does not, `on` while the window is open.
export type PopOut = { open?: (reason: PipReason) => void; leave: () => void; on: boolean };

// A floating window: the PopOut where there is one, else the <video>'s own.
// `onChange` hears the <video>'s own open and close, with why it opened;
// the latest one is called, so it may close over anything.
export const usePip = (
  el: HTMLVideoElement | null,
  casting: boolean,
  popOut: PopOut | undefined,
  onChange: (on: boolean, reason: PipReason) => void,
) => {
  const [pip, setPip] = useState(false);
  // Not every opening is ours (the browser's menu has its own); those are "other".
  const reason = useRef<PipReason>("other");
  const changed = useEffectEvent((on: boolean) => {
    setPip(on);
    onChange(on, reason.current);
    if (!on) reason.current = "other";
  });
  useEffect(() => {
    if (!el) return;
    const enter = () => changed(true);
    const leave = () => changed(false);
    el.addEventListener("enterpictureinpicture", enter);
    el.addEventListener("leavepictureinpicture", leave);
    return () => {
      el.removeEventListener("enterpictureinpicture", enter);
      el.removeEventListener("leavepictureinpicture", leave);
    };
  }, [el]);
  // oxlint-disable-next-line typescript/no-unnecessary-boolean-literal-compare -- undefined before Firefox 153, whatever its type says
  const video = el !== null && document.pictureInPictureEnabled === true && !el.disablePictureInPicture;
  const kind = pipKind({ document: popOut?.open !== undefined, video }, casting);
  const on = pip || popOut?.on === true;
  const enter = (why: PipReason = "useraction") => {
    reason.current = why;
    if (kind === "document") popOut?.open?.(why);
    else if (kind === "video" && el) void attemptAsync("pip", el.requestPictureInPicture());
  };
  const leave = () => (popOut?.on ? popOut.leave() : void attemptAsync("pip", document.exitPictureInPicture()));
  return { pip: on, can: kind !== "none", enter, leave, toggle: () => (on ? leave() : enter()) };
};
