import { dirname } from "node:path";
import { compile, Features } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import type { BunPlugin } from "bun";

// Tailwind for Bun.build (build.ts) and the dev server (bunfig.toml), on the
// installed tailwindcss so the app and Storybook (@tailwindcss/vite) build the
// same CSS; bun-plugin-tailwind bundles its own, older copy. A stylesheet that
// uses no Tailwind is left to Bun. Every load compiles and scans afresh: a
// class edited in a component reaches the CSS on the dev server's next rebuild.
const ROOTED = Features.AtApply | Features.JsPluginCompat | Features.ThemeFunction | Features.Utilities;

const plugin: BunPlugin = {
  name: "tailwind",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async ({ path, defer }) => {
      if (path.includes("/node_modules/")) return undefined;
      const css = await Bun.file(path).text();
      const compiler = await compile(css, { base: dirname(path), shouldRewriteUrls: true, onDependency: () => {} });
      if (!(compiler.features & ROOTED)) return undefined;
      const { root } = compiler;
      const own = root === "none" ? [] : [{ ...(root ?? { base: import.meta.dir, pattern: "**/*" }), negated: false }];
      // Candidates from every module, including the ones Bun has not loaded yet.
      await defer();
      const candidates =
        compiler.features & Features.Utilities ? new Scanner({ sources: [...own, ...compiler.sources] }).scan() : [];
      return { contents: compiler.build(candidates), loader: "css" };
    });
  },
};

export default plugin;
