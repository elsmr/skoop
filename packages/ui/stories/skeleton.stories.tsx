import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton } from "../src/skeleton";

const meta = {
  title: "Atoms/Skeleton",
  render: () => (
    <div className="flex gap-4 p-6">
      <Skeleton className="aspect-video w-56" />
      <div className="flex w-40 flex-col gap-2">
        <Skeleton className="h-4 w-full rounded-sm" />
        <Skeleton className="h-3 w-2/3 rounded-sm" />
      </div>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
