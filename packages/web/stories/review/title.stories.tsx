import type { Meta, StoryObj } from "@storybook/react-vite";
import { at, REVIEW, Screen } from "./screen";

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
