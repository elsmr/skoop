import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { Stepper } from "../src/stepper";

const SIZES = [0.5, 0.75, 1, 1.25, 1.5];
const Size = ({ start, ends, tone }: { start: number; ends?: [React.ReactNode, React.ReactNode]; tone?: "panel" }) => {
  const [i, setI] = useState(start);
  return (
    <Stepper
      label="Size"
      tone={tone}
      text={`${(SIZES[i] ?? 1) * 100}%`}
      now={i}
      atMin={i === 0}
      atMax={i === SIZES.length - 1}
      ends={ends}
      onStep={(by) => setI(i + by)}
    />
  );
};

const meta = {
  title: "Molecules/Stepper",
  render: () => (
    <div className="flex w-64 flex-col gap-4 p-6">
      <Size start={3} />
      <Size start={0} ends={["Earlier", "Later"]} />
      <Size start={2} tone="panel" />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    const [size] = canvas.getAllByRole("spinbutton", { name: "Size" });
    await userEvent.tab();
    await expect(size).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}");
    await expect(size).toHaveAttribute("aria-valuetext", "150%");
    await userEvent.keyboard("{ArrowLeft}");
    await expect(size).toHaveAttribute("aria-valuetext", "125%");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
