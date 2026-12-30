import { addons } from "storybook/manager-api";

// Whole screens want the height; the toolbar brings the panel back.
addons.setConfig({ showPanel: false });
