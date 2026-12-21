import type { Meta, StoryObj } from "@storybook/react-vite";
import { ActivitySheet } from "@/activity/Activity";
import { fixture } from "./fixtures";

// Tidewater Hollow arriving (E04 plays while it downloads), Orbital Decay
// stalled at 0%, and what finished lately.
const meta = {
  title: "Downloads tray",
  component: ActivitySheet,
  args: { open: true, onOpenChange: () => {}, snap: fixture.snapshot, onOpen: () => {} },
  parameters: { layout: "fullscreen", a11y: { context: "[role=dialog]" } },
} satisfies Meta<typeof ActivitySheet>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
