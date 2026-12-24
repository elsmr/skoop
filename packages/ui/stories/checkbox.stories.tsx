import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { Checkbox } from "../src/checkbox";

const Group = () => {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(["read"]));
  const all = ["read", "write"];
  const n = all.filter((s) => ticked.has(s)).length;
  const flip = (s: string, on: boolean) => setTicked((t) => new Set(on ? [...t, s] : [...t].filter((x) => x !== s)));
  return (
    <div className="space-y-2">
      <Checkbox
        checked={n === all.length ? true : n > 0 ? "indeterminate" : false}
        onCheckedChange={(on) => setTicked(new Set(on === true ? all : []))}
      >
        Library
      </Checkbox>
      <div className="space-y-2 pl-7">
        {all.map((s) => (
          <Checkbox key={s} checked={ticked.has(s)} onCheckedChange={(on) => flip(s, on === true)}>
            {s === "read" ? "See the library" : "Add and remove titles"}
          </Checkbox>
        ))}
      </div>
    </div>
  );
};

const meta = {
  title: "Atoms/Checkbox",
  render: () => (
    <div className="flex flex-col gap-4 p-6 text-body">
      <Group />
      <Checkbox defaultChecked>Movies</Checkbox>
      <Checkbox>Series</Checkbox>
      <Checkbox disabled>Disabled</Checkbox>
      <Checkbox disabled defaultChecked>
        Disabled, ticked
      </Checkbox>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    const library = canvas.getByRole("checkbox", { name: "Library" });
    await expect(library).toHaveAttribute("aria-checked", "mixed");
    await userEvent.tab();
    await expect(library).toHaveFocus();
    await expect(library.matches(":focus-visible")).toBe(true);
    await userEvent.keyboard(" ");
    await expect(library).toHaveAttribute("aria-checked", "true");
    await userEvent.click(canvas.getByText("Add and remove titles"));
    await expect(canvas.getByRole("checkbox", { name: "Add and remove titles" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(library).toHaveAttribute("aria-checked", "mixed");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
