import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { recorded } from "../fixtures";
import { at, REVIEW, Screen, SLOW } from "./screen";

const meta = {
  title: "Review/Title page",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Film: Story = at("/title/tt0000001");
export const Series: Story = at("/title/tt0000002");
export const EpisodesArriving: Story = at("/title/tt0000013");
export const WaitingForPeers: Story = at("/title/tt0000009");
export const NotInTheLibrary: Story = at("/title/tt0000005");
export const ALongTitle: Story = at("/title/tt0000014");
export const ChooseARelease: Story = {
  ...at("/title/tt0000005", { "/api/items/tt0000005/candidates": recorded("/api/items/tt0000007/candidates") }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "More actions" }, SLOW));
    await userEvent.click(await body.findByRole("menuitem", { name: "Choose release" }, SLOW));
    await expect(await body.findByRole("dialog", {}, SLOW)).toBeInTheDocument();
  },
};
