import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Select } from "../src/select";

const Options = () => (
  <>
    <option value="any">Any language</option>
    <option value="en">English</option>
    <option value="long">A language whose name is far longer than the control</option>
  </>
);

const meta = {
  title: "Molecules/Select",
  render: () => (
    <div className="flex w-64 flex-col gap-3 p-6">
      <Select aria-label="Language">
        <Options />
      </Select>
      <Select aria-label="Long" defaultValue="long">
        <Options />
      </Select>
      <Select aria-label="Small" size="sm" className="w-auto">
        <Options />
      </Select>
      <Select aria-label="Disabled" disabled>
        <Options />
      </Select>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const select = canvas.getByLabelText("Language");
    await expect(select).toHaveFocus();
    await expect(select.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
