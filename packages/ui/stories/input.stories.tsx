import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Input } from "../src/input";

const meta = {
  title: "Atoms/Input",
  render: () => (
    <div className="flex w-72 flex-col gap-3 p-6">
      <Input aria-label="Name" placeholder="Name" />
      <Input aria-label="Path" defaultValue="/media/films/a path long enough to scroll inside the field" />
      <Input aria-label="Small" size="sm" placeholder="Small" />
      <Input aria-label="Invalid" aria-invalid defaultValue="not a url" />
      <Input aria-label="Disabled" disabled defaultValue="Disabled" />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const name = canvas.getByLabelText("Name");
    await expect(name).toHaveFocus();
    await expect(name.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
