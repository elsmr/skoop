import type { Meta, StoryObj } from "@storybook/react-vite";
import { ProgressLine } from "../src/progress";

const meta = {
  title: "Atoms/ProgressLine",
  render: () => (
    <div className="flex w-72 flex-col gap-4 p-6">
      {[0, 0.42, 1].map((value) => (
        <ProgressLine key={value} value={value} />
      ))}
      <ProgressLine value={0.58} tone="download" live />
      <ProgressLine value={0.58} tone="download" />
      <ProgressLine value={0.01} tone="stalled" />
      <div className="relative aspect-video rounded-lg bg-linear-to-br from-info to-primary">
        <ProgressLine value={0.42} over="art" className="absolute inset-x-2.5 bottom-2.5" />
      </div>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
