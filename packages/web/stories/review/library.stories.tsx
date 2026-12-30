import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { at, REVIEW, Screen, SLOW } from "./screen";

const meta = {
  title: "Review/Library",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Everything: Story = at("/library");
export const Series: Story = at("/series");
export const Filtered: Story = at("/library?genre=Drama&imdb=7");
export const NothingMatches: Story = at("/library?genre=Western");
export const Search: Story = at("/add?q=northern");
export const Activity: Story = at("/activity");
export const Organize: Story = at("/settings/library/organize");
export const Shortcuts: Story = {
  ...at("/library"),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await body.findByRole("heading", { level: 1 }, SLOW);
    await userEvent.keyboard("?");
    const dialog = await body.findByRole("dialog", {}, SLOW);
    // All of it can be reached: what does not fit scrolls.
    await waitFor(() => expect(dialog.getBoundingClientRect().top).toBeGreaterThanOrEqual(0));
  },
};
