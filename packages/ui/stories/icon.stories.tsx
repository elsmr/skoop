import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, Search, Trash2 } from "lucide-react";
import { Icon, type IconSize } from "../src/icon";

const SIZES: IconSize[] = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl"];

const meta = {
  title: "Atoms/Icon",
  render: () => (
    <div className="flex flex-col gap-4 p-6 text-body">
      <div className="flex items-end gap-3">
        {SIZES.map((size) => (
          <Icon key={size} icon={Download} size={size} />
        ))}
      </div>
      <p className="flex items-center gap-2">
        <Icon icon={Search} /> Decorative beside its text
      </p>
      <p className="flex items-center gap-2 text-destructive">
        <Icon icon={Trash2} label="Removed" /> Named when alone
      </p>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
