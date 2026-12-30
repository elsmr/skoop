import type { DownloadRow, ItemDetail, MediaItem } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// S01E03 as a person reads it, the way the TV writes it: S1 E3; a season pack's S01 is S1, anything else as is.
export const shortKey = (key: string) => key.replace(/^S0*(\d+)$/, "S$1").replace(/^S0*(\d+)E0*(\d+)$/, "S$1 E$2");
// Episode keys in the order to watch them, specials last, as the daemon has them (core byAiring).
export const byAiring = (a: string, b: string) =>
  Number(a.startsWith("S00")) - Number(b.startsWith("S00")) || a.localeCompare(b);
// Providers call an episode without a title "Episode 3", which beside its number would only say it twice.
export const ownTitle = (title: string | undefined) => (title && !/^episode \d+$/i.test(title) ? title : undefined);
// The same episode read aloud: "season 1, episode 3, The Long Way Down".
export const episodeInWords = (key: string, title?: string) => {
  const [, season, episode] = /^S(\d+)E(\d+)$/.exec(key) ?? [];
  if (season === undefined || episode === undefined) return key;
  const place =
    Number(season) === 0
      ? msg.special_in_words({ episode: Number(episode) })
      : msg.episode_in_words({ season: Number(season), episode: Number(episode) });
  const own = ownTitle(title);
  return own ? msg.episode_in_words_titled({ episode: place, title: own }) : place;
};

// "2008–2013" for a show that ended, "2008–" while it runs; a bare year otherwise.
export const years = (item: Pick<MediaItem, "kind" | "year" | "status">, lastAired?: string) => {
  if (item.year === undefined || item.kind !== "series") return item.year;
  if (item.status === "continuing") return `${item.year}–`;
  const end = lastAired?.slice(0, 4);
  return item.status === "ended" && end && Number(end) !== item.year ? `${item.year}–${end}` : item.year;
};

// ISO date of the newest episode a show has aired, for the end of its year range.
export const lastAired = (detail: Pick<ItemDetail, "seasons"> | undefined) =>
  detail?.seasons
    .flatMap((s) => s.episodes)
    .flatMap((e) => e.aired ?? [])
    .toSorted()
    .at(-1);

// "1h 48m", "48m", "2h". Intl.DurationFormat is Baseline 2025; older browsers get the English shape.
export const duration = (d: { hours?: number; minutes?: number; seconds?: number }) =>
  typeof Intl.DurationFormat === "function"
    ? new Intl.DurationFormat(getLocale(), { style: "narrow" }).format(d)
    : [d.hours ? `${d.hours}h` : "", d.minutes ? `${d.minutes}m` : "", d.seconds ? `${d.seconds}s` : ""]
        .filter(Boolean)
        .join(" ");
export const runtime = (min: number | undefined) =>
  min === undefined
    ? undefined
    : min === 0
      ? duration({ minutes: 0 })
      : duration({ hours: Math.floor(min / 60), minutes: min % 60 });

const unit = (u: string) =>
  new Intl.NumberFormat(getLocale(), { style: "unit", unit: u, minimumFractionDigits: 1, maximumFractionDigits: 1 });
// Decimal units, as disks and torrent clients count. Bytes are spelled out: Intl's short form is a bare "byte".
const SIZE_UNITS = ["kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
export const size = (bytes: number | undefined) => {
  if (bytes === undefined) return "";
  if (bytes < 1e3)
    return new Intl.NumberFormat(getLocale(), { style: "unit", unit: "byte", unitDisplay: "long" }).format(bytes);
  const step = Math.min(Math.floor(Math.log10(bytes) / 3), SIZE_UNITS.length);
  return new Intl.NumberFormat(getLocale(), {
    style: "unit",
    unit: SIZE_UNITS[step - 1],
    maximumFractionDigits: 1,
  }).format(bytes / 1e3 ** step);
};
export const mbs = (bps: number | undefined) => (bps ? unit("megabyte-per-second").format(bps / 1e6) : "");
export const list = (xs: string[]) => new Intl.ListFormat(getLocale(), { type: "unit" }).format(xs);
export const percent = (ratio: number) => new Intl.NumberFormat(getLocale(), { style: "percent" }).format(ratio);
// Up to `max` names, then how many more.
export const some = (xs: string[], max: number) =>
  xs.length > max ? msg.list_and_more({ list: list(xs.slice(0, max)), count: xs.length - max }) : list(xs);
// A calendar day (YYYY-MM-DD) as "3 Mar 2024", in the viewer's order.
export const date = (iso: string) =>
  new Date(`${iso}T00:00`).toLocaleDateString(getLocale(), { year: "numeric", month: "short", day: "numeric" });
// "40s", "12m", "2h 20m": a time left, coarse on purpose.
export const left = (s: number) => {
  if (s < 90) return duration({ seconds: Math.round(s) });
  const m = Math.round(s / 60);
  if (m < 60) return duration({ minutes: m });
  return duration({ hours: Math.floor(m / 60), minutes: m % 60 });
};
// A release's source as people write it.
export const SOURCE: Record<NonNullable<DownloadRow["quality"]["source"]>, string> = {
  remux: "Remux",
  bluray: "Blu-ray",
  web: "WEB",
  hdtv: "HDTV",
  dvd: "DVD",
  cam: "CAM",
};
export const eta = (j: DownloadRow) => {
  const t = j.torrent;
  if (!t?.rateDown || !t.sizeBytes) return "";
  return left(((1 - t.progress) * t.sizeBytes) / t.rateDown);
};
// Timestamps arrive as ISO 8601 (Response.json of a Date).
export const ago = (ts: string, now = Date.now()) => {
  const s = Math.max(0, (now - Date.parse(ts)) / 1000);
  const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: "auto", style: "narrow" });
  if (s < 60) return rtf.format(0, "second");
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
  if (s < 86_400) return rtf.format(-Math.floor(s / 3600), "hour");
  return rtf.format(-Math.floor(s / 86400), "day");
};
