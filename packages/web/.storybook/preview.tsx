import { withThemeByClassName } from "@storybook/addon-themes";
import type { Preview } from "@storybook/react-vite";
import { TooltipProvider } from "@skoop/ui";
import { domMax, LazyMotion, MotionConfig, MotionGlobalConfig } from "motion/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { seed } from "../stories/fixtures";
import "../src/index.css";

// Under automation (test:stories, screenshots) every motion lands at once:
// axe would otherwise measure contrast on text that is still fading in.
MotionGlobalConfig.skipAnimations = navigator.webdriver;

// What main.tsx and App mount around every screen, with the URL in memory:
// a story's links and navigations stay inside it. `parameters.path` is the
// URL a story starts on.
const preview: Preview = {
  parameters: {
    a11y: { test: "error" },
    layout: "padded",
  },
  beforeEach: seed,
  decorators: [
    (Story, { parameters }) => {
      const url = memoryLocation({ path: typeof parameters.path === "string" ? parameters.path : "/" });
      return (
        <LazyMotion strict features={domMax}>
          <MotionConfig reducedMotion="user">
            <Router hook={url.hook} searchHook={url.searchHook}>
              <TooltipProvider>
                <Story />
              </TooltipProvider>
            </Router>
          </MotionConfig>
        </LazyMotion>
      );
    },
    withThemeByClassName({ themes: { light: "", dark: "dark" }, defaultTheme: "dark" }),
  ],
};

export default preview;
