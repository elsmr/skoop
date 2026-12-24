import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";

// The app's organisms, rendered from the real components with captured
// fixtures. Dev-only: nothing here is reachable from src, so none of it
// reaches dist. packages/ui's Storybook composes this one as "Organisms".
const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../stories/*.stories.tsx"],
  staticDirs: [{ from: "../stories/fixtures/images", to: "/images" }],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes", "@storybook/addon-vitest"],
  core: { disableTelemetry: true },
  viteFinal: (vite) =>
    mergeConfig(vite, {
      plugins: [tailwind()],
      resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    }),
};

export default config;
