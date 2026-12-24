import type { Meta, StoryObj } from "@storybook/react-vite";
import { Film, Trash2 } from "lucide-react";
import { expect } from "storybook/test";
import { Button } from "../src/button";
import { List, ListRow } from "../src/list";

const meta = {
  title: "Molecules/List",
  render: () => (
    <div className="flex w-96 flex-col gap-4 p-6">
      <List>
        <ListRow icon={<Film className="size-4" />} title="Harbor Lights" sub="2017 · 1h 35m">
          <Button size="icon-sm" variant="ghost" aria-label="Remove Harbor Lights">
            <Trash2 />
          </Button>
        </ListRow>
        <ListRow
          title="A title long enough that it has to be cut off at the edge of the row"
          sub="And a line under it that is just as long, so it is cut off too"
        />
        <ListRow title="No line under it" />
      </List>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const remove = canvas.getByRole("button", { name: "Remove Harbor Lights" });
    await expect(remove).toHaveFocus();
    await expect(remove.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
