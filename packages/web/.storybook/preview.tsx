import { withThemeByClassName } from "@storybook/addon-themes";
import type { Preview } from "@storybook/react-vite";
import { TooltipProvider } from "@skoop/ui";
import { useLayoutEffect } from "react";
import { domMax, LazyMotion, MotionConfig, MotionGlobalConfig } from "motion/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { usePrefs } from "@/prefs";
import { seed } from "../stories/fixtures";
import { applyPlatform, isPlatform } from "./platform";
import "../src/index.css";

// Under automation (test:stories, screenshots) every motion lands at once:
// axe would otherwise measure contrast on text that is still fading in.
MotionGlobalConfig.skipAnimations = navigator.webdriver;

// What main.tsx and App mount around every screen, with the URL in memory:
// a story's links and navigations stay inside it. `parameters.path` is the
// URL a story starts on.
// The toolbar's Width is the window's; what the app changes at 640 and 1024 shows.
const width = (px: number, height: number, name: string) => ({
  name,
  styles: { width: `${px}px`, height: `${height}px` },
});

const preview: Preview = {
  globalTypes: {
    platform: {
      description: "What is around the page",
      toolbar: {
        title: "Platform",
        icon: "browser",
        dynamicTitle: true,
        items: [
          { value: "browser", title: "Browser" },
          { value: "macos", title: "macOS app" },
          { value: "windows", title: "Windows app" },
        ],
      },
    },
  },
  initialGlobals: { platform: "browser" },
  parameters: {
    a11y: { test: "error" },
    layout: "padded",
    viewport: {
      options: {
        desktop: width(1280, 800, "Desktop, 1280"),
        tablet: width(640, 900, "Tablet, 640"),
        phone: width(390, 844, "Phone, 390"),
      },
    },
  },
  beforeEach: seed,
  decorators: [
    (Story, { parameters, globals }) => {
      const platform = isPlatform(globals.platform) ? globals.platform : "browser";
      applyPlatform(platform, parameters.shell);
      // The app sets the theme from its own setting, so the toolbar's goes there too.
      const theme = globals.theme === "light" ? "light" : "dark";
      useLayoutEffect(() => usePrefs.setState({ theme }), [theme]);
      const url = memoryLocation({ path: typeof parameters.path === "string" ? parameters.path : "/" });
      return (
        <LazyMotion key={platform} strict features={domMax}>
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
