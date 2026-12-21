import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { Radio, RadioGroup } from "../src/radio-group";

const meta = {
  title: "Atoms/RadioGroup",
  render: () => (
    <div className="flex flex-col gap-6 p-6 text-body">
      <RadioGroup label="When a download finishes" defaultValue="keep">
        <Radio value="keep">Keep seeding until the ratio is met</Radio>
        <Radio value="stop">Stop at once</Radio>
        <Radio value="never" disabled>
          Never stop (disabled)
        </Radio>
      </RadioGroup>
      <RadioGroup label="Nothing chosen yet">
        <Radio value="a">One</Radio>
        <Radio value="b">Other</Radio>
      </RadioGroup>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole("radiogroup", { name: "When a download finishes" })).toBeVisible();
    await userEvent.tab();
    const keep = canvas.getByRole("radio", { name: "Keep seeding until the ratio is met" });
    await expect(keep).toHaveFocus();
    await expect(keep.matches(":focus-visible")).toBe(true);
    // Radix moves focus a tick after keydown and checks only while the key is down.
    await userEvent.keyboard("{ArrowDown>}");
    const stop = canvas.getByRole("radio", { name: "Stop at once" });
    await waitFor(() => expect(stop).toHaveAttribute("aria-checked", "true"));
    await userEvent.keyboard("{/ArrowDown}");
    await userEvent.click(canvas.getByText("Other"));
    await expect(canvas.getByRole("radio", { name: "Other" })).toHaveAttribute("aria-checked", "true");
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
