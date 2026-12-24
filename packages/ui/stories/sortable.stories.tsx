import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { Sortable, SortableItem, SortableMove } from "../src/sortable";

const NAMES: Record<string, string> = { imdb: "IMDb", rt: "Rotten Tomatoes", tmdb: "TMDB" };

const Ratings = () => {
  const [order, setOrder] = useState(["imdb", "rt", "tmdb"]);
  return (
    <Sortable
      label="Ratings, in order"
      values={order}
      onValuesChange={setOrder}
      announce={(v, i, n) => `${NAMES[v]}, ${i} of ${n}`}
      className="w-80"
    >
      {(id) => (
        <SortableItem value={id}>
          <span className="flex-1">{NAMES[id]}</span>
          <SortableMove direction="back" label={`Move ${NAMES[id]} up`} />
          <SortableMove direction="forward" label={`Move ${NAMES[id]} down`} />
        </SortableItem>
      )}
    </Sortable>
  );
};

const meta = {
  title: "Molecules/Sortable",
  render: () => (
    <div className="p-6">
      <Ratings />
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const items = () => canvas.getAllByRole("listitem").map((li) => li.textContent);
    const down = canvas.getByRole("button", { name: "Move IMDb down" });
    await userEvent.click(down);
    await expect(items()).toEqual(["Rotten Tomatoes", "IMDb", "TMDB"]);
    await expect(down).toHaveFocus();
    await waitFor(() => expect(canvasElement.querySelector("[aria-live]")).toHaveTextContent("IMDb, 2 of 3"));
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(items()).toEqual(["IMDb", "Rotten Tomatoes", "TMDB"]);
    const up = canvas.getByRole("button", { name: "Move IMDb up" });
    await expect(up).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(up);
    await expect(items()).toEqual(["IMDb", "Rotten Tomatoes", "TMDB"]);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
