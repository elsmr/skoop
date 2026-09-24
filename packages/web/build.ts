import { readdir, rm, writeFile } from "node:fs/promises";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import tailwind from "bun-plugin-tailwind";
import { compileMessages } from "./i18n";

// index.html plus hashed js/css, and dist/embed.js, which imports every one
// of them as a file so the cli binary carries them (api.ts serves them from
// memory; cli/src/web.d.ts is its type). A script because the tailwind
// plugin is not reachable from the bun build CLI.
await rm("dist", { recursive: true, force: true });
await compileMessages();
const out = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: "./dist",
  minify: true,
  splitting: true,
  sourcemap: "linked",
  define: { "process.env.NODE_ENV": '"production"' },
  // Every console.debug and its arguments, not just the output: releases carry no debug lines.
  drop: ["console.debug"],
  // The app routes client-side; asset links must not depend on the page's path.
  publicPath: "/",
  naming: { chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]", entry: "[name].[ext]" },
  plugins: [tailwind],
});
if (!out.success) {
  for (const log of out.logs) console.error(log);
  process.exit(1);
}
// The maps ride in the binary too, so they carry names and positions but
// not the sources themselves: stack traces read, at a quarter of the size.
const maps = out.outputs.filter((o) => o.path.endsWith(".map"));
await Promise.all(
  maps.map(async (o) => {
    const { sourcesContent: _, ...map }: { sourcesContent?: string[] } = JSON.parse(await o.text());
    await writeFile(o.path, JSON.stringify(map));
  }),
);
// Precompressed siblings; the daemon serves whichever the browser accepts
// (api.ts asset). Brotli at its best setting is slow but runs once, here.
const text = out.outputs.filter((o) => /\.(js|css|map)$/.test(o.path));
await Promise.all(
  text.map(async (o) => {
    const bytes = new Uint8Array(await Bun.file(o.path).arrayBuffer());
    await writeFile(`${o.path}.br`, brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
    await writeFile(`${o.path}.gz`, gzipSync(bytes, { level: 9 }));
  }),
);
const names = (await readdir("dist")).toSorted();
await writeFile(
  "dist/embed.js",
  [
    ...names.map((n, i) => `import f${i} from "./${n}" with { type: "file" };`),
    "export default {",
    ...names.map((n, i) => `  ${JSON.stringify(n)}: f${i},`),
    "};",
    "",
  ].join("\n"),
);
console.log(out.outputs.map((o) => `${o.path.split("/dist/")[1]}  ${(o.size / 1024).toFixed(1)} kB`).join("\n"));
