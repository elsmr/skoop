import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { Chip } from "../src/chip";

const NEXT = { off: "include", include: "exclude", exclude: "off" } as const;
const PRESSED = { off: false, include: true, exclude: "exclude" } as const;

const Genre = () => {
  const [s, setS] = useState<keyof typeof NEXT>("off");
  return (
    <Chip pressed={PRESSED[s]} count={12} onClick={() => setS(NEXT[s])}>
      Drama
    </Chip>
  );
};

const Seasons = () => {
  const [n, setN] = useState(1);
  return (
    <div className="flex gap-1.5">
      {[1, 2, 3].map((x) => (
        <Chip key={x} variant="ghost" pressed={x === n} onClick={() => setN(x)}>
          Season {x}
        </Chip>
      ))}
    </div>
  );
};

const meta = {
  title: "Atoms/Chip",
  render: () => (
    <div className="flex flex-col gap-4 p-6">
      {(["sm", "md"] as const).map((size) => (
        <div key={size} className="flex flex-wrap items-center gap-2">
          <Chip size={size}>Off</Chip>
          <Chip size={size} pressed>
            On
          </Chip>
          <Chip size={size} pressed="exclude">
            Excluded
          </Chip>
          <Chip size={size} count={7}>
            Count
          </Chip>
          <Chip size={size} pressed count={7}>
            On with count
          </Chip>
          <Chip size={size} pressed={false} count={0} disabled>
            Disabled
          </Chip>
          <Chip size={size} asChild count={3}>
            <a href="#comedy">Link</a>
          </Chip>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Genre />
      </div>
      <Seasons />
      <div className="w-48 overflow-x-auto">
        <Chip count={1}>A genre with a name far too long for its row</Chip>
      </div>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const first = canvas.getAllByRole("button", { name: "Off" })[0];
    await expect(first).toHaveFocus();
    await expect(first?.matches(":focus-visible")).toBe(true);
    const genre = canvas.getByRole("button", { name: "Drama 12" });
    await userEvent.click(genre);
    await expect(genre).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(genre);
    await expect(genre).toHaveAttribute("aria-pressed", "mixed");
    await userEvent.click(genre);
    await expect(genre).toHaveAttribute("aria-pressed", "false");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
