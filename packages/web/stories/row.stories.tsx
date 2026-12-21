import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { TitleCard } from "@/library/TitleCard";
import { Row } from "@/shared/row";
import { fixture } from "./fixtures";

// One Tab stop: the arrow keys move between cards (keys.ts roving/rowKeyNav).
const meta = {
  title: "Row",
  render: () => (
    <div className="px-12">
      <Row title="Movies" more="/movies">
        {fixture.titles
          .filter((t) => t.kind === "movie")
          .map((t) => (
            <TitleCard key={t.imdbId} t={t} caption="active" />
          ))}
      </Row>
    </div>
  ),
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Resting: Story = {};

export const ArrowKeys: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const cards = within(canvasElement)
      .getAllByRole("link")
      .filter((a) => a.hasAttribute("data-card"));
    await userEvent.tab();
    await userEvent.tab();
    await expect(cards[0]).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(cards[1]).toHaveFocus();
  },
};
