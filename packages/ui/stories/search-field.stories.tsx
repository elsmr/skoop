import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, within } from "storybook/test";
import { SearchField, type SearchSegment } from "../src/search-field";
import { surface } from "../src/utils";

// Words with a colon are marked, as Search does with its qualifiers; the last word anchors the suggestions.
const qualifiers = (text: string): SearchSegment[] =>
  text.split(/(\s+)/).map((t, i, all) => ({ text: t, mark: t.includes(":"), anchor: i === all.length - 1 }));

const Demo = ({ initial, busy = false, suggest = false }: { initial: string; busy?: boolean; suggest?: boolean }) => {
  const [value, setValue] = useState(initial);
  return (
    <SearchField
      value={value}
      busy={busy}
      highlight={qualifiers}
      onClear={() => setValue("")}
      clearLabel="Clear"
      autocomplete={
        suggest && (
          <ul aria-label="Suggestions" className={`${surface} w-60 p-1 text-body`}>
            {["Drama", "Documentary"].map((g) => (
              <li key={g} className="rounded-lg px-2.5 py-1.5 first:bg-accent">
                {g}
              </li>
            ))}
          </ul>
        )
      }
    >
      <input
        aria-label="Search"
        placeholder="Search titles, people, genre:…"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </SearchField>
  );
};

const meta = {
  title: "Molecules/SearchField",
  render: () => (
    <div className="flex max-w-xl flex-col gap-6 p-6 pb-32">
      <Demo initial="" />
      <Demo initial="har" busy />
      <Demo initial='genre:Drama director:"Ines Varga" dr' suggest />
    </div>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const [empty] = canvas.getAllByRole("textbox", { name: "Search" });
    if (!empty) return;
    await userEvent.type(empty, "genre:Drama");
    const mark = canvas.getAllByText("genre:Drama", { selector: "span" })[0];
    await expect(mark?.className).toContain("bg-accent");
    await userEvent.click(canvas.getAllByRole("button", { name: "Clear" })[0] ?? empty);
    await expect(empty).toHaveValue("");
    await expect(empty).toHaveFocus();
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
