import type { Meta, StoryObj } from "@storybook/react-vite";
import { MoreHorizontal, Play } from "lucide-react";
import { expect } from "storybook/test";
import { Button, IconButton } from "../src/button";
import { MediaRow } from "../src/media-row";

const Thumb = ({ hue }: { hue: number }) => (
  <div
    className="aspect-video rounded-sm"
    style={{ backgroundImage: `linear-gradient(160deg, oklch(0.5 0.1 ${hue}), oklch(0.25 0.05 ${hue + 60}))` }}
  />
);

const meta = {
  title: "Molecules/MediaRow",
  render: () => (
    <div className="flex w-96 flex-col gap-4 p-6">
      <MediaRow thumb={<Thumb hue={40} />} title="Harbor Lights" meta="2017 · 1h 35m" />
      <MediaRow
        thumb={<Thumb hue={200} />}
        title="A title long enough that it has to be cut off at the edge of the row"
        meta="And a line under it that is just as long, so it is cut off too"
      />
      <MediaRow
        size="md"
        thumb={<Thumb hue={280} />}
        title="Tidewater Hollow"
        trailing={
          <>
            <Button variant="secondary" size="xs" icon={<Play className="fill-current" />}>
              E04
            </Button>
            <IconButton size="xs" label="Actions for Tidewater Hollow">
              <MoreHorizontal aria-hidden />
            </IconButton>
          </>
        }
      >
        <p className="mt-0.5 text-meta text-muted-foreground">3 of 6 episodes ready · E04 plays now · about 38s left</p>
      </MediaRow>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const play = canvas.getByRole("button", { name: "E04" });
    await expect(play).toHaveFocus();
    await expect(play.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
