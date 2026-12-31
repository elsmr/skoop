import { posix } from "node:path";

// Failures are values here: return err(...) or wrap in attempt(...) instead.
// User-facing prose lives in packages/web/messages; JSX carries none of its own.
// Two words separated by a space, or one lowercase word, is prose; single tokens
// (product names, "CC", "vlc://{url}") and anything in <code>/<kbd>/<option> are not.
const PROSE = /[A-Za-z]{2,}\s+[A-Za-z]{2,}|^\s*[a-z]{3,}\s*$/;
const TEXT_ATTRS = new Set(["aria-label", "placeholder", "title", "label", "hint", "heading", "description", "alt"]);
const VERBATIM = new Set(["code", "kbd", "option", "pre"]);

// Which workspace packages each package may import, by specifier. `types` are
// allowed only as `import type`: the browser bundles must never pull in server code.
const PACKAGES = {
  std: {},
  contract: { deps: ["@skoop/std/result"] },
  cast: { deps: ["@skoop/contract", "@skoop/std/result"] },
  subtitles: {},
  core: { deps: ["@skoop/contract", "@skoop/rqbit", "@skoop/std/backoff", "@skoop/std/result", "@skoop/std/test"] },
  api: { deps: ["@skoop/contract", "@skoop/core", "@skoop/core/test", "@skoop/cast", "@skoop/std/result"] },
  cli: {
    deps: [
      "@skoop/contract",
      "@skoop/core",
      "@skoop/api",
      "@skoop/web/dist/embed",
      "@skoop/web/package.json",
      "@skoop/std/result",
    ],
  },
  web: {
    deps: [
      "@skoop/contract/ids",
      "@skoop/contract/keys",
      "@skoop/std/backoff",
      "@skoop/std/result",
      "@skoop/subtitles",
      "@skoop/ui",
    ],
    types: ["@skoop/contract"],
  },
  receiver: { deps: ["@skoop/subtitles"], types: ["@skoop/contract"] },
  // The design system knows nothing of the app: no routes, messages or app aliases.
  ui: { deps: ["@skoop/std/result", "@skoop/std/test"], bans: ["@/", "wouter", "@inlang/paraglide-js"] },
};
// What contract and std may take from npm. Other frontends and plugins build
// against the contract, and everything builds on std, so both stay this small.
const EXTERNALS = { contract: ["valibot", "bun:test"], std: ["neverthrow", "bun:test"] };

// Inside core, directories are layers: which ones each may import. A top-level
// file is a layer of its own (`config` is config.ts). Tests are outside the graph.
const BASE = ["log", "telemetry", "backoff", "auth", "files"];
const CORE = {
  log: ["telemetry"],
  telemetry: [],
  backoff: [],
  auth: ["files"],
  files: [],
  vocabulary: ["vocabulary"],
  plan: [...BASE, "vocabulary", "plan"],
  adapters: [...BASE, "vocabulary", "plan", "adapters"],
  config: ["adapters", "plan"],
  db: [...BASE, "db"],
  flow: [...BASE, "vocabulary", "plan", "adapters", "config", "db", "flow"],
};
// adapters/index.ts builds the adapters from config; no other adapter reads it.
const CORE_FILES = { "adapters/index": ["config"] };

const coreLayer = (rel) => rel.split("/")[0].replace(/\.tsx?$/, "");

const checkImport = (context, node, source, typeOnly) => {
  const file = context.filename;
  const pkg = /packages\/([^/]+)\/(?:src|scripts)\/(.*)$/.exec(file);
  if (!pkg) return;
  const [, name, rel] = pkg;
  const rules = PACKAGES[name];
  if (!rules) return;
  const report = (message) => context.report({ node, message });
  if (source.startsWith("@skoop/")) {
    if (rules.deps?.includes(source)) return;
    if (typeOnly && rules.types?.includes(source)) return;
    return report(
      rules.types?.includes(source)
        ? `${name} may only \`import type\` from ${source}`
        : `${name} may not import ${source} (see PACKAGES in lint/skoop.js)`,
    );
  }
  if (rules.bans?.some((b) => source.startsWith(b))) return report(`${name} may not import app code (${source})`);
  const externals = EXTERNALS[name];
  if (externals && !source.startsWith(".") && !externals.includes(source))
    return report(`${name} depends only on ${externals.join(", ")}`);
  if (name !== "core" || /\.test\.tsx?$/.test(rel)) return;
  if (coreLayer(rel) === "vocabulary" && /^(node:fs|bun:sqlite)/.test(source))
    return report("vocabulary is pure: no filesystem, no database");
  if (!source.startsWith(".")) return;
  const target = posix.normalize(posix.join(posix.dirname(rel), source));
  if (target.startsWith("../")) return;
  const from = coreLayer(rel);
  const to = coreLayer(target);
  const allowed = CORE[from];
  if (!allowed || from === to) return;
  // A client moves torrents, files and bytes; which file is which episode is plan's call.
  if (rel.startsWith("adapters/downloaders/") && (to === "plan" || to === "vocabulary"))
    return report("downloaders know torrents, files and peers; titles are decided in plan and flow");
  const own = CORE_FILES[rel.replace(/\.tsx?$/, "")] ?? [];
  if (!allowed.includes(to) && !own.includes(to)) return report(`core/${from} may not import core/${to}`);
  if (from === "flow" && to === "adapters" && !/^adapters(\/index)?$/.test(target.replace(/\.tsx?$/, "")))
    report("flow talks to adapters through ../adapters (index) and the ports in @skoop/contract");
};

const typeOnlyImport = (node) =>
  node.importKind === "type" || (node.specifiers.length > 0 && node.specifiers.every((s) => s.importKind === "type"));

const tag = (node) =>
  node?.type === "JSXElement" && node.openingElement.name.type === "JSXIdentifier"
    ? node.openingElement.name.name
    : undefined;

export default {
  meta: { name: "skoop" },
  rules: {
    "no-throw": {
      create: (context) => ({
        ThrowStatement: (node) => context.report({ node, message: "return err(...) instead of throwing" }),
      }),
    },
    layers: {
      create: (context) => ({
        ImportDeclaration: (node) => checkImport(context, node, node.source.value, typeOnlyImport(node)),
        ExportNamedDeclaration: (node) =>
          node.source && checkImport(context, node, node.source.value, node.exportKind === "type"),
        ExportAllDeclaration: (node) => checkImport(context, node, node.source.value, node.exportKind === "type"),
        ImportExpression: (node) =>
          node.source.type === "Literal" && checkImport(context, node, node.source.value, false),
      }),
    },
    "no-jsx-literals": {
      create: (context) => ({
        JSXText: (node) => {
          if (VERBATIM.has(tag(node.parent))) return;
          if (PROSE.test(node.value)) context.report({ node, message: "text in JSX goes through messages/en.json" });
        },
        JSXAttribute: (node) => {
          const name = node.name.type === "JSXIdentifier" ? node.name.name : undefined;
          if (!name || !TEXT_ATTRS.has(name)) return;
          if (node.value?.type === "Literal" && typeof node.value.value === "string" && PROSE.test(node.value.value))
            context.report({ node: node.value, message: `${name} text goes through messages/en.json` });
        },
      }),
    },
  },
};
