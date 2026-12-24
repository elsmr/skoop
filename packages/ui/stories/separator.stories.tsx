import type { Meta, StoryObj } from "@storybook/react-vite";
import { Dot, Separator } from "../src/separator";

const meta = {
  title: "Atoms/Separator",
  render: () => (
    <div className="flex w-80 flex-col gap-4 p-6 text-body">
      <p>Above the line</p>
      <Separator />
      <p>Below the line</p>
      <div className="flex h-6 items-center gap-3">
        <span>Left</span>
        <Separator orientation="vertical" />
        <span>Right</span>
      </div>
      <p className="flex items-center gap-1.5 text-meta text-muted-foreground">
        <span>2017</span>
        <Dot />
        <span>1h 35m</span>
        <Dot />
        <span>Drama</span>
      </p>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
