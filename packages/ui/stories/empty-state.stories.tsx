import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, Library, Plus, SearchX } from "lucide-react";
import { expect } from "storybook/test";
import { Button } from "../src/button";
import { EmptyState } from "../src/empty-state";

const meta = {
  title: "Molecules/EmptyState",
  render: () => (
    <div className="grid max-w-2xl gap-6 p-6">
      <EmptyState
        icon={<Library />}
        title="Nothing in the library yet."
        action={
          <Button icon={<Plus />} size="sm">
            Add a title
          </Button>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-sheet bg-popover shadow-float">
          <EmptyState size="sm" icon={<SearchX />} title="Nothing for “vellmr” in your library or the catalogue." />
        </div>
        <div className="rounded-sheet bg-popover shadow-float">
          <EmptyState size="sm" icon={<Download />} title="Nothing is downloading." />
        </div>
      </div>
      <EmptyState>
        No indexers yet, so searches find nothing. Add one here, or an <code>[indexers.custom.*]</code> table in
        config.toml.
      </EmptyState>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Add a title" })).toHaveFocus();
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
