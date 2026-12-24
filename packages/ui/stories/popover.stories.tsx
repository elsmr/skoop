import type { Meta, StoryObj } from "@storybook/react-vite";
import { SlidersHorizontal } from "lucide-react";
import { expect, waitFor, within } from "storybook/test";
import { Button, IconButton } from "../src/button";
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from "../src/popover";

const meta = {
  title: "Molecules/Popover",
  parameters: { a11y: { context: "body" } },
  render: () => (
    <div className="flex h-72 items-start gap-6 p-6">
      <Popover>
        <PopoverTrigger asChild>
          <IconButton variant="secondary" label="Filter">
            <SlidersHorizontal aria-hidden />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 space-y-3">
          <p className="text-body font-medium">Filter the shelf</p>
          <p className="text-meta text-muted-foreground">Genre, decade, who is in it and how long it runs.</p>
          <Button size="sm">Show 12 films</Button>
        </PopoverContent>
      </Popover>
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm">
            Where is the code?
          </Button>
        </PopoverTrigger>
        <PopoverContent side="bottom" className="max-w-64 px-3 py-2 text-meta text-muted-foreground">
          Run <code>skoop claim</code> on the machine Skoop runs on.
          <PopoverArrow className="size-2.5 translate-y-[calc(-50%_-_--spacing(0.5))] rotate-45 rounded-xs bg-popover" />
        </PopoverContent>
      </Popover>
    </div>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = body.getByRole("button", { name: "Filter" });
    await userEvent.click(trigger);
    await expect(await body.findByText("Filter the shelf")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
