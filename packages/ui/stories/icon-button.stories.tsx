import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { expect, waitFor, within } from "storybook/test";
import { IconButton } from "../src/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../src/dropdown-menu";

const meta = {
  title: "Atoms/IconButton",
  render: () => (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex items-center gap-2">
        {(["xs", "sm", "default", "lg"] as const).map((size) => (
          <IconButton key={size} size={size} label={`Add, ${size}`}>
            <Plus aria-hidden />
          </IconButton>
        ))}
        <IconButton variant="secondary" size="lg" label="Search" tooltip>
          <Search aria-hidden />
        </IconButton>
        <IconButton variant="secondary" label="Downloads" tooltip>
          <Download aria-hidden />
        </IconButton>
        <IconButton disabled label="Nothing to do">
          <MoreHorizontal aria-hidden />
        </IconButton>
      </div>
      <div className="flex gap-2 rounded-lg bg-scrim p-4">
        <IconButton variant="glass" size="xs" label="More for Harbor Lights">
          <MoreHorizontal aria-hidden />
        </IconButton>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="secondary" size="lg" label="More actions" tooltip>
            <MoreHorizontal aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem variant="destructive">
            <Trash2 />
            Remove from library…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(await within(canvasElement.ownerDocument.body).findByRole("menuitem")).toHaveTextContent("Remove");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(canvasElement.ownerDocument.body).queryByRole("menu")).toBeNull());
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
