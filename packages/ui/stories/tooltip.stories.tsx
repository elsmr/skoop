import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { Button } from "../src/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../src/tooltip";

const meta = {
  title: "Molecules/Tooltip",
  parameters: { a11y: { context: "body" } },
  render: () => (
    <div className="flex gap-24 p-16">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline">Hover or focus</Button>
        </TooltipTrigger>
        <TooltipContent>Shown on hover and on keyboard focus</TooltipContent>
      </Tooltip>
      <Tooltip open>
        <TooltipTrigger asChild>
          <Button variant="outline">Long</Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-56">
          A tip that runs long enough to wrap, balanced over its lines so the last is not a single word
        </TooltipContent>
      </Tooltip>
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.tab();
    const trigger = canvas.getByRole("button", { name: "Hover or focus" });
    await expect(trigger).toHaveFocus();
    await expect(trigger.matches(":focus-visible")).toBe(true);
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(body.getByRole("tooltip", { name: "Shown on hover and on keyboard focus" })).toBeTruthy(),
    );
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
