import { addons } from "storybook/manager-api";

// Whole screens want the height; the panel button brings it back for a story.
addons.setConfig({
  layoutCustomisations: {
    showPanel: (state: { storyId?: string }, shown: boolean) => (state.storyId?.startsWith("review-") ? false : shown),
  },
});
