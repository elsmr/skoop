// `bun run tokens:check [files…]`: every colour, size, space, radius, shadow, z, duration and easing in the web
// app and @skoop/ui comes from a token (packages/ui/tokens/*.json). Prints file:line, the literal and a token
// when one has the same value; exits 1 on any. A line holding `token-exempt: <why>` is skipped.
import { namespaces } from "../packages/ui/scripts/tokens";

type Hit = { file: string; line: number; literal: string; rule: string; hint?: string };

const SCOPE = /^packages\/(?:web|ui)\/src\/.+\.(?:tsx?|css)$/;
const SKIP = /\.(?:test|stories)\.tsx?$|^packages\/ui\/src\/tokens\.(?:css|ts)$/;

const vars = (css: string) =>
  new Map([...css.matchAll(/^\s*(--[\w-]+):\s*([^;{]+);/gm)].map((m) => [m[1] ?? "", (m[2] ?? "").trim()]));
const ours = vars(await Bun.file("packages/ui/src/tokens.css").text());
const defaults = vars(await Bun.file("packages/ui/node_modules/tailwindcss/theme.css").text());
// Namespaces the reset in tokens.css clears: a Tailwind default there is not generated once it is on.
const reset = namespaces([...ours.keys()]);
const keysIn = (m: Map<string, string>, ns: string) =>
  new Set(
    [...m.keys()]
      .filter((k) => k.startsWith(`--${ns}-`) && !k.includes("--", 2) && namespaces([k])[0] === ns)
      .map((k) => k.slice(ns.length + 3)),
  );

const px = (v: string): number | undefined => {
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(v.trim());
  if (!m) return undefined;
  return Number(m[1]) * (m[2] === "rem" ? 16 : 1);
};
const sameIn = (ns: string, value: string, eq: (a: string, b: string) => boolean = (a, b) => a === b) =>
  [...ours].find(([k, v]) => namespaces([k])[0] === ns && !k.includes("--", 2) && eq(v, value))?.[0];
const nearPx = (a: string, b: string) => px(a) !== undefined && px(a) === px(b);
const plain = (prefix: string, value: number) =>
  [...ours].find(([k, v]) => k.startsWith(prefix) && Number.parseFloat(v) === value)?.[0].slice(2);
const durHint = (ms: number) => plain("--duration-", ms);
const zHint = (z: number) => plain("--z-", z);
const colorHint = (lit: string) => {
  const v = lit.toLowerCase().replace(/^#(\w)(\w)(\w)$/, "#$1$1$2$2$3$3");
  if (v === "#000000" || v === "black") return "scrim";
  if (v === "#ffffff" || v === "white") return "scrim-foreground";
  return [...ours].find(([k, x]) => !k.startsWith("--color-") && x.toLowerCase() === v)?.[0].slice(2);
};

const SPACE =
  /^-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left|start|end|w|h|size|min-[wh]|max-[wh]|translate-[xy]|scroll-[mp][xytrblse]?|indent|basis|leading)$/;
const arbitraryHint = (prefix: string, value: string): string | undefined => {
  if (prefix === "text") {
    const k = sameIn("text", value, nearPx);
    if (k) return `text-${k.slice(7)}`;
  }
  if (prefix.startsWith("rounded")) {
    const k = sameIn("radius", value, nearPx);
    if (k) return `${prefix}-${k.slice(9)}`;
  }
  if (/^(?:max-|min-)?w$/.test(prefix)) {
    const k = sameIn("container", value, nearPx);
    if (k) return `${prefix}-${k.slice(12)}`;
  }
  const n = px(value);
  if (SPACE.test(prefix) && n !== undefined && Number.isInteger(n) && value.endsWith("px")) return `${prefix}-${n / 4}`;
  return undefined;
};

// Tailwind utilities whose value is a theme key, by namespace. A bare `rounded` or `shadow` reads --radius / --shadow.
const UTILS: [RegExp, string][] = [
  [
    /^(?:bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|outline|fill|stroke|from|via|to|decoration|divide|accent|caret|placeholder|shadow|inset-shadow|drop-shadow|text-shadow|inset-ring)-(.+)$/,
    "color",
  ],
  [/^text-(.+)$/, "text"],
  [/^font-(.+)$/, "font"],
  [/^font-(.+)$/, "font-weight"],
  [/^tracking-(.+)$/, "tracking"],
  [/^leading-(.+)$/, "leading"],
  [/^rounded(?:-(?:[trblse]|tl|tr|br|bl|ss|se|es|ee))?(?:-(.+))?$/, "radius"],
  [/^shadow(?:-(.+))?$/, "shadow"],
  [/^inset-shadow-(.+)$/, "inset-shadow"],
  [/^drop-shadow(?:-(.+))?$/, "drop-shadow"],
  [/^text-shadow-(.+)$/, "text-shadow"],
  [/^ease-(.+)$/, "ease"],
  [/^animate-(.+)$/, "animate"],
  [/^(?:backdrop-)?blur(?:-(.+))?$/, "blur"],
  [/^(?:max-w|min-w|w|basis)-(.+)$/, "container"],
];

const notToken = (cls: string): Omit<Hit, "file" | "line"> | undefined => {
  for (const [re, ns] of UTILS) {
    const m = re.exec(cls);
    if (!m || !reset.includes(ns)) continue;
    const key = m[1] ?? "";
    const known = key === "" ? defaults.has(`--${ns}`) : keysIn(defaults, ns).has(key);
    if (!known || keysIn(ours, ns).has(key)) continue;
    const value = defaults.get(key === "" ? `--${ns}` : `--${ns}-${key}`) ?? "";
    const same =
      ns === "color" ? colorHint(key) : sameIn(ns, value, (a, b) => a === b || nearPx(a, b))?.slice(ns.length + 3);
    const stem = key === "" ? cls : cls.slice(0, -key.length);
    return {
      literal: cls,
      rule: ns === "color" ? "palette colour" : `Tailwind ${ns} default`,
      hint: same && `${stem}${key === "" ? "-" : ""}${same}`,
    };
  }
  return undefined;
};

// Brackets in a class: `prefix-[value]` or `[property:value]`; a variant (`data-[state=open]:`) is skipped.
const brackets = (cls: string): { prefix: string; value: string }[] => {
  const out: { prefix: string; value: string }[] = [];
  for (let i = cls.indexOf("["); i !== -1; i = cls.indexOf("[", i + 1)) {
    let depth = 0;
    let j = i;
    for (; j < cls.length; j++) {
      if (cls[j] === "[") depth++;
      else if (cls[j] === "]" && --depth === 0) break;
    }
    const isVariant = cls[j + 1] === ":";
    const before = cls.slice(0, i);
    const prefix = before.endsWith("-") ? (before.split(":").at(-1) ?? "").slice(0, -1) : "";
    if (!isVariant && (prefix !== "" || before === "" || before.endsWith(":")))
      out.push({ prefix, value: cls.slice(i + 1, j) });
    i = j;
  }
  return out;
};
const ALLOWED = new Set(["aspect", "content", "transition", "will-change", "grid-cols", "grid-rows"]);
// What a value may hold without being a literal: tokens, the spacing unit (`--spacing(n)`), fractions of a grid, and
// proportions of the parent, the viewport or the text (%, vh/vw, ch, em).
const tokenish = (v: string) =>
  !/\d/.test(
    v
      .replace(/--spacing\(-?\d*\.?\d+\)|var\(--[\w-]+\)|--[\w-]+/g, "")
      .replace(/(?<![\w.])\d*\.?\d+(?:%|[dsl]?v(?:h|w|min|max)|ch|em)(?![a-z])/g, "")
      .replace(/\b\d*\.?\d+fr\b|\bminmax\(0,/g, ""),
  );

const classHits = (cls: string): Omit<Hit, "file" | "line">[] => {
  const bare = cls.replace(/^!|!$/g, "").split(":").at(-1) ?? "";
  const [base = ""] = bare.split("/");
  const arbitrary = brackets(cls)
    .filter(({ prefix, value }) => {
      const p = prefix.replace(/^-/, "");
      if (ALLOWED.has(p) && (p !== "grid-cols" && p !== "grid-rows" ? true : !/\d(?:px|rem)/.test(value))) return false;
      return /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\((?!from_var\()/i.test(value) || !tokenish(value);
    })
    .map(({ prefix, value }) => ({
      literal: `${prefix ? `${prefix}-` : ""}[${value}]`,
      rule: "arbitrary value",
      hint: arbitraryHint(prefix.replace(/^-/, ""), value),
    }));
  const numeric = /^-?(z|duration|delay)-(\d+)$/.exec(base);
  const n = numeric ? Number(numeric[2]) : 0;
  const num =
    numeric && n !== 0
      ? [
          {
            literal: base,
            rule: `numeric ${numeric[1]}`,
            hint:
              numeric[1] === "z" ? zHint(n) && `z-(--${zHint(n)})` : durHint(n) && `${numeric[1]}-(--${durHint(n)})`,
          },
        ]
      : [];
  const def = base.includes("[") || base.includes("(") ? undefined : notToken(base);
  return [...arbitrary, ...num, ...(def ? [def] : [])];
};

const COLOR =
  /(?<![\w&/-])#(?:[\da-fA-F]{8}|[\da-fA-F]{6}|[\da-fA-F]{3,4})\b|\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\((?![\s_]*from[\s_]+var\()[^)]*\)/g;
const colorHits = (code: string) =>
  [...code.matchAll(COLOR)].map((m) => ({ literal: m[0], rule: "colour literal", hint: colorHint(m[0]) }));

// Strings are where classes live; everything else in a line of TS is code.
const strings = (code: string) =>
  [...code.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map((m) =>
    (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, " "),
  );

const MOTION = [
  [
    /\b(?:duration|delay|stiffness|damping|mass|bounce|visualDuration|restDelta|restSpeed):\s*(?!0(?![\d.]))\d[\d_.]*/g,
    "motion literal",
  ],
  [/\btype:\s*["']spring["']/g, "spring outside @skoop/ui"],
  [/\bease:\s*(?:\[[^\]]*\]|"[^"]*"|'[^']*')/g, "easing outside @skoop/ui"],
  [/\b(?:spring|snappy|SPRING\.\w+)\(\s*\d[\d.]*\)/g, "spring duration literal"],
] as const;
const motionHit = (rule: string, lit: string) => {
  const s = /(\d[\d_.]*)\)?$/.exec(lit)?.[1];
  const ms = s && /duration|delay|spring|snappy|SPRING/.test(lit) ? Number(s.replace(/_/g, "")) * 1000 : undefined;
  return { literal: lit, rule, hint: ms !== undefined ? durHint(ms) && `DUR.${durHint(ms)?.slice(9)}` : undefined };
};

const blank = (s: string) => s.replace(/[^\n]/g, " ");
const withoutComments = (text: string, css: boolean) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(css ? /$^/ : /(^|\s)\/\/.*$/gm, (m, lead: string) => lead + blank(m.slice(lead.length)));

// Numbers in `style={{…}}`, minus what template literals compute.
const styleHits = (code: string): { index: number; literal: string }[] =>
  [...code.matchAll(/style=\{\{/g)].flatMap((m) => {
    const start = (m.index ?? 0) + m[0].length;
    let depth = 2;
    let end = start;
    for (; end < code.length && depth > 0; end++) depth += code[end] === "{" ? 1 : code[end] === "}" ? -1 : 0;
    const body = code.slice(start, end).replace(/\$\{[^}]*\}/g, blank);
    return [...body.matchAll(/(?<![\w.$#-])-?\d*\.?\d+(?:px|rem|em|ms|s|%)?(?![\w.])/g)]
      .filter((n) => !/^-?0(?:\D|$)/.test(n[0]))
      .map((n) => ({ index: start + (n.index ?? 0), literal: n[0] }));
  });

const cssDeclHits = (line: string): Omit<Hit, "file" | "line">[] => {
  const decl = /^\s*([\w-]+)\s*:\s*(.+?);?\s*$/.exec(line);
  if (!decl || line.trim().startsWith("@") || decl[1] === "initial-value") return [];
  const value = (decl[2] ?? "").replace(/var\(--[\w-]+(?:,[^)]*)?\)/g, "");
  const durs = [...value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => {
    const ms = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
    return { literal: m[0], rule: "duration literal", hint: durHint(ms) && `var(--${durHint(ms)})` };
  });
  const lens = [...value.matchAll(/(?<![\w.#-])-?(\d*\.?\d+)(px|rem|em)\b/g)]
    .filter((m) => Number(m[1]) !== 0)
    .map((m) => ({ literal: m[0], rule: "length literal" }));
  const eases = [...value.matchAll(/cubic-bezier\([^)]*\)|\bease(?:-in-out|-in|-out)?\b/g)].map((m) => ({
    literal: m[0],
    rule: "easing literal",
  }));
  const z =
    decl[1] === "z-index" && /^\s*-?[1-9]/.test(value)
      ? [{ literal: value.trim(), rule: "z literal", hint: zHint(Number(value)) && `var(--${zHint(Number(value))})` }]
      : [];
  return [...durs, ...lens, ...eases, ...z];
};

const scan = (file: string, text: string): Hit[] => {
  const css = file.endsWith(".css");
  const raw = text.split("\n");
  const code = withoutComments(text, css);
  const lines = code.split("\n");
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;
  const perLine = lines.flatMap((l, i) => {
    const classes = css
      ? (/^\s*@apply\s+(.+?);?\s*$/.exec(l)?.[1] ?? "").split(/\s+/)
      : strings(l).flatMap((s) => s.split(/\s+/));
    const found = [
      ...colorHits(l),
      ...classes.filter(Boolean).flatMap(classHits),
      ...(css
        ? /^\s*@apply/.test(l)
          ? []
          : cssDeclHits(l)
        : MOTION.flatMap(([re, rule]) => [...l.matchAll(re)].map((m) => motionHit(rule, m[0])))),
    ];
    // A colour inside a reported class is that class's finding.
    const own = found.filter(
      (h) => !found.some((o) => o !== h && o.literal.includes(h.literal) && o.literal !== h.literal),
    );
    return own.map((h) => ({ ...h, file, line: i + 1 }));
  });
  const style = css
    ? []
    : styleHits(code).map((h) => ({ file, line: lineOf(h.index), literal: h.literal, rule: "style number" }));
  return [...perLine, ...style]
    .filter((h) => !(raw[h.line - 1] ?? "").includes("token-exempt:"))
    .toSorted((a, b) => a.line - b.line);
};

// Self-check: proportions and the spacing unit pass, pixels do not.
const PASS = [
  "max-w-[calc(100%-(--spacing(8)))]",
  "translate-y-[calc(-50%-(--spacing(0.5)))]",
  "max-w-[calc(100%_-_--spacing(8))]",
  "h-[clamp(--spacing(75),34vw,--spacing(105))]",
  "underline-offset-[0.28em]",
  "[--ring:oklch(from_var(--scrim-foreground)_l_c_h/60%)]",
];
const FAIL = ["[--ring:oklch(0.5_0_0/60%)]", "h-[3px]", "w-[min(520px,48%)]", "w-[calc(100%-2px)]"];
const wrong = [...PASS.filter((c) => classHits(c).length > 0), ...FAIL.filter((c) => classHits(c).length === 0)];
if (wrong.length > 0) {
  console.error(`tokens:check misjudges ${wrong.join(" ")}`);
  process.exit(2);
}

const args = Bun.argv.slice(2);
const files = (args.length > 0 ? args : [...new Bun.Glob("packages/{web,ui}/src/**/*.{ts,tsx,css}").scanSync()])
  .filter((f) => SCOPE.test(f) && !SKIP.test(f))
  .toSorted();
const hits = (await Promise.all(files.map(async (f) => scan(f, await Bun.file(f).text())))).flat();
for (const h of hits) console.log(`${h.file}:${h.line}  ${h.literal}${h.hint ? `  → ${h.hint}` : ""}  (${h.rule})`);
console.log(
  hits.length === 0
    ? `tokens: ${files.length} file(s), nothing hard-coded`
    : `\n${hits.length} literal(s) in ${new Set(hits.map((h) => h.file)).size} file(s)`,
);
process.exit(hits.length === 0 ? 0 : 1);
