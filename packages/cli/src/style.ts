// FORCE_COLOR wins either way (docker logs, CI); otherwise a terminal that has not opted out.
export const color =
  process.env.FORCE_COLOR !== undefined
    ? process.env.FORCE_COLOR !== "0"
    : // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- isTTY is undefined off a terminal, whatever its type says
      Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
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

// "Harbor Lights (2017)"
export const titled = (i: { title: string; year?: number }) => `${i.title}${i.year ? ` (${i.year})` : ""}`;

// Rows carry Instants; the daemon's /health carries their ISO strings.
const here = (ts: Temporal.Instant | string) =>
  (typeof ts === "string" ? Temporal.Instant.from(ts) : ts).toZonedDateTimeISO(Temporal.Now.timeZoneId());
const pad2 = (n: number) => String(n).padStart(2, "0");

// Local wall-clock for logs: "09-14 21:47".
export const local = (ts: Temporal.Instant | string) => {
  const z = here(ts);
  return `${pad2(z.month)}-${pad2(z.day)} ${pad2(z.hour)}:${pad2(z.minute)}`;
};

// "just now", "12m ago", "5h ago", "3d ago", then a date: precise enough
// to answer "when?" at a glance, short enough for a column.
export const ago = (ts: Temporal.Instant | string, now = Temporal.Now.instant()) => {
  const then = here(ts);
  const nowHere = here(now);
  const d = nowHere.since(then, { largestUnit: "days" });
  if (d.sign < 0 || (d.days === 0 && d.hours === 0 && d.minutes === 0)) return "just now";
  if (d.days === 0 && d.hours === 0) return `${d.minutes}m ago`;
  if (d.days === 0) return `${d.hours}h ago`;
  if (d.days < 7) return `${d.days}d ago`;
  const month = then.toLocaleString("en", { month: "short" });
  return `${month} ${then.day}${then.year === nowHere.year ? "" : ` ${then.year}`}`;
};
