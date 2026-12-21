import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { useWatch } from "@/api/watch";
import { TitleCard } from "@/library/TitleCard";
import { fixture, title } from "./fixtures";

const meta = {
  title: "TitleCard",
  component: TitleCard,
  decorators: [
    (Story) => (
      <ul className="w-72 list-none p-4">
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof TitleCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Resting: Story = { args: { t: title("Sixteen Below") } };

export const Focused: Story = {
  args: { t: title("Sixteen Below") },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.tab();
    await expect(within(canvasElement).getByRole("link")).toHaveFocus();
  },
};

// `dev` is 42% into Harbor Lights.
export const Progress: Story = { args: { t: title("Harbor Lights"), resume: true } };

// A season pack still coming in; three of six episodes are on disk.
export const Downloading: Story = { args: { t: title("Tidewater Hollow") } };

// No peers: the download sits at 0%.
export const Stalled: Story = { args: { t: title("Orbital Decay") } };

export const Watched: Story = {
  args: { t: title("Paper Moons") },
  beforeEach: () => {
    const watch = fixture.watch;
    if (!watch) return;
    const at = new Date().toISOString();
    useWatch.setState({
      watch: {
        ...watch,
        rows: [
          ...watch.rows,
          { imdbId: "tt0000006", key: "movie", position: 0, duration: null, watched: true, updatedAt: at },
        ],
      },
    });
  },
};

// The card menu, opened from the keyboard as Shift+F10 does.
export const Menu: Story = {
  args: { t: title("Harbor Lights") },
  parameters: {
    a11y: { context: "[data-radix-popper-content-wrapper]" },
  },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await within(canvasElement.ownerDocument.body).findByRole("menu");
    await userEvent.keyboard("{ArrowDown}");
    await expect(menu.contains(canvasElement.ownerDocument.activeElement)).toBe(true);
  },
};
