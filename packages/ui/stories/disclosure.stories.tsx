import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { Disclosure, DisclosureContent, DisclosureTrigger } from "../src/disclosure";

const meta = {
  title: "Molecules/Disclosure",
  render: () => (
    <div className="flex flex-col gap-6 p-6 text-body">
      <Disclosure>
        <DisclosureTrigger>Details</DisclosureTrigger>
        <DisclosureContent>
          <p className="pt-2 font-mono text-meta text-muted-foreground">Harbor.Lights.2019.1080p.WEB-DL</p>
        </DisclosureContent>
      </Disclosure>
      <Disclosure defaultOpen>
        <DisclosureTrigger>2 outside this profile</DisclosureTrigger>
        <DisclosureContent>
          <p className="pt-2">Open from the start.</p>
        </DisclosureContent>
      </Disclosure>
      <Disclosure>
        <DisclosureTrigger disabled>Customise (disabled)</DisclosureTrigger>
      </Disclosure>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const details = canvas.getByRole("button", { name: "Details" });
    await expect(details).toHaveFocus();
    await expect(details.matches(":focus-visible")).toBe(true);
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{Enter}");
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(canvas.getByText("Harbor.Lights.2019.1080p.WEB-DL")).toBeVisible());
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
