import type { Meta, StoryObj } from "@storybook/react-vite";
import { toast } from "sonner";
import { expect, waitFor, within } from "storybook/test";
import { Button } from "../src/button";
import { Toaster } from "../src/sonner";

const all = () => {
  toast.success("Harbor Lights is ready to watch");
  toast.info("Checking services");
  toast.warning("Orbital Decay has had no peers for an hour");
  toast.error("Could not reach the indexer");
  toast.loading("Saving");
  toast.success("Season 1 marked as watched", { action: { label: "Undo", onClick: () => {} } });
  toast("A message long enough to wrap onto a second line inside the toast, with an action", {
    action: { label: "Undo", onClick: () => {} },
  });
};

const meta = {
  title: "Molecules/Toast",
  parameters: { a11y: { context: "body" } },
  render: (_args, { globals }) => (
    <div className="p-6">
      <Button onClick={all}>Show toasts</Button>
      <Toaster position="bottom-left" theme={globals.theme === "light" ? "light" : "dark"} expand />
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.tab();
    const show = canvas.getByRole("button", { name: "Show toasts" });
    await expect(show.matches(":focus-visible")).toBe(true);
    await userEvent.keyboard("{Enter}");
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(body.getAllByText("Could not reach the indexer").length).toBeGreaterThan(0));
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
