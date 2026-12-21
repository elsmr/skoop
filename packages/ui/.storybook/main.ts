import tailwind from "@tailwindcss/vite";
import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";
import { STORYBOOK } from "../../../scripts/slot";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../stories/*.stories.tsx"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes", "@storybook/addon-vitest"],
  // The app's organisms live in packages/web's Storybook (they need the app);
  // `bun run sb` here starts both, and this sidebar shows them last. Storybook
  // checks the ref once, at start: one not answering then fails CORS later.
  refs: { organisms: { title: "Organisms", url: `http://localhost:${STORYBOOK.web}` } },
  core: { disableTelemetry: true },
  viteFinal: (vite) => mergeConfig(vite, { plugins: [tailwind()] }),
};

export default config;
