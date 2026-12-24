import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { Switch } from "../src/switch";

const Toggle = ({ label, initial, disabled }: { label: string; initial: boolean; disabled?: boolean }) => {
  const [on, setOn] = useState(initial);
  return <Switch label={label} checked={on} onChange={setOn} disabled={disabled} />;
};

const meta = {
  title: "Atoms/Switch",
  render: () => (
    <div className="flex items-center gap-4 p-6">
      <Toggle label="Off" initial={false} />
      <Toggle label="On" initial />
      <Toggle label="Disabled off" initial={false} disabled />
      <Toggle label="Disabled on" initial disabled />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const off = canvas.getByRole("switch", { name: "Off" });
    await expect(off).toHaveFocus();
    await expect(off.matches(":focus-visible")).toBe(true);
    await userEvent.keyboard(" ");
    await expect(off).toHaveAttribute("aria-checked", "true");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
