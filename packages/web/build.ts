import { rm, writeFile } from "node:fs/promises";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import tailwind from "bun-plugin-tailwind";
import { version } from "./package.json";

// Static asset pack for `skoop extension install`: index.html plus
// hashed js/css. A script because the tailwind plugin is not reachable from
// the bun build CLI. `--pack` also writes the release tarball.
await rm("dist", { recursive: true, force: true });
const out = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: "./dist",
  minify: true,
  splitting: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  // The app routes client-side; asset links must not depend on the page's path.
  publicPath: "/",
  naming: { chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]", entry: "[name].[ext]" },
  plugins: [tailwind],
});
if (!out.success) {
  for (const log of out.logs) console.error(log);
  process.exit(1);
}
// Precompressed siblings; the daemon serves whichever the browser accepts
// (api.ts asset). Brotli at its best setting is slow but runs once, here.
const text = out.outputs.filter((o) => /\.(js|css)$/.test(o.path));
await Promise.all(
  text.map(async (o) => {
    const bytes = new Uint8Array(await o.arrayBuffer());
    await writeFile(`${o.path}.br`, brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
    await writeFile(`${o.path}.gz`, gzipSync(bytes, { level: 9 }));
  }),
);
console.log(out.outputs.map((o) => `${o.path.split("/dist/")[1]}  ${(o.size / 1024).toFixed(1)} kB`).join("\n"));

if (process.argv.includes("--pack")) {
  const tarball = `skoop-web-${version}.tar.gz`;
  await Bun.$`tar -czf ${tarball} -C dist .`;
  console.log(tarball);
}
