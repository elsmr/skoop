import { attemptAsync } from "@skoop/std/result";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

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

// The browser's own floating window. `onChange` hears it open and close;
// the latest one is called, so it may close over anything.
export const usePip = (el: HTMLVideoElement | null, casting: boolean, onChange: (on: boolean) => void) => {
  const [pip, setPip] = useState(false);
  const changed = useEffectEvent((on: boolean) => {
    setPip(on);
    onChange(on);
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
  // oxlint-disable-next-line typescript/no-unnecessary-boolean-literal-compare -- undefined in Firefox, whatever its type says
  const can = !casting && el !== null && document.pictureInPictureEnabled === true && !el.disablePictureInPicture;
  const enter = () => void (el && attemptAsync("pip", el.requestPictureInPicture()));
  return { pip, can, enter };
};
