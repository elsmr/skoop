import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, within } from "storybook/test";
import { Button } from "../src/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../src/sheet";

type Side = "bottom" | "right" | "panel";

const Demo = ({ side }: { side: Side }) => {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex justify-end p-6">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline">Filter</Button>
        </SheetTrigger>
        <SheetContent closeLabel="Close" side={side} className={side === "panel" ? "w-80" : undefined}>
          <SheetHeader>
            <SheetTitle>More filters</SheetTitle>
            <SheetDescription>
              A description long enough to wrap, to show how the header holds more than one line of text.
            </SheetDescription>
          </SheetHeader>
          <SheetFooter className="flex-row justify-between">
            <Button variant="ghost">Reset</Button>
            <Button>Show 6 films</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
};

const meta = {
  title: "Molecules/Sheet",
  parameters: { a11y: { context: "body" } },
  args: { side: "right" },
  render: ({ side }) => <Demo side={side} />,
  play: async ({ canvasElement, userEvent }) => {
    const sheet = within(canvasElement.ownerDocument.body).getByRole("dialog");
    await userEvent.tab();
    const active = canvasElement.ownerDocument.activeElement;
    await expect(sheet.contains(active)).toBe(true);
    await expect(active?.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta<{ side: Side }>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
export const Bottom: Story = { args: { side: "bottom" }, globals: { theme: "dark" } };
export const BottomLight: Story = { args: { side: "bottom" }, globals: { theme: "light" } };
export const Panel: Story = {
  args: { side: "panel" },
  globals: { theme: "dark" },
  play: async (ctx) => {
    await meta.play(ctx);
    const doc = ctx.canvasElement.ownerDocument;
    const trigger = within(ctx.canvasElement)
      .getByRole("button", { name: "Filter", hidden: true })
      .getBoundingClientRect();
    const panel = within(doc.body).getByRole("dialog").getBoundingClientRect();
    await expect(panel.top).toBeGreaterThanOrEqual(trigger.bottom);
    await expect(Math.round(panel.right)).toBe(Math.round(trigger.right));
    await expect(doc.querySelector('[data-slot="sheet-overlay"]')).toBeNull();
  },
};
export const PanelLight: Story = { args: { side: "panel" }, globals: { theme: "light" } };
