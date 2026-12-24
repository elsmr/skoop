import { withThemeByClassName } from "@storybook/addon-themes";
import type { Preview } from "@storybook/react-vite";
import { createElement } from "react";
import { TooltipProvider } from "../src/tooltip";
import "./preview.css";

const preview: Preview = {
  parameters: { a11y: { test: "error" } },
  decorators: [
    // The app mounts one provider at its root; Badge, Field and Tooltip need it.
    (Story) => createElement(TooltipProvider, null, createElement(Story)),
    withThemeByClassName({ themes: { light: "", dark: "dark" }, defaultTheme: "dark" }),
  ],
};

export default preview;
