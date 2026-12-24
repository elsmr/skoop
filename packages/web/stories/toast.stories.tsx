import type { Meta, StoryObj } from "@storybook/react-vite";
import { Toaster } from "@skoop/ui";
import { expect, within } from "storybook/test";
import { TitleCard } from "@/library/TitleCard";
import { title } from "./fixtures";

// A mark from the card menu says what it did and offers Undo (shared/hooks undoable).
const meta = {
  title: "Toast",
  render: () => (
    <>
      <ul className="w-72 list-none p-4">
        <TitleCard t={title("Sixteen Below")} />
      </ul>
      <Toaster position="bottom-left" />
    </>
  ),
  parameters: { layout: "fullscreen", a11y: { context: "[data-sonner-toaster]" } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Undo: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.tab();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(await body.findByRole("menuitem", { name: /Mark watched/ }));
    await expect(await body.findByRole("button", { name: "Undo" })).toBeInTheDocument();
  },
};
