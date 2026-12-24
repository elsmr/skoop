import type { Meta, StoryObj } from "@storybook/react-vite";
import { Play, Plus, Trash2 } from "lucide-react";
import { expect } from "storybook/test";
import { Button } from "../src/button";

const VARIANTS = ["default", "secondary", "outline", "ghost", "destructive-ghost"] as const;
const SIZES = ["xs", "sm", "default", "lg"] as const;

const meta = {
  title: "Atoms/Button",
  render: () => (
    <div className="flex flex-col gap-4 p-6">
      {SIZES.map((size) => (
        <div key={size} className="flex flex-wrap items-center gap-2">
          {VARIANTS.map((variant) => (
            <Button key={variant} variant={variant} size={size}>
              {variant}
            </Button>
          ))}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" icon={<Play className="fill-current" />}>
          Resume
        </Button>
        <Button size="lg" variant="secondary">
          Details
        </Button>
        <Button variant="destructive-ghost" size="sm" icon={<Trash2 />}>
          Remove from library
        </Button>
        <Button variant="destructive" icon={<Trash2 />}>
          Remove film
        </Button>
        <Button loading>Saving</Button>
        <Button disabled>Disabled</Button>
        <Button variant="outline" disabled>
          Disabled outline
        </Button>
        {(["icon-xs", "icon-sm", "icon", "icon-lg"] as const).map((size) => (
          <Button key={size} size={size} variant="ghost" aria-label="Add">
            <Plus />
          </Button>
        ))}
      </div>
      <div className="flex gap-2 rounded-lg bg-scrim p-4">
        <Button variant="glass" icon={<Play />}>
          Glass, over a picture
        </Button>
        <Button variant="glass" size="icon" aria-label="Add">
          <Plus />
        </Button>
      </div>
      <div className="flex w-56 flex-col items-start gap-2">
        <Button className="max-w-full">A label far too long for the room it has been given</Button>
        <Button variant="secondary" className="max-w-full">
          A label far too long for the room it has been given
        </Button>
        <Button variant="ghost" className="max-w-full">
          A label far too long for the room it has been given
        </Button>
        <Button variant="destructive-ghost" size="sm" icon={<Trash2 />} className="max-w-full">
          Remove A Winter in Halden and every file it has
        </Button>
      </div>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const first = canvas.getAllByRole("button")[0];
    await expect(first).toHaveFocus();
    await expect(first?.matches(":focus-visible")).toBe(true);
    const [cut, , wrapped] = canvas.getAllByRole("button", { name: /far too long/ });
    if (cut) await userEvent.hover(cut);
    await expect(cut).toHaveAttribute("title", "A label far too long for the room it has been given");
    if (wrapped) await userEvent.hover(wrapped);
    await expect(wrapped).toHaveAttribute("title", "");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
