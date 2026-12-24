import type { Meta, StoryObj } from "@storybook/react-vite";
import { Film } from "lucide-react";
import { expect } from "storybook/test";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "../src/command";

const meta = {
  title: "Molecules/Command",
  render: () => (
    <div className="w-96 p-6">
      <Command className="rounded-lg border bg-popover" label="Search">
        <CommandInput placeholder="Search" />
        <CommandList>
          <CommandEmpty>Nothing found.</CommandEmpty>
          <CommandGroup heading="In your library">
            <CommandItem>
              <Film />
              Harbor Lights
              <CommandShortcut>↵</CommandShortcut>
            </CommandItem>
            <CommandItem>A title long enough that it runs to the edge of the list and past it</CommandItem>
            <CommandItem disabled>Disabled</CommandItem>
          </CommandGroup>
          <CommandGroup heading="Add">
            <CommandItem>The Cartographer's Daughter</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const input = canvas.getByRole("combobox");
    await expect(input).toHaveFocus();
    await expect(input.matches(":focus-visible")).toBe(true);
    await userEvent.keyboard("{ArrowDown}");
    await expect(canvas.getByRole("option", { name: /^A title long/ })).toHaveAttribute("aria-selected", "true");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
