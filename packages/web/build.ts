import { rm } from "node:fs/promises";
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
console.log(out.outputs.map((o) => `${o.path.split("/dist/")[1]}  ${(o.size / 1024).toFixed(1)} kB`).join("\n"));

if (process.argv.includes("--pack")) {
  const tarball = `skoop-web-${version}.tar.gz`;
  await Bun.$`tar -czf ${tarball} -C dist .`;
  console.log(tarball);
}
