// In every page on Windows and Linux: the shell's shortcuts, and in a page that
// says it leaves room for them (<meta name="skoop-title-bar">), the window's
// buttons: on Windows the frame's own, which goes; on both the app's menu.
// A page without the tag, as an older server's, keeps the system's frame.
//
// For the page: `data-window-buttons` on <html> while they are there, and
// `--window-buttons`, how wide they are. From it: `--toolbar-h`, their height;
// `--window-buttons-color`, and to hide them until hovered
// `--window-buttons-opacity` with `--window-buttons-events`.
(() => {
  const root = () => document.documentElement;
  const mac = () => root().dataset.desktop === "macos";
  // Refused on a page that is no server's, where there is nobody to tell.
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args).catch(() => undefined);
  const own = (cmd) => invoke(`plugin:window|${cmd}`);

  addEventListener(
    "keydown",
    (e) => {
      if (mac() || !e.ctrlKey || e.altKey || e.metaKey) return;
      const cmd =
        !e.shiftKey && e.key === ","
          ? "open_settings"
          : e.shiftKey && e.key.toLowerCase() === "s"
            ? "switch_server"
            : undefined;
      if (!cmd) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) void invoke(cmd);
    },
    true,
  );

  const WIDTH = 44;
  const CSS = `
    :host {
      position: fixed;
      z-index: 2147483647;
      top: 0;
      right: 0;
      display: flex;
      height: var(--toolbar-h, 40px);
      color: var(--window-buttons-color, var(--foreground));
      opacity: var(--window-buttons-opacity, 1);
      pointer-events: var(--window-buttons-events, auto);
      transition: opacity 0.3s;
    }
    :host([hidden]) { display: none; }
    :host(:is(:hover, :focus-within)) { opacity: 1; pointer-events: auto; }
    button {
      display: grid;
      place-items: center;
      width: ${WIDTH}px;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      outline: none;
    }
    button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    button:active { background: color-mix(in srgb, currentColor 20%, transparent); }
    button:focus-visible { box-shadow: inset 0 0 0 2px currentColor; }
    .close:hover { background: #c42b1c; color: #fff; }
    .close:active { background: #b3271c; color: #fff; }
    svg { fill: none; stroke: currentColor; }
  `;
  const ICONS = {
    menu: "M1 5h.01M5 5h.01M9 5h.01",
    minimize: "M0 5.5h10",
    maximize: "M.5 .5h9v9h-9z",
    restore: "M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2",
    close: "M.5 .5l9 9M9.5 .5l-9 9",
  };

  const icon = (name) => {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[name]);
    if (name === "menu") {
      path.setAttribute("stroke-width", "2");
      path.setAttribute("stroke-linecap", "round");
    }
    svg.setAttribute("viewBox", "0 0 10 10");
    svg.setAttribute("width", "10");
    svg.setAttribute("height", "10");
    svg.setAttribute("aria-hidden", "true");
    svg.append(path);
    return svg;
  };
  const button = (name, label, onclick) => {
    const b = Object.assign(document.createElement("button"), {
      type: "button",
      className: name,
      title: label,
      onclick,
    });
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    return b;
  };

  const draw = () => {
    if (mac() || !document.querySelector('meta[name="skoop-title-bar"]')) return;
    const menu = button("menu", "Skoop menu", () => {
      const { left, bottom } = menu.getBoundingClientRect();
      void invoke("app_menu", { x: left, y: bottom });
    });
    menu.setAttribute("aria-haspopup", "menu");
    const maximize = button("maximize", "Maximize", () => own("internal_toggle_maximize"));
    const frame = [
      button("minimize", "Minimize", () => own("minimize")),
      maximize,
      button("close", "Close", () => own("close")),
    ];
    // As in any window: the keyboard has Alt+Space and Alt+F4.
    frame.forEach((b) => (b.tabIndex = -1));
    const buttons = root().dataset.desktop === "windows" ? [menu, ...frame] : [menu];

    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    // A <style> would need the page's CSP to allow it.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
    shadow.append(...buttons);
    // Pressing one takes no focus and closes nothing that a click outside closes.
    host.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    host.addEventListener("pointerdown", (e) => e.stopPropagation());
    document.addEventListener("fullscreenchange", () => (host.hidden = document.fullscreenElement !== null));

    const resized = async () => {
      const name = (await own("is_maximized")) === true ? "restore" : "maximize";
      const label = name === "restore" ? "Restore" : "Maximize";
      maximize.replaceChildren(icon(name));
      maximize.title = label;
      maximize.setAttribute("aria-label", label);
    };
    if (buttons.includes(maximize)) {
      addEventListener("resize", () => void resized());
      void resized();
    }

    root().style.setProperty("--window-buttons", `${buttons.length * WIDTH}px`);
    root().dataset.windowButtons = "";
    root().append(host);
    void invoke("own_title_bar");
    // Back from the webview's cache it is a new page to the shell, but no script runs again.
    addEventListener("pageshow", (e) => {
      if (e.persisted) void invoke("own_title_bar");
    });
  };
  // Parsed, but before the page's own scripts and the first paint of what they render.
  if (document.readyState === "loading") document.addEventListener("readystatechange", draw, { once: true });
  else draw();
})();
