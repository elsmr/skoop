import type { Meta, StoryObj } from "@storybook/react-vite";
import { Spinner } from "../src/spinner";

const meta = {
  title: "Atoms/Spinner",
  render: () => (
    <div className="flex flex-col gap-4 p-6 text-body">
      <div className="flex items-end gap-3 text-muted-foreground">
        <Spinner size="sm" label="Loading" />
        <Spinner label="Loading" />
        <Spinner size="xl" label="Loading" />
        <Spinner size="2xl" label="Loading" />
      </div>
      <p className="flex items-center gap-2">
        <Spinner /> Checking the code
      </p>
      <div className="grid h-32 place-items-center rounded-lg bg-scrim">
        <Spinner size="2xl" label="Preparing for playback" className="text-scrim-foreground/70" />
      </div>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
