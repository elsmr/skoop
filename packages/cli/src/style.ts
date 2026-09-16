// FORCE_COLOR wins either way (docker logs, CI); otherwise a terminal that has not opted out.
export const color =
  process.env.FORCE_COLOR !== undefined
    ? process.env.FORCE_COLOR !== "0"
    : Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const enabled = color;

const wrap =
  (open: number, close = 39) =>
  (s: string) =>
    enabled ? `\x1b[${open}m${s}\x1b[${close}m` : s;

export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  green: wrap(32),
  yellow: wrap(33),
  red: wrap(31),
  cyan: wrap(36),
};

export const mark = {
  ok: c.green("✓"),
  ask: c.yellow("?"),
  same: c.dim("="),
  skip: c.red("!"),
  warn: c.yellow("!"),
  fail: c.red("✗"),
};

export const section = (title: string, lines: string[]) => (lines.length ? [c.dim(`── ${title} ──`), ...lines] : []);

// OSC 8 hyperlink; terminals without support render the plain text.
export const link = (text: string, url: string) => (enabled ? `\x1b]8;;${url}\x07${text}\x1b]8;;\x07` : text);

export const imdb = (id: string) => link(id, `https://www.imdb.com/title/${id}/`);
