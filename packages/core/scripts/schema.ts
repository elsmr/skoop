import * as C from "@skoop/contract";
import { toJsonSchema, toJsonSchemaDefs } from "@valibot/to-json-schema";
import * as v from "valibot";
import { ConfigSchema, SCHEMA_URL } from "../src/config";

// `bun run schema` regenerates every file below; config.test.ts fails when
// one is stale.

// JSON Schema for config.toml, consumed by Taplo (VS Code "Even Better
// TOML", Zed, Helix, Neovim) via the `#:schema` line init writes.
export const configJsonSchema = () => ({
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: SCHEMA_URL,
  title: "skoop config.toml",
  ...toJsonSchema(ConfigSchema, { errorMode: "ignore" }),
});

type Js = ReturnType<typeof toJsonSchema>;
type Def = Js | boolean;

const isSchema = (x: unknown): x is v.GenericSchema =>
  typeof x === "object" && x !== null && "kind" in x && x.kind === "schema";

// Every schema @skoop/contract exports, as a client in another language
// builds against it: query strings are text, bodies are as sent. An ImdbId
// is a custom check JSON Schema cannot express by itself.
export const wireJsonSchema = () => ({
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://raw.githubusercontent.com/elsmr/skoop/main/schema/wire.json",
  title: "skoop wire",
  $defs: toJsonSchemaDefs(
    Object.fromEntries(
      Object.entries(C)
        .flatMap(([name, s]): [string, v.GenericSchema][] => (/^[A-Z]/.test(name) && isSchema(s) ? [[name, s]] : []))
        .toSorted(([a], [b]) => a.localeCompare(b)),
    ),
    {
      errorMode: "ignore",
      typeMode: "input",
      overrideSchema: ({ valibotSchema }) =>
        valibotSchema === C.ImdbId ? { type: "string", pattern: "^tt\\d+$" } : undefined,
    },
  ),
});

const KEYWORDS = new Set(
  "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while".split(
    " ",
  ),
);
// Class names that would shadow what Kotlin code means by them.
const RESERVED = new Set(
  "Any Array Boolean Char Double Error Exception Float Int List Long Map Nothing Number Pair Result Set String Unit".split(
    " ",
  ),
);
const WIDTH = 120;
const pascal = (s: string) => s.replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, c: string) => c.toUpperCase());
const singular = (s: string) =>
  s.endsWith("ies") ? `${s.slice(0, -3)}y` : s.endsWith("s") && !s.endsWith("ss") ? s.slice(0, -1) : s;
const property = (k: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)
    ? KEYWORDS.has(k)
      ? `\`${k}\``
      : k
    : `@SerialName("${k}") ${k.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1")}`;
const stringy = (s: Def) =>
  typeof s !== "boolean" &&
  (typeof s.const === "string" || s.enum?.every((e) => typeof e === "string") || (s.type === "string" && !s.anyOf));

// The discriminating key of a union of objects: the one every option pins to
// a string, as valibot's variant does.
const discriminator = (options: Def[]): string | undefined => {
  const objects = options.flatMap((o) => (typeof o !== "boolean" && o.properties ? [o] : []));
  if (objects.length === 0 || objects.length < options.length) return undefined;
  return Object.keys(objects[0]?.properties ?? {}).find((k) =>
    objects.every((o) => o.properties && stringy(o.properties[k] ?? true)),
  );
};
const tags = (s: Def): string[] =>
  typeof s === "boolean"
    ? []
    : typeof s.const === "string"
      ? [s.const]
      : (s.enum ?? []).flatMap((e) => (typeof e === "string" ? [e] : []));

// Kotlin for the TV app, one kotlinx.serialization class per object schema.
// Picklists stay String so a value a newer daemon adds cannot fail to decode;
// anything JSON Schema leaves open is a JsonElement. Laid out as ktfmt would.
export const wireKotlin = (defs: Record<string, Def>) => {
  const out: string[] = [];
  const anonymous = new Map<string, string>();
  const claimed = new Set(Object.keys(defs));
  const deref = (s: Def): Def => (typeof s !== "boolean" && s.$ref ? (defs[s.$ref.slice(8)] ?? true) : s);
  const isClass = (s: Def) =>
    typeof s !== "boolean" &&
    (s.properties !== undefined || discriminator((s.oneOf ?? s.anyOf ?? []).map(deref)) !== undefined);

  const type = (s: Def, owner: string, field: string): string => {
    if (typeof s === "boolean") return "JsonElement";
    if (s.$ref) {
      const name = s.$ref.slice(8);
      const d = defs[name] ?? true;
      return isClass(d) ? name : type(d, owner, field);
    }
    const options = s.anyOf ?? s.oneOf;
    if (options) {
      const rest = options.filter((o) => typeof o === "boolean" || o.type !== "null");
      const [only] = rest;
      if (only !== undefined && rest.length === 1) return `${type(only, owner, field).replace(/\?$/, "")}?`;
      if (rest.every(stringy)) return "String";
      if (discriminator(rest.map(deref))) return declare(s, owner, field);
      return "JsonElement";
    }
    if (s.const !== undefined || s.enum) return stringy(s) ? "String" : "JsonElement";
    if (s.type === "string") return "String";
    if (s.type === "integer") return (s.maximum ?? 0) > 2 ** 31 - 1 ? "Long" : "Int";
    if (s.type === "number") return "Double";
    if (s.type === "boolean") return "Boolean";
    if (s.type === "array")
      return s.items === undefined || Array.isArray(s.items)
        ? "List<JsonElement>"
        : `List<${type(s.items, owner, singular(field))}>`;
    if (s.type === "object")
      return s.properties
        ? declare(s, owner, field)
        : `Map<String, ${type(s.additionalProperties ?? true, owner, field)}>`;
    return "JsonElement";
  };

  // A nested object with no name of its own is named for its field, or for
  // its owner and field when that name is taken; the same shape twice is one class.
  const declare = (s: Js, owner: string, field: string) => {
    const key = JSON.stringify(s);
    const known = anonymous.get(key);
    if (known) return known;
    const base = pascal(field);
    const free = (n: string) => !claimed.has(n) && !RESERVED.has(n);
    const name =
      [base, `${owner}${base}`, ...[2, 3, 4, 5].map((i) => `${owner}${base}${i}`)].find(free) ?? `${owner}${base}X`;
    claimed.add(name);
    anonymous.set(key, name);
    out.push(render(name, s));
    return name;
  };

  const fields = (s: Js, owner: string, skip?: string) =>
    Object.entries(s.properties ?? {})
      .filter(([k]) => k !== skip)
      .map(([k, p]) => {
        const t = type(p, owner, k);
        const optional = !(s.required ?? []).includes(k) || t.endsWith("?");
        return `val ${property(k)}: ${optional ? `${t.replace(/\?$/, "")}? = null` : t}`;
      });

  const dataClass = (indent: string, annotations: string[], name: string, vals: string[], supertype = "") => {
    const tail = supertype ? ` : ${supertype}` : "";
    if (vals.length === 0) return `${indent}${[...annotations, `data object ${name}${tail}`].join(" ")}`;
    const one = `${indent}${[...annotations, `data class ${name}(${vals.join(", ")})${tail}`].join(" ")}`;
    if (one.length <= WIDTH) return one;
    return [
      ...annotations.map((a) => `${indent}${a}`),
      `${indent}data class ${name}(`,
      ...vals.map((f) => `${indent}  ${f},`),
      `${indent})${tail}`,
    ].join("\n");
  };

  const render = (name: string, s: Js): string => {
    const options = (s.oneOf ?? s.anyOf ?? []).map(deref);
    const key = s.properties ? undefined : discriminator(options);
    if (key === undefined) return dataClass("", ["@Serializable"], name, fields(s, name));
    const subclasses = options.flatMap((o) =>
      typeof o === "boolean"
        ? []
        : tags(o.properties?.[key] ?? true).map((tag) =>
            dataClass(
              "  ",
              ["@Serializable", `@SerialName("${tag}")`],
              pascal(tag),
              fields(o, `${name}${pascal(tag)}`, key),
              name,
            ),
          ),
    );
    return [
      "@Serializable",
      `@JsonClassDiscriminator("${key}")`,
      `sealed interface ${name} {`,
      subclasses.join("\n\n"),
      "}",
    ].join("\n");
  };

  for (const [name, s] of Object.entries(defs)) if (typeof s !== "boolean" && isClass(s)) out.push(render(name, s));
  const body = out.join("\n\n");
  const imports = [
    "kotlinx.serialization.ExperimentalSerializationApi",
    ...(body.includes("@SerialName(") ? ["kotlinx.serialization.SerialName"] : []),
    "kotlinx.serialization.Serializable",
    ...(body.includes("@JsonClassDiscriminator(") ? ["kotlinx.serialization.json.JsonClassDiscriminator"] : []),
    ...(/\bJsonElement\b/.test(body) ? ["kotlinx.serialization.json.JsonElement"] : []),
  ];
  return [
    "// Generated from @skoop/contract by `bun run schema`; change the contract, not this file.",
    "@file:OptIn(ExperimentalSerializationApi::class)",
    "",
    "package io.github.elsmr.skoop.wire",
    "",
    ...imports.map((i) => `import ${i}`),
    "",
    `const val API_LEVEL = ${C.API_LEVEL}`,
    "",
    body,
    "",
  ].join("\n");
};

export const WIRE_JSON = new URL("../../../schema/wire.json", import.meta.url);
export const WIRE_KT = new URL("../../tv/app/src/main/kotlin/io/github/elsmr/skoop/wire/Wire.kt", import.meta.url);

if (import.meta.main) {
  const wire = wireJsonSchema();
  await Bun.write(
    new URL("../../../schema/config.json", import.meta.url),
    `${JSON.stringify(configJsonSchema(), null, 2)}\n`,
  );
  await Bun.write(WIRE_JSON, `${JSON.stringify(wire, null, 2)}\n`);
  await Bun.write(WIRE_KT, wireKotlin(wire.$defs));
  console.log("wrote schema/config.json, schema/wire.json and the TV app's wire/Wire.kt");
}
