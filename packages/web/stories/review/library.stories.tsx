import type { Meta, StoryObj } from "@storybook/react-vite";
import { at, REVIEW, Screen } from "./screen";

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
