import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { Button } from "../src/button";
import { Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogIcon,
  DialogTitle,
} from "../src/dialog";

const meta = {
  title: "Molecules/Dialog",
  parameters: { a11y: { context: "body" } },
  render: () => (
    <Dialog open>
      <DialogContent closeLabel="Close" className="sm:max-w-md">
        <DialogHeader>
          <DialogIcon tone="destructive">
            <Trash2 />
          </DialogIcon>
          <DialogTitle>Remove Paper Moons?</DialogTitle>
          <DialogDescription>
            This deletes the file (8.4 GB) from disk. Your watch history stays, and you can add the film again from the
            catalogue.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary">Keep it</Button>
          <Button variant="destructive" icon={<Trash2 />}>
            Remove film
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const dialog = within(canvasElement.ownerDocument.body).getByRole("dialog");
    await userEvent.tab();
    const active = canvasElement.ownerDocument.activeElement;
    await expect(dialog.contains(active)).toBe(true);
    await expect(active?.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
