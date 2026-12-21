import type { Meta, StoryObj } from "@storybook/react-vite";
import { Check, Layers, Play, RotateCcw, Trash2 } from "lucide-react";
import { expect, within } from "storybook/test";
import { Button } from "../src/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../src/dropdown-menu";

const meta = {
  title: "Molecules/DropdownMenu",
  parameters: { a11y: { context: "[data-radix-popper-content-wrapper]" } },
  render: () => (
    <div className="p-6">
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">More actions</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Sixteen Below</DropdownMenuLabel>
          <DropdownMenuGroup>
            <DropdownMenuItem>
              <Play className="fill-current" />
              Play
              <DropdownMenuShortcut>P</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem>
              <RotateCcw />
              From the beginning
              <DropdownMenuShortcut>⇧P</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem>
              <Check />
              Mark as watched
              <DropdownMenuShortcut>W</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <Layers />
            Choose version…
            <DropdownMenuShortcut>V</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>An item whose label is long enough to need the whole width of the menu</DropdownMenuItem>
          <DropdownMenuItem disabled>Disabled</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked>Follow</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="1080p">
            <DropdownMenuRadioItem value="1080p">1080p</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="4k">4K</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Version</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Remux</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive">
            <Trash2 />
            Remove from library…
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const menu = within(canvasElement.ownerDocument.body).getByRole("menu");
    await userEvent.keyboard("{ArrowDown}");
    const active = canvasElement.ownerDocument.activeElement;
    await expect(menu.contains(active)).toBe(true);
    await expect(active?.getAttribute("role")).toBe("menuitem");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
