import type { WatchState } from "@skoop/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { usePrefs } from "@/prefs";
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
const partway = watching()
  .rows.filter((r) => r.imdbId === HARBOR)
  .map((r) => ({ ...r, imdbId: QUIET, key: "S01E03", position: 200, duration: 720 }));
const empty = { ...status(), downloads: [], follows: [], runs: [], pending: [] };
const missing = (name: string, detail: string) => ({ name, ok: false, detail, required: true, group: "setup" });

// The hero, by why the title is there.
export const ResumeAFilm: Story = at("/");
export const ResumeAnEpisode: Story = at("/", watch({ rows: partway, resume: [QUIET] }));
export const NextEpisode: Story = at("/", watch({ resume: [QUIET] }));
export const NewEpisode: Story = at("/", watch({ rows: [], next: {}, resume: [] }));
export const JustAdded: Story = at("/", {
  ...watch({ rows: [], next: {}, resume: [] }),
  [LIBRARY]: listing(rows().filter((r) => r.imdbId !== QUIET)),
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
