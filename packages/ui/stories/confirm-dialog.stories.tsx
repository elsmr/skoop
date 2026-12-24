import type { Meta, StoryObj } from "@storybook/react-vite";
import { Trash2 } from "lucide-react";
import { expect, fn, waitFor, within } from "storybook/test";
import { Button } from "../src/button";
import { ConfirmDialog } from "../src/confirm-dialog";

const meta = {
  title: "Molecules/ConfirmDialog",
  component: ConfirmDialog,
  parameters: { a11y: { context: "body" } },
  args: {
    title: "Remove Paper Moons?",
    description:
      "This deletes the file (8.4 GB) from disk. Your watch history stays, and you can add the film again from the catalogue.",
    icon: <Trash2 />,
    confirm: "Remove film",
    cancel: "Keep it",
    onConfirm: fn(),
    children: (
      <Button variant="destructive-ghost" size="sm" icon={<Trash2 />}>
        Remove from library
      </Button>
    ),
  },
} satisfies Meta<typeof ConfirmDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// Enter on open is Cancel; only a click on the verb confirms.
const safe: Story["play"] = async ({ canvasElement, userEvent, args }) => {
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(body.getByRole("button", { name: "Remove from library" }));
  const dialog = await body.findByRole("alertdialog", { name: "Remove Paper Moons?" });
  await expect(within(dialog).getByRole("button", { name: args.cancel })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(body.queryByRole("alertdialog")).toBeNull());
  await expect(args.onConfirm).not.toHaveBeenCalled();
  await userEvent.click(body.getByRole("button", { name: "Remove from library" }));
  await userEvent.click(await body.findByRole("button", { name: args.confirm }));
  await expect(args.onConfirm).toHaveBeenCalledOnce();
};

export const Dark: Story = { play: safe, globals: { theme: "dark" } };
export const Light: Story = { play: safe, globals: { theme: "light" } };

// Open, for the look: the panel as the tile draws it.
export const Open: Story = { args: { defaultOpen: true }, globals: { theme: "dark" } };
export const OpenLight: Story = { args: { defaultOpen: true }, globals: { theme: "light" } };

export const WithoutDescription: Story = {
  args: {
    title: "Remove indexer Halden?",
    description: undefined,
    confirm: "Remove",
    cancel: "Cancel",
    defaultOpen: true,
  },
  globals: { theme: "dark" },
};
