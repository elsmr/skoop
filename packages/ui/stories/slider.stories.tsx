import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { Slider } from "../src/slider";

const Brightness = () => {
  const [v, setV] = useState(0.8);
  return (
    <div className="flex items-center gap-3">
      <Slider
        label="Brightness"
        min={0.5}
        max={1}
        step={0.05}
        value={v}
        onValueChange={setV}
        valueText={(x) => `${Math.round(x * 100)}%`}
        className="w-40"
      />
      <span className="text-meta text-muted-foreground tabular-nums">{Math.round(v * 100)}%</span>
    </div>
  );
};

const meta = {
  title: "Atoms/Slider",
  render: () => (
    <div className="flex flex-col gap-6 p-6">
      <Brightness />
      <Slider label="Buffered" value={30} max={100} onValueChange={() => {}} className="w-64">
        <div className="absolute inset-y-0 left-0 w-3/5 bg-foreground/30" />
      </Slider>
      <Slider label="Disabled" value={50} max={100} onValueChange={() => {}} disabled className="w-64" />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const thumb = canvas.getByRole("slider", { name: "Brightness" });
    await expect(thumb).toHaveFocus();
    await expect(thumb.matches(":focus-visible")).toBe(true);
    await expect(thumb).toHaveAttribute("aria-valuetext", "80%");
    await userEvent.keyboard("{ArrowRight}");
    await expect(thumb).toHaveAttribute("aria-valuetext", "85%");
    await userEvent.keyboard("{Home}");
    await expect(thumb).toHaveAttribute("aria-valuetext", "50%");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
