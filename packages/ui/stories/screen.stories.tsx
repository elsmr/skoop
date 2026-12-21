import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { BackButton, Screen } from "../src/screen";

const meta = {
  title: "Templates/Screen",
  parameters: { layout: "fullscreen" },
  args: { width: "2xl" },
  render: ({ width }) => (
    <Screen back="Library" onClose={() => {}} title="Settings" width={width}>
      <h1 className="py-6 text-display-sm font-semibold">Settings</h1>
      <p className="text-muted-foreground">
        The page's own content sits in the same column as the bar above it. A paragraph long enough to wrap shows the
        column's width.
      </p>
      <BackButton label="A back label far longer than usual" onClick={() => {}} className="mt-6" />
    </Screen>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const back = canvas.getByRole("button", { name: "Library" });
    await expect(back).toHaveFocus();
    await expect(back.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta<{ width: "md" | "2xl" | "5xl" }>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
export const Narrow: Story = { args: { width: "md" }, globals: { theme: "dark" } };
