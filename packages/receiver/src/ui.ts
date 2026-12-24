import { clock } from "@skoop/subtitles";
import type { PlayerData, PlayerDataBinder } from "chromecast-caf-receiver/cast.framework.ui";
import { animate } from "motion";
import { peek, settle } from "../../web/src/shared/logo-peek";

// The web player's chrome (Player.tsx), driven by CAF's player data instead
// of a <video>: bars that show on any change and slide away after 3 s of
// playing, a glass bubble that pops on play, pause and skips, the big play
// button while paused, a spinner while buffering, and Skoop's idle screen
// when nothing is loaded.
const IDLE_MS = 3_000;
// Skips within this of each other add up in one bubble (Player.tsx Flash.skipped).
const FLASH_MS = 700;

const el = (id: string) => document.getElementById(id);
const on = (node: Element | null, attr: string, state: boolean) => node?.toggleAttribute(attr, state);

// Seconds fetched past the playhead; CAF's player data does not carry them.
const ahead = (v: HTMLVideoElement) => {
  const { buffered: b, currentTime: t } = v;
  const at = [...Array(b.length).keys()].find((i) => b.start(i) <= t + 0.5 && t <= b.end(i));
  return at === undefined ? 0 : b.end(at) - t;
};

// Every "·" as a faint bullet, as the web and TV players draw it.
const dots = (node: HTMLElement, text: string) =>
  node.replaceChildren(
    ...text.split("·").flatMap((part, i) => {
      if (i === 0) return [part];
      const sep = document.createElement("span");
      sep.className = "sep";
      sep.textContent = "•";
      return [sep, part];
    }),
  );

export const ui = (binder: PlayerDataBinder, data: Partial<PlayerData>) => {
  const { State, PlayerDataEventType: E } = cast.framework.ui;
  const body = document.body;
  const idle = el("idle");
  const backdrop = el("backdrop");
  const spinner = el("spinner");
  const flash = el("flash");
  const play = el("play");
  const video = el("video");
  const slider = document.querySelector<HTMLElement>("#bottom .slider");
  const state: {
    idleTimer?: ReturnType<typeof setTimeout>;
    flashTimer?: ReturnType<typeof setTimeout>;
    peek?: { stop(): void };
    skipped: number;
    side?: "back" | "fwd";
    seekFrom?: number;
    last?: string;
  } = { skipped: 0 };

  const wake = () => {
    on(body, "data-idle", false);
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => {
      if (data.state !== State.PAUSED) on(body, "data-idle", true);
    }, IDLE_MS);
  };

  // While the logo is up: a freshly dealt peek, a pause of 10–30 s, again.
  const peeking = () => {
    const run = animate(peek());
    state.peek = { stop: () => run.stop() };
    void run.then(() => {
      if (state.peek) state.peek = later(10_000 + Math.random() * 20_000);
    });
  };
  const later = (ms: number) => {
    const t = setTimeout(peeking, ms);
    return { stop: () => clearTimeout(t) };
  };

  const show = (icon: "play" | "pause" | "fwd" | "back", text = "") => {
    if (!flash) return;
    const use = flash.querySelector("use");
    use?.setAttribute("href", `#i-${icon}`);
    const span = flash.querySelector("span");
    if (span) span.textContent = text;
    flash.setAttribute("data-icon", icon);
    const side = icon === "fwd" || icon === "back" ? icon : undefined;
    if (side) flash.setAttribute("data-side", side);
    else flash.removeAttribute("data-side");
    // Restart the animation even when the same icon is still up.
    flash.hidden = true;
    flash.getBoundingClientRect();
    flash.hidden = false;
    clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => {
      flash.hidden = true;
      state.skipped = 0;
      state.side = undefined;
    }, FLASH_MS);
  };

  const skip = (by: number) => {
    const side = by > 0 ? "fwd" : "back";
    const total = (state.side === side ? state.skipped : 0) + by;
    state.skipped = total;
    state.side = side;
    show(side, `${total > 0 ? "+" : "−"}${Math.round(Math.abs(total))}s`);
  };

  const time = () => {
    const t = data.currentTime ?? 0;
    const d = data.duration ?? 0;
    const at = el("time");
    const dur = el("duration");
    if (at) at.textContent = clock(t);
    if (dur) dur.textContent = clock(d);
    const pct = (x: number) => `${d > 0 ? Math.min(100, (x / d) * 100) : 0}%`;
    slider?.style.setProperty("--p", pct(t));
    if (video instanceof HTMLVideoElement) slider?.style.setProperty("--b", pct(t + ahead(video)));
  };

  const meta = () => {
    const title = el("title");
    const label = el("label");
    if (title) title.textContent = data.title ?? "";
    // The typings know only the next item's subtitle; the current one is on the metadata.
    const m: unknown = data.metadata;
    const sub =
      typeof m === "object" && m !== null && "subtitle" in m && typeof m.subtitle === "string" ? m.subtitle : "";
    if (label) dots(label, sub);
    if (backdrop) backdrop.style.backgroundImage = data.thumbnailUrl ? `url("${data.thumbnailUrl}")` : "";
  };

  const render = () => {
    const s = data.state ?? State.LAUNCHING;
    const nothing = s === State.LAUNCHING || s === State.IDLE;
    if (idle) {
      idle.hidden = !nothing;
      // The logo peeks (web's Logo.tsx hover) every few seconds while it is up.
      const logo = nothing && !matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (logo && !state.peek) state.peek = later(1_500);
      if (!logo && state.peek) {
        state.peek.stop();
        state.peek = undefined;
        // Stopping mid-peek leaves the eyes wherever they were, so put them back.
        animate(settle);
      }
    }
    on(backdrop, "data-on", s === State.LOADING);
    if (spinner) spinner.hidden = s !== State.LOADING && s !== State.BUFFERING;
    if (play) play.hidden = s !== State.PAUSED;
    const bars = [el("top"), el("bottom")];
    for (const b of bars) if (b) b.hidden = nothing;

    // Play and pause bubbles only for transitions a viewer caused, not the
    // first frame or a stall.
    const prev = state.last;
    if (prev === State.PLAYING && s === State.PAUSED) show("pause");
    if (prev === State.PAUSED && s === State.PLAYING) show("play");
    state.last = s;
    // A stall and its recovery are not the viewer's doing: the bars stay put,
    // like the web player, which wakes on play but not on waiting/playing.
    const stall = [prev, s].every((x) => x === State.PLAYING || x === State.BUFFERING);
    if (!stall) wake();
  };

  binder.addEventListener(E.STATE_CHANGED, render);
  binder.addEventListener(E.CURRENT_TIME_CHANGED, time);
  binder.addEventListener(E.DURATION_CHANGED, time);
  // Paused, the fetch runs on without the clock moving.
  video?.addEventListener("progress", time);
  binder.addEventListener(E.TITLE_CHANGED, meta);
  binder.addEventListener(E.METADATA_CHANGED, meta);
  binder.addEventListener(E.THUMBNAIL_URL_CHANGED, meta);
  binder.addEventListener(E.IS_SEEKING_CHANGED, () => {
    if (data.isSeeking) {
      state.seekFrom = data.currentTime;
      return;
    }
    const by = (data.currentTime ?? 0) - (state.seekFrom ?? data.currentTime ?? 0);
    if (Math.abs(by) >= 1) skip(by);
    wake();
  });
  // A loaded title starts with its picture behind the name while the first bytes come in.
  binder.addEventListener(E.MEDIA_CHANGED, () => {
    meta();
    render();
  });

  // Chromecast with Google TV draws its own title, progress and controls
  // over the page when the remote is touched; ours would double them. The
  // typings predate the method, so it is reached for by name.
  const controls: unknown = cast.framework.ui.Controls.getInstance();
  if (
    typeof controls === "object" &&
    controls !== null &&
    "hasMediaControlsOverlay" in controls &&
    typeof controls.hasMediaControlsOverlay === "function"
  ) {
    Promise.resolve(controls.hasMediaControlsOverlay())
      .then((has: unknown) => on(body, "data-system-chrome", has === true))
      .catch(() => {});
  }

  render();
  meta();
  time();
};
