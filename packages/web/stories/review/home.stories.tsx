import type { WatchState } from "@skoop/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { usePrefs } from "@/prefs";
import { recorded } from "../fixtures";
import { SLOW, at, LIBRARY, listing, rows, REVIEW, Screen, status, watching } from "./screen";

const meta = {
  title: "Review/Home",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

const HARBOR = "tt0000001";
const QUIET = "tt0000002";
const watch = (patch: Partial<WatchState>) => ({ "/api/watch": { ...watching(), ...patch } });
// Quiet Signal with one episode called something else.
const named = (key: string, title: string) =>
  JSON.parse(JSON.stringify(recorded(`/api/items/${QUIET}`)), (_, v) => (v?.key === key ? { ...v, title } : v));
const partway = watching()
  .rows.filter((r) => r.imdbId === HARBOR)
  .map((r) => ({ ...r, imdbId: QUIET, key: "S01E03", position: 200, duration: 720 }));
const empty = { ...status(), downloads: [], follows: [], runs: [], pending: [] };
const missing = (name: string, detail: string) => ({ name, ok: false, detail, required: true, group: "setup" });

// The hero's lines above and under the name, as they are read aloud.
const saying =
  (why: string, line: string): NonNullable<Story["play"]> =>
  async ({ canvasElement }) => {
    await waitFor(() => {
      const hero = canvasElement.querySelector<HTMLElement>("[aria-labelledby=spotlight]");
      void expect(hero && within(hero).getByText(why)).toBeInTheDocument();
      void expect(hero && within(hero).getByText(line)).toBeInTheDocument();
    }, SLOW);
  };

// The hero, by why the title is there.
export const ResumeAFilm: Story = { ...at("/"), play: saying("Continue watching", "2017 · 1h 35m") };
export const ResumeAnEpisode: Story = {
  ...at("/", watch({ rows: partway, resume: [QUIET] })),
  play: saying("Continue watching", "season 1, episode 3, Carrier"),
};
export const NextEpisode: Story = {
  ...at("/", watch({ resume: [QUIET] })),
  play: saying("Up next", "season 1, episode 3, Carrier"),
};
export const NewEpisode: Story = {
  ...at("/", watch({ rows: [], next: {}, resume: [] })),
  play: saying("New episode this week", "season 1, episode 1, Pilot"),
};
const added = (id: string) => ({
  ...watch({ rows: [], next: {}, resume: [] }),
  [LIBRARY]: listing(rows().map((r) => (r.imdbId === id ? { ...r, addedAt: "2027-01-01T00:00:00.000Z" } : r))),
  // Followed, a show with an episode this week would come first.
  "/api/status": { ...status(), follows: [] },
});
export const JustAddedAFilm: Story = {
  ...at("/", added("tt0000007")),
  play: saying("Recently added", "2014 · 1h 44m"),
};
export const JustAddedASeries: Story = {
  ...at("/", added("tt0000012")),
  play: saying("Recently added", "season 1, episode 1, Chapter 1"),
};
export const EpisodeWithoutAName: Story = {
  ...at("/", watch({ next: { tt0000013: "S01E02" }, resume: ["tt0000013"] })),
  play: saying("Up next", "season 1, episode 2"),
};
export const EpisodeWithALongName: Story = at("/", {
  ...watch({ resume: [QUIET] }),
  "/api/items/tt0000002": named("S01E03", "The Long Night Before the Last Lighthouse Keeper Left Halden for Good"),
});
export const WithoutAHero: Story = { ...at("/"), beforeEach: () => usePrefs.setState({ spotlight: false }) };

const NOTHING = {
  [LIBRARY]: listing([]),
  "/api/status": empty,
  ...watch({ rows: [], next: {}, resume: [] }),
};
export const NothingYet: Story = {
  ...at("/", NOTHING),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("button", { name: "Add a title" }, SLOW)).toBeInTheDocument();
  },
};
export const NothingYetForAViewer: Story = at("/", NOTHING, { scope: "library:read media:read account watch" });
export const SomethingToFix: Story = {
  ...at("/", {
    "/api/health": {
      instance: { version: "0.4.0", configFile: "/srv/skoop/config.toml" },
      checks: [missing("indexers", "none configured"), missing("movies", "/srv/media/Movies does not exist")],
      at: "2026-12-30T16:00:00.000Z",
    },
    "/api/settings/library": {
      movies: { paths: ["/srv/media/Movies"], source: "web" },
      series: { paths: ["/srv/media/Series"], source: "web" },
    },
  }),
  // Each problem can be seen and pressed, whatever the hero does.
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole("heading", { name: "Harbor Lights" }, SLOW);
    for (const name of ["Add an indexer", "Set folder"]) {
      const button = await page.findByRole("button", { name });
      await waitFor(() => {
        const { left, top, width, height } = button.getBoundingClientRect();
        void expect(button).toContainElement(
          canvasElement.ownerDocument.elementFromPoint(left + width / 2, top + height / 2)?.closest("button") ?? null,
        );
      });
    }
  },
};
