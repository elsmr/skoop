import { rm } from "node:fs/promises";

// index.html plus hashed js/css/svg into dist/, which Cloudflare Pages serves.
await rm("dist", { recursive: true, force: true });
const out = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: "./dist",
  minify: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  // Every console.debug and its arguments; the TV logs nothing in a release.
  drop: ["console.debug"],
  publicPath: "/",
  naming: { chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]", entry: "[name].[ext]" },
});
if (!out.success) {
  for (const log of out.logs) console.error(log);
  process.exit(1);
}
for (const o of out.outputs) console.log(o.path.replace(`${process.cwd()}/`, ""), `${(o.size / 1024).toFixed(1)} kB`);
