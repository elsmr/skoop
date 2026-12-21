import type { Meta, StoryObj } from "@storybook/react-vite";
import { Avatar } from "../src/avatar";

const PICTURE =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#7a4b3a"/><circle cx="5" cy="4" r="2" fill="#e8c4a8"/><rect x="2" y="7" width="6" height="4" rx="2" fill="#e8c4a8"/></svg>',
  );

const meta = {
  title: "Atoms/Avatar",
  render: () => (
    <div className="flex items-center gap-3 p-6">
      <Avatar name="dev" size="sm" label="dev" />
      <Avatar name="Ada Lovelace" />
      <Avatar name="Guest Viewer" size="lg" />
      <Avatar name="Ines Varga" src={PICTURE} size="lg" />
      <Avatar name="Broken Picture" src="/does-not-exist.png" size="lg" label="Broken Picture" />
      <span className="flex items-center gap-2 text-body">
        <Avatar name="Guest Viewer" size="sm" /> Guest Viewer
      </span>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
