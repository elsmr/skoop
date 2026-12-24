import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, Settings } from "lucide-react";
import { Indicator } from "../src/indicator";

const meta = {
  title: "Atoms/Indicator",
  render: () => (
    <div className="flex items-center gap-6 p-6 text-muted-foreground">
      <span className="relative grid size-9 place-items-center">
        <Download aria-hidden className="size-4.5" />
        <Indicator count={2} className="absolute top-0.5 right-0" />
      </span>
      <span className="relative grid size-9 place-items-center">
        <Download aria-hidden className="size-4.5" />
        <Indicator count={12} tone="destructive" className="absolute top-0.5 right-0" />
      </span>
      <span className="relative grid size-9 place-items-center">
        <Settings aria-hidden className="size-4.5" />
        <Indicator className="absolute top-1.5 right-1.5" />
      </span>
      <span className="relative grid size-9 place-items-center">
        <Settings aria-hidden className="size-4.5" />
        <Indicator tone="destructive" className="absolute top-1.5 right-1.5" />
      </span>
      <Indicator tone="muted" count={3} />
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
