import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig, type Plugin } from "vite";
import { compileMessages } from "../i18n";

// An edit to the texts shows as one to a component does.
const messages: Plugin = {
  name: "skoop-messages",
  configureServer: (server) => {
    const texts = fileURLToPath(new URL("../messages", import.meta.url));
    server.watcher.add(texts);
    server.watcher.on("change", (file) => {
      if (!file.startsWith(texts)) return;
      // A typecheck may be compiling them at the same moment; what it writes shows as well.
      compileMessages().catch((e: unknown) => console.error("texts not compiled", e));
    });
  },
};

// The app's organisms, rendered from the real components with captured
// fixtures. Dev-only: nothing here is reachable from src, so none of it
// reaches dist. packages/ui's Storybook composes this one as "Organisms".
const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../stories/**/*.stories.tsx"],
  staticDirs: [
    { from: "../stories/fixtures/images", to: "/images" },
    // One still picture for whatever a player story plays.
    { from: "../stories/fixtures/media", to: "/media/tt0000002/S01E02" },
    { from: "../stories/fixtures/media", to: "/media/tt0000002/S01E03" },
  ],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes", "@storybook/addon-vitest"],
  core: { disableTelemetry: true },
  features: { sidebarOnboardingChecklist: false },
  // Review in the order a person meets the screens.
  storySorts: [
    {
      order: [
        "Review",
        ["Connect", "Sign in", "Setup", "Home", "Library", "Title page", "Player", "Settings", "Indexers"],
      ],
    },
  ],
  viteFinal: (vite) =>
    mergeConfig(vite, {
      plugins: [tailwind(), messages],
      resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    }),
};

export default config;
