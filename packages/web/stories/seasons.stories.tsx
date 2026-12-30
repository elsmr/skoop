import type { ItemDetail } from "@skoop/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { call } from "@/api/http";
import { Seasons } from "@/title/Seasons";
import { fixture, title } from "./fixtures";

const detail = async (imdbId: string) =>
  (await call<ItemDetail>(`/api/items/${imdbId}`).unwrapOr(undefined))?.seasons ?? [];
const quiet = await detail("tt0000002");
const tidewater = await detail("tt0000013");
const bramble = await detail("tt0000011");

const meta = {
  title: "Episodes",
  component: Seasons,
  args: {
    imdbId: "tt0000002",
    seasons: quiet,
    downloads: [],
    follows: title("Quiet Signal").follows,
    onAdd: () => {},
    onChoose: () => {},
    onChanged: () => {},
    players: () => [{ id: "builtin", label: "Play", run: () => {} }],
    next: fixture.watch?.next.tt0000002,
    marks: fixture.watch?.rows.filter((r) => r.imdbId === "tt0000002"),
  },
  decorators: [
    (Story) => (
      <div className="max-w-5xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Seasons>;
export default meta;
type Story = StoryObj<typeof meta>;

// E01–E02 watched, E03 next, E04 not aired yet.
export const Watching: Story = {};

// E01–E03 on disk, E04 arriving, E05–E06 waiting.
export const Arriving: Story = {
  args: {
    imdbId: "tt0000013",
    seasons: tidewater,
    downloads: title("Tidewater Hollow").downloads,
    follows: [],
    next: undefined,
    marks: [],
  },
};

// The daemon lists season 0 first; its tab is the last.
export const Specials: Story = {
  args: {
    seasons: [
      {
        season: 0,
        episodes: quiet
          .flatMap((s) => s.episodes.slice(0, 1))
          .map((e) => ({ ...e, season: 0, key: "S00E01", title: "Before the Signal" })),
      },
      ...quiet,
    ],
  },
};

// Nothing in the library: the episodes are there to add, not missing.
export const Catalogue: Story = {
  args: {
    imdbId: "tt0000011",
    seasons: bramble,
    follows: [],
    next: undefined,
    marks: [],
    catalogue: true,
    players: () => [],
  },
};
