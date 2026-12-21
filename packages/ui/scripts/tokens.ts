// tokens/*.json (W3C DTCG 2025.10) → src/tokens.css, src/tokens.ts and the TV's Tokens.kt.
// Pure until the last lines, so the freshness test and the Tokens story can import it.
import { err, fail, ok, Result, type R } from "@skoop/std/result";
import base from "../tokens/base.json";
import dark from "../tokens/theme.dark.json";
import light from "../tokens/theme.light.json";

type Token = { path: string[]; type: string; value: unknown; ext: unknown; description?: string };
export type Theme = "light" | "dark";
type Rgba = [number, number, number, number];
export type Swatch = { name: string; css: string; rgba: Rgba; description?: string };

const NS = "io.github.elsmr.skoop";
const KT = "../tv/app/src/main/kotlin/io/github/elsmr/skoop/ui/Tokens.kt";
const HEADER = "generated — edit packages/ui/tokens/*.json, then `bun run --cwd packages/ui tokens`";

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNums = (x: unknown): x is number[] => Array.isArray(x) && x.every((n) => typeof n === "number");
const nums = (x: unknown, len: number, at: string): R<number[]> =>
  isNums(x) && x.length === len ? ok(x) : err(fail("tokens", `${at}: expected ${len} numbers`));

const flatten = (group: unknown, path: string[] = [], type = ""): Token[] => {
  if (!isObj(group)) return [];
  const t = typeof group.$type === "string" ? group.$type : type;
  if ("$value" in group) {
    const ext = isObj(group.$extensions) ? group.$extensions[NS] : undefined;
    const description = typeof group.$description === "string" ? group.$description : undefined;
    return [{ path, type: t, value: group.$value, ext, description }];
  }
  return Object.entries(group)
    .filter(([k]) => !k.startsWith("$"))
    .flatMap(([k, v]) => flatten(v, [...path, k], t));
};

const ALIAS = /^\{(.+)\}$/;
const resolve = (tokens: Token[]): R<Token[]> => {
  const byPath = new Map(tokens.map((t) => [t.path.join("."), t]));
  const follow = (t: Token, seen: string[]): R<Token> => {
    const target = typeof t.value === "string" ? ALIAS.exec(t.value)?.[1] : undefined;
    if (target === undefined) return ok(t);
    const next = byPath.get(target);
    if (!next || seen.includes(target))
      return err(fail("tokens", `${t.path.join(".")}: ${next ? "alias cycle" : "unknown alias"} {${target}}`));
    return follow(next, [...seen, target]).map((r) => ({ ...t, value: r.value }));
  };
  return Result.combine(tokens.map((t) => follow(t, [])));
};

const themeTokens = (theme: Theme): R<Token[]> => {
  const over = flatten(theme === "dark" ? dark : light);
  const keys = new Set(over.map((t) => t.path.join(".")));
  return resolve([...over, ...flatten(base).filter((t) => !keys.has(t.path.join(".")))]);
};

// --- colour -----------------------------------------------------------------

type Color = { space: "srgb" | "oklch"; c: number[]; alpha: number; hex?: string };

const toHex = (rgb: number[]) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

const color = (x: unknown, at: string): R<Color> => {
  if (!isObj(x) || (x.colorSpace !== "srgb" && x.colorSpace !== "oklch"))
    return err(fail("tokens", `${at}: expected a colour in srgb or oklch`));
  const space: Color["space"] = x.colorSpace;
  const alpha = typeof x.alpha === "number" ? x.alpha : 1;
  const hex = typeof x.hex === "string" ? x.hex : undefined;
  return nums(x.components, 3, at).andThen((c) =>
    hex !== undefined && space === "srgb" && toHex(c) !== hex
      ? err(fail("tokens", `${at}: hex ${hex} is not its components (${toHex(c)})`))
      : ok({ space, c, alpha, hex }),
  );
};

// Björn Ottosson's OKLab → linear sRGB.
const oklchToSrgb = ([l, ch, h]: number[]): number[] => {
  const hr = ((h ?? 0) * Math.PI) / 180;
  const a = (ch ?? 0) * Math.cos(hr);
  const b = (ch ?? 0) * Math.sin(hr);
  const L = l ?? 0;
  const l3 = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
  return lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
};

const rgba = (k: Color): Rgba => {
  const [r = 0, g = 0, b = 0] = k.space === "srgb" ? k.c : oklchToSrgb(k.c);
  return [r, g, b, k.alpha];
};

const pct = (a: number) => `${Math.round(a * 1000) / 10}%`;
const cssColor = (k: Color) => {
  const a = k.alpha < 1 ? ` / ${pct(k.alpha)}` : "";
  if (k.space === "oklch") return `oklch(${k.c.join(" ")}${a})`;
  return a ? `rgb(${k.c.map((v) => Math.round(v * 255)).join(" ")}${a})` : (k.hex ?? toHex(k.c));
};

const ktColor = (k: Color) => {
  const [r, g, b, a] = rgba(k);
  return `Color(0x${toHex([a, r, g, b]).slice(1).toUpperCase()})`;
};

const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgba) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

// WCAG contrast of `fg` composited over an opaque `bg`.
export const contrast = (fg: Rgba, bg: Rgba): number => {
  const mix = (f: number, b: number) => f * fg[3] + b * (1 - fg[3]);
  const a = luminance([mix(fg[0], bg[0]), mix(fg[1], bg[1]), mix(fg[2], bg[2]), 1]);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

// --- other values -------------------------------------------------------------

const dimension = (x: unknown, at: string): R<{ value: number; unit: "px" | "rem" }> =>
  isObj(x) && typeof x.value === "number" && (x.unit === "px" || x.unit === "rem")
    ? ok({ value: x.value, unit: x.unit })
    : err(fail("tokens", `${at}: expected a dimension in px or rem`));

const ms = (x: unknown, at: string): R<number> =>
  isObj(x) && typeof x.value === "number" && (x.unit === "ms" || x.unit === "s")
    ? ok(x.unit === "s" ? x.value * 1000 : x.value)
    : err(fail("tokens", `${at}: expected a duration`));

const GENERIC = new Set([
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
]);

// A layer's colour may alias a themed colour, at its own `alpha` or at the colour's, so the shadow follows the theme.
// No spread is a drop-shadow, which takes none.
const shadowLayer = (v: unknown, at: string): R<string> => {
  if (!isObj(v)) return err(fail("tokens", `${at}: expected a shadow`));
  const alias = typeof v.color === "string" ? ALIAS.exec(v.color)?.[1] : undefined;
  const name = alias?.startsWith("color.") ? `var(--${alias.slice(6)})` : undefined;
  const paint: R<string> =
    name === undefined
      ? color(v.color, `${at}.color`).map(cssColor)
      : ok(typeof v.alpha === "number" ? `oklch(from ${name} l c h / ${pct(v.alpha)})` : name);
  return Result.combine(
    ["offsetX", "offsetY", "blur", ...(v.spread === undefined ? [] : ["spread"])].map((k) =>
      dimension(v[k], `${at}.${k}`).map((d) => (d.value === 0 ? "0" : `${d.value}${d.unit}`)),
    ),
  ).andThen((dims) => paint.map((p) => [...(v.inset === true ? ["inset"] : []), ...dims, p].join(" ")));
};

const cssValue = (t: Token): R<string> => {
  const at = t.path.join(".");
  switch (t.type) {
    case "color":
      return color(t.value, at).map(cssColor);
    case "dimension":
      return dimension(t.value, at).map((d) => `${d.value}${d.unit}`);
    case "duration":
      return ms(t.value, at).map((v) => `${v}ms`);
    case "number":
    case "fontWeight":
      return typeof t.value === "number"
        ? ok(`${t.value}${t.path.at(-1) === "letter-spacing" ? "em" : ""}`)
        : err(fail("tokens", `${at}: expected a number`));
    case "cubicBezier":
      return nums(t.value, 4, at).map((v) => `cubic-bezier(${v.join(", ")})`);
    case "fontFamily":
      return Array.isArray(t.value)
        ? ok(t.value.map((f) => (GENERIC.has(String(f)) ? String(f) : `"${String(f)}"`)).join(", "))
        : err(fail("tokens", `${at}: expected a list of families`));
    case "shadow":
      return Result.combine((Array.isArray(t.value) ? t.value : [t.value]).map((v) => shadowLayer(v, at))).map(
        (layers) => layers.join(", "),
      );
    default:
      return err(fail("tokens", `${at}: no CSS for $type ${t.type}`));
  }
};

// --- outputs ------------------------------------------------------------------

const camel = (s: string) => s.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
const under = (tokens: Token[], group: string) => tokens.filter((t) => t.path[0] === group);
const decls = (lines: string[]) => lines.map((l) => `  ${l}`).join("\n");

// Tailwind namespaces where one fits; plain variables (used as `duration-(--duration-fast)`) where none does.
// The named spacing scale is --space-*: --spacing-md would also turn max-w-md into 1rem.
const cssName = (path: string[]): string => {
  const [group, ...rest] = path;
  const name = rest.join("-");
  switch (group) {
    case "spacing":
      return name === "unit" ? "--spacing" : `--space-${name}`;
    case "font":
      return rest[0] === "family" ? `--font-${rest.slice(1).join("-")}` : `--font-weight-${rest.slice(1).join("-")}`;
    case "text":
      return rest[1] === "size" ? `--text-${rest[0]}` : `--text-${rest[0]}--${rest[1]}`;
    case "easing":
      return `--ease-${name}`;
    case "layout":
      return name === "container-page" ? "--container-page" : `--${name}`;
    default:
      return `--${group}-${name}`;
  }
};

const springVar = (name: string) => `--ease-spring${name === "base" ? "" : `-${name}`}`;

const springs = (): R<{ name: string; ms: number; bounce: number; linear: number[] }[]> =>
  Result.combine(
    under(flatten(base), "spring").map((t) => {
      const at = t.path.join(".");
      const ext = t.ext;
      const bounce = isObj(ext) ? ext.bounce : undefined;
      return Result.combine([ms(t.value, at), nums(isObj(ext) ? ext.linear : undefined, 21, `${at} linear`)]).andThen(
        ([d, linear]) =>
          typeof bounce === "number" && typeof d === "number" && Array.isArray(linear)
            ? ok({ name: t.path[1] ?? "", ms: d, bounce, linear })
            : err(fail("tokens", `${at}: expected bounce and linear in $extensions`)),
      );
    }),
  );

// Clears Tailwind's defaults in each namespace we define, so a class like text-sm or bg-zinc-900 is simply not
// generated. Spacing stays: its numeric scale is the --spacing unit.
export const RESET = true;
// Longest first: --font-weight-bold is font-weight, not font.
const TW = [
  "font-weight",
  "inset-shadow",
  "drop-shadow",
  "text-shadow",
  "container",
  "tracking",
  "leading",
  "animate",
  "radius",
  "shadow",
  "color",
  "font",
  "text",
  "ease",
  "blur",
];

// The Tailwind theme namespaces among these variable names, e.g. "text" for --text-body.
export const namespaces = (names: string[]): string[] => [
  ...new Set(names.flatMap((n) => TW.find((ns) => n.startsWith(`--${ns}-`)) ?? [])),
];

const tokensCss = (lightT: Token[], darkOwn: Token[], rest: Token[]): R<string> => {
  const colors = (ts: Token[]) =>
    Result.combine(ts.map((t) => cssValue(t).map((v) => `--${t.path.slice(1).join("-")}: ${v};`)));
  return Result.combine([
    colors(under(lightT, "color")),
    colors(darkOwn),
    Result.combine(rest.map((t) => cssValue(t).map((v) => `${cssName(t.path)}: ${v};`))),
    springs(),
  ]).map(([root, dk, theme, sp]) => {
    const linear = sp.map((s) => `${springVar(s.name)}: linear(\n${s.linear.map((n) => `    ${n}`).join(",\n")}\n  );`);
    const mapped = under(lightT, "color").map((t) => {
      const n = t.path.slice(1).join("-");
      return `--color-${n}: var(--${n});`;
    });
    const reset = namespaces([...mapped, ...theme].map((d) => d.slice(0, d.indexOf(":"))));
    return [
      `/* ${HEADER} */`,
      "@custom-variant dark (&:is(.dark *));",
      "",
      ...(RESET ? [`@theme {\n${decls(reset.map((ns) => `--${ns}-*: initial;`))}\n}`, ""] : []),
      `:root {\n${decls(root)}\n}`,
      "",
      `.dark {\n${decls(dk)}\n}`,
      "",
      `@theme inline {\n${decls(mapped)}\n}`,
      "",
      `@theme static {\n${decls([...theme, ...linear])}\n}`,
      "",
    ].join("\n");
  });
};

const tokensTs = (rest: Token[]): R<string> =>
  Result.combine([
    Result.combine(
      under(rest, "duration").map((t) =>
        ms(t.value, t.path.join(".")).map((v) => `  ${camel(t.path[1] ?? "")}: ${v / 1000},`),
      ),
    ),
    Result.combine(
      under(rest, "easing").map((t) =>
        nums(t.value, 4, t.path.join(".")).map((v) => `  ${camel(t.path[1] ?? "")}: [${v.join(", ")}],`),
      ),
    ),
    springs(),
  ]).map(([dur, ease, sp]) => {
    const names = [...rest.map((t) => cssName(t.path)), ...sp.map((s) => springVar(s.name))];
    const keys = (ns: string) =>
      names
        .filter((n) => TW.find((t) => n.startsWith(`--${t}-`)) === ns && !n.includes("--", 2))
        .map((n) => JSON.stringify(n.slice(ns.length + 3)));
    const theme = namespaces(names)
      .filter((ns) => ns !== "color")
      .map((ns) => `  ${/^\w+$/.test(ns) ? ns : JSON.stringify(ns)}: [${keys(ns).join(", ")}],`);
    return [
      `// ${HEADER}`,
      "",
      "// Seconds, as motion takes them.",
      `export const DUR = {\n${dur.join("\n")}\n} as const;`,
      "",
      `export const EASE = {\n${ease.join("\n")}\n} as const;`,
      "",
      "// motion's duration-based spring takes its damping ratio as 1 − bounce.",
      `export const SPRING = {\n${sp
        .map(
          (s) =>
            `  ${camel(s.name)}: (duration = ${s.ms / 1000}) => ({ type: "spring", duration, bounce: ${s.bounce} }) as const,`,
        )
        .join("\n")}\n};`,
      "",
      "// tailwind-merge's theme: our keys in each Tailwind namespace, so cn() knows text-meta is a size, not a colour.",
      `export const THEME = {\n${theme.join("\n")}\n};`,
      "",
    ].join("\n");
  });

const tokensKt = (lightT: Token[], darkT: Token[], rest: Token[]): R<string> => {
  const palette = (ts: Token[]) =>
    Result.combine(
      under(ts, "color").map((t) =>
        color((isObj(t.ext) ? t.ext.tv : undefined) ?? t.value, t.path.join(".")).map(
          (k) => `    val ${camel(t.path.slice(1).join("-"))} = ${ktColor(k)}`,
        ),
      ),
    );
  return Result.combine([
    palette(lightT),
    palette(darkT),
    Result.combine(
      under(rest, "radius").map((t) =>
        dimension(t.value, t.path.join(".")).map(
          (d) => `    val ${camel(t.path[1] ?? "")} = ${d.unit === "rem" ? d.value * 16 : d.value}.dp`,
        ),
      ),
    ),
    Result.combine(
      under(rest, "duration").map((t) =>
        ms(t.value, t.path.join(".")).map((v) => `    const val ${camel(t.path[1] ?? "")} = ${v}`),
      ),
    ),
    Result.combine(
      under(rest, "easing").map((t) =>
        nums(t.value, 4, t.path.join(".")).map(
          (v) => `    val ${camel(t.path[1] ?? "")} = CubicBezierEasing(${v.map((n) => `${n}f`).join(", ")})`,
        ),
      ),
    ),
  ]).map(([lt, dk, radius, dur, ease]) =>
    [
      `// ${HEADER}`,
      "package io.github.elsmr.skoop.ui",
      "",
      "import androidx.compose.animation.core.CubicBezierEasing",
      "import androidx.compose.ui.graphics.Color",
      "import androidx.compose.ui.unit.dp",
      "",
      "// Where the TV draws a colour differently from the web, Dark carries the TV's value.",
      "object Tokens {",
      `  object Light {\n${lt.join("\n")}\n  }`,
      "",
      `  object Dark {\n${dk.join("\n")}\n  }`,
      "",
      `  object Radius {\n${radius.join("\n")}\n  }`,
      "",
      "  // Milliseconds.",
      `  object Duration {\n${dur.join("\n")}\n  }`,
      "",
      `  object Easing {\n${ease.join("\n")}\n  }`,
      "}",
      "",
    ].join("\n"),
  );
};

// The colours of one theme, resolved, for the Tokens story.
export const swatches = (theme: Theme): R<Swatch[]> =>
  themeTokens(theme).andThen((ts) =>
    Result.combine(
      under(ts, "color").map((t) =>
        color(t.value, t.path.join(".")).map((k) => ({
          name: t.path.slice(1).join("-"),
          css: cssColor(k),
          rgba: rgba(k),
          description: t.description,
        })),
      ),
    ),
  );

// Paths relative to packages/ui → file contents.
export const generate = (): R<Record<string, string>> =>
  Result.combine([themeTokens("light"), themeTokens("dark")]).andThen(([lightT, darkT]) => {
    // Every colour that differs, not only dark's own: a nested .dark (the player's popovers) re-reads them all.
    const lightCss = new Map(under(lightT, "color").map((t) => [t.path.join("."), cssValue(t).unwrapOr("")]));
    const darkOwn = under(darkT, "color").filter((t) => cssValue(t).unwrapOr("") !== lightCss.get(t.path.join(".")));
    const rest = lightT.filter((t) => t.path[0] !== "color" && t.path[0] !== "spring");
    return Result.combine([tokensCss(lightT, darkOwn, rest), tokensTs(rest), tokensKt(lightT, darkT, rest)]).map(
      ([css, ts, kt]) => ({ "src/tokens.css": css, "src/tokens.ts": ts, [KT]: kt }),
    );
  });

if (import.meta.main) {
  const files = generate();
  if (files.isErr()) {
    console.error(files.error.message);
    process.exit(1);
  }
  await Promise.all(
    Object.entries(files.value).map(([path, text]) => Bun.write(new URL(`../${path}`, import.meta.url), text)),
  );
}
