import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { continueWatching } from "@/library/model";
import { Search } from "@/library/Search";
import { fixture } from "./fixtures";

const meta = {
  title: "Search",
  component: Search,
  args: {
    open: { by: "click" },
    onClose: () => {},
    titles: fixture.titles,
    resume: continueWatching(fixture.titles, fixture.watch),
    actions: {},
    onOpen: () => {},
    onPlay: () => {},
  },
  parameters: { layout: "fullscreen", a11y: { context: "[role=dialog]" } },
} satisfies Meta<typeof Search>;
export default meta;
type Story = StoryObj<typeof meta>;

// Nothing typed: what to pick up, and the qualifiers to try.
export const Empty: Story = {};

// A qualifier half typed: the field completes it from the library's genres.
export const Qualifiers: Story = {
  args: { open: { by: "click", q: "genre:dr" } },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement.ownerDocument.body).findByText(/Drama/)).toBeInTheDocument();
  },
};

// Two films of the same name in the catalogue, told apart by year.
export const Results: Story = {
  args: { open: { by: "click", q: "northern" } },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement.ownerDocument.body).findAllByText("Northern Lights", {}, { timeout: 3000 }),
    ).not.toHaveLength(0);
  },
};
