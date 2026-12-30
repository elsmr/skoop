// The desktop app around the page: what packages/desktop puts there before the
// page's own scripts run, with a shell that answers but does nothing.
export const PLATFORMS = ["browser", "macos", "windows"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const isPlatform = (x: unknown): x is Platform => PLATFORMS.some((p) => p === x);

export const TITLE_BAR = new URL("../../desktop/src/titlebar.js", import.meta.url).href;

type Hear = (e: { payload: unknown }) => void;
const property = (name: string, value: string) => ({ kind: "property", name, value });
// A file opens five minutes in, and stays paused: the controls stay up.
const OPENED = [
  { kind: "file-loaded" },
  property("duration", "720"),
  property("time-pos", "312"),
  { kind: "playback-restart" },
  property("pause", "yes"),
];

// `said`: what a story has the shell answer instead, by command.
const shell = (said: Record<string, unknown>) => {
  const mpv: { hear?: Hear } = {};
  const answers: Record<string, unknown> = {
    server_info: {
      mode: "this-computer",
      url: location.origin,
      fresh: { movies: "C:\\Users\\Dev\\Videos\\Movies", series: "C:\\Users\\Dev\\Videos\\Series" },
      setup_code: "K7QM2XRD",
    },
    connections: { builtin: true, servers: [], current: "this-computer" },
    pick_folders: [
      { path: "D:\\Media\\Films", kind: "movies", copies: false },
      { path: "D:\\Media\\TV", kind: "series", copies: true },
    ],
    ...said,
  };
  const invoke = (cmd: string, args?: { args?: string[] }) => {
    if (cmd === "mpv_command" && args?.args?.[0] === "loadfile")
      setTimeout(() => OPENED.forEach((payload) => mpv.hear?.({ payload })), 300); // token-exempt: a file opening, not motion
    return Promise.resolve(answers[cmd] ?? null);
  };
  const listen = (_: string, hear: Hear) => {
    mpv.hear = hear;
    return Promise.resolve(() => {});
  };
  return { invoke, listen };
};

// macOS draws the lights itself, centred in the band the page leaves (index.css).
const LIGHTS = `position:fixed;z-index:2147483647;top:20px;left:20px;width:52px;height:12px;pointer-events:none;
  background:radial-gradient(circle at 6px 6px,#ff5f57 5.5px,transparent 6px),
    radial-gradient(circle at 26px 6px,#febc2e 5.5px,transparent 6px),
    radial-gradient(circle at 46px 6px,#28c840 5.5px,transparent 6px)`; // token-exempt: the system's, not the UI
const lights = () => {
  const drawn = document.getElementById("traffic-lights");
  if (drawn) return drawn;
  const el = Object.assign(document.createElement("i"), { id: "traffic-lights" });
  el.style.cssText = LIGHTS;
  document.documentElement.append(el);
  return el;
};

// titlebar.js draws once per page; after that its buttons are shown or hidden.
const titleBar = (on: boolean) => {
  const root = document.documentElement;
  const drawn = root.querySelector<HTMLElement>(":scope > div");
  if (drawn) {
    drawn.hidden = !on;
    root.toggleAttribute("data-window-buttons", on);
    root.style.setProperty("--window-buttons", on ? "176px" : "0px");
  } else if (on && !document.querySelector("script[data-title-bar]")) {
    document.head.append(Object.assign(document.createElement("meta"), { name: "skoop-title-bar" }));
    const script = Object.assign(document.createElement("script"), { src: TITLE_BAR });
    script.dataset.titleBar = "";
    document.head.append(script);
  }
};

export const applyPlatform = (platform: Platform, said: Record<string, unknown> = {}) => {
  const root = document.documentElement;
  if (platform === "browser") {
    delete root.dataset.desktop;
    Object.assign(window, { __TAURI__: undefined, skoopDesktop: undefined });
  } else {
    root.dataset.desktop = platform;
    const { invoke, listen } = shell(said);
    Object.assign(window, {
      skoopDesktop: { ipc: 1, version: "story" },
      __TAURI__: { core: { invoke }, event: { listen } },
      __TAURI_INTERNALS__: { invoke },
    });
  }
  titleBar(platform === "windows");
  lights().hidden = platform !== "macos";
};
