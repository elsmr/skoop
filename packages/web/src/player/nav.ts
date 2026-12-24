// Moving between the player's controls, the same way a remote does on a TV:
// zones above one another, marked `data-zone`, and in a panel its rows.
export type Zone = "controls" | "scrub" | "chips" | "center" | "top" | "panel";
const ZONES: readonly string[] = ["controls", "scrub", "chips", "center", "top", "panel"] satisfies Zone[];
const isZone = (s: string | undefined): s is Zone => s !== undefined && ZONES.includes(s);

const active = (shell: HTMLElement) => {
  const a = shell.ownerDocument.activeElement;
  return a instanceof HTMLElement && shell.contains(a) ? a : undefined;
};
const shown = (el: Element) => el.getClientRects().length > 0 && el.closest("[inert]") === null;
const all = (shell: HTMLElement, selector: string) =>
  [...shell.querySelectorAll<HTMLElement>(selector)].filter((el) => shown(el));

// Where the keyboard is; nowhere until Tab puts it somewhere.
export const zoneOf = (shell: HTMLElement): Zone | undefined => {
  const zone = active(shell)?.closest<HTMLElement>("[data-zone]")?.dataset.zone;
  return isZone(zone) ? zone : undefined;
};
export const isOn = (shell: HTMLElement, name: string) => active(shell)?.dataset.nav === name;

// The first of these there is takes focus; false when none is on screen.
export const focusOn = (shell: HTMLElement | null, ...names: string[]) => {
  const el = shell && names.flatMap((n) => all(shell, `[data-nav="${n}"], [data-zone="${n}"][tabindex="0"]`))[0];
  el?.focus({ preventScroll: true });
  return el !== undefined && el !== null;
};

const along = (els: HTMLElement[], at: number, by: 1 | -1) => els[Math.min(els.length - 1, Math.max(0, at + by))];
// To the next button in the zone focus is in.
export const moveAcross = (shell: HTMLElement, by: 1 | -1) => {
  const buttons = all(shell, `[data-zone="${zoneOf(shell)}"] button`);
  along(
    buttons,
    buttons.findIndex((b) => b === active(shell)),
    by,
  )?.focus({ preventScroll: true });
};

// A row's one focus stop: the row itself, or the control in it.
const FOCUSABLE = "[tabindex='0']"; // token-exempt: a selector, not a class
const stop = (row: HTMLElement) =>
  row.tabIndex >= 0 ? row : (row.querySelector<HTMLElement>(FOCUSABLE) ?? row.querySelector("button"));
const enter = (row: HTMLElement | undefined, block: ScrollLogicalPosition) => {
  if (!row) return;
  stop(row)?.focus({ preventScroll: true });
  row.scrollIntoView({ block });
};
export const moveRow = (shell: HTMLElement, by: 1 | -1) => {
  const rows = all(shell, '[data-zone="panel"] [data-row]');
  // One without rows is only read.
  if (rows.length === 0) return shell.querySelector('[data-zone="panel"]')?.scrollBy({ top: by * 60 });
  enter(
    along(
      rows,
      rows.findIndex((r) => r.contains(active(shell) ?? null)),
      by,
    ),
    "nearest",
  );
};
// A panel opens on what is on now, else at its top.
export const enterPanel = (shell: HTMLElement | null) => {
  const rows = shell ? all(shell, '[data-zone="panel"] [data-row]') : [];
  enter(rows.find((r) => r.dataset.current !== undefined) ?? rows[0], "center");
};
