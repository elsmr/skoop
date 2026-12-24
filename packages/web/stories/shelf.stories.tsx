import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, within } from "storybook/test";
import { Shelf, useFilterPanel } from "@/library/Shelf";
import { type LibraryState, parseLibrary } from "@/routes";
import { fixture } from "./fixtures";

// The shelf's state lives in the URL in the app (Library.tsx); here, in the story.
const Stateful = ({ path, search, open }: { path: string; search: string; open: boolean }) => {
  const [lib, setLib] = useState<LibraryState>(() => parseLibrary(path, search));
  const panel = useFilterPanel();
  const filter = { ...panel, open: panel.open || open };
  return (
    <Shelf
      lib={lib}
      setLib={(patch) => setLib((l) => ({ ...l, ...patch }))}
      titles={fixture.titles}
      loading={false}
      filter={filter}
      onAdd={() => {}}
    />
  );
};

const meta = {
  title: "Shelf",
  component: Stateful,
  args: { path: "/movies", search: "", open: false },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <main className="px-4 pt-6 sm:px-6 lg:px-12">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof Stateful>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unfiltered: Story = {};

// The heading becomes the sentence the filters make.
export const Filtered: Story = { args: { search: "?genre=Drama&watch=unwatched" } };

export const Series: Story = { args: { path: "/series" } };

export const FilterPanel: Story = {
  args: { search: "?genre=Drama", open: true },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement.ownerDocument.body).findByRole("dialog")).toBeInTheDocument();
  },
};
