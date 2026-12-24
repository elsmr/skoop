import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "../src/badge";

const VARIANTS = ["default", "secondary", "destructive", "outline", "ghost", "tag"] as const;

const meta = {
  title: "Atoms/Badge",
  render: () => (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-2">
        {VARIANTS.map((variant) => (
          <Badge key={variant} variant={variant}>
            {variant}
          </Badge>
        ))}
        <Badge variant="tag" tip="Dolby Vision, a format of high dynamic range">
          DV
        </Badge>
      </div>
      <div className="flex gap-2 rounded-lg bg-scrim p-4">
        <Badge variant="glass">Downloading 42%</Badge>
      </div>
      <div className="w-40">
        <Badge variant="secondary" className="max-w-full truncate">
          A label far too long for a badge
        </Badge>
      </div>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
