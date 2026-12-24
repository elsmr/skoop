import type { Meta, StoryObj } from "@storybook/react-vite";
import { type Status, StatusIcon } from "../src/status";

const STATUSES: Status[] = ["ok", "warn", "bad", "busy", "off"];

const meta = {
  title: "Atoms/StatusIcon",
  render: () => (
    <ul className="flex flex-col gap-2 p-6 text-body">
      {STATUSES.map((status) => (
        <li key={status} className="flex items-center gap-2">
          <StatusIcon status={status} />
          <span>{status}</span>
          <StatusIcon status={status} label={`Named: ${status}`} className="size-5" />
        </li>
      ))}
    </ul>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
