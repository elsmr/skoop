import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../src/hover-card";
import { MediaRow } from "../src/media-row";

const Thumb = () => <span className="block aspect-video rounded-sm bg-accent" />;

const meta = {
  title: "Molecules/HoverCard",
  parameters: { a11y: { context: "body" } },
  render: () => (
    <div className="h-80 p-6 text-body text-muted-foreground">
      Directed by{" "}
      <HoverCard defaultOpen openDelay={0}>
        <HoverCardTrigger asChild>
          <a href="#ines-varga" className="text-foreground underline underline-offset-2">
            Ines Varga
          </a>
        </HoverCardTrigger>
        <HoverCardContent align="start" className="w-75 p-2">
          <div className="px-2 pt-1.5 pb-2 text-meta font-medium">More from Ines Varga</div>
          <div className="p-1.5">
            <MediaRow thumb={<Thumb />} title="Paper Moons" meta="2019 · 1h 48m" />
          </div>
          <div className="p-1.5">
            <MediaRow thumb={<Thumb />} title="Sixteen Below" meta="2021 · 2h 2m" />
          </div>
        </HoverCardContent>
      </HoverCard>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const heading = await body.findByText("More from Ines Varga");
    await waitFor(() => expect(heading).toBeVisible());
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
