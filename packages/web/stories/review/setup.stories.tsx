import type { Meta, StoryObj } from "@storybook/react-vite";
import { at, FOLDERS, OWN, REVIEW, Screen, settingsWith } from "./screen";

const UNSET = {
  "/api/settings": settingsWith(),
  "/api/settings/library": {
    movies: { paths: ["/home/dev/Movies"], source: "default" },
    series: { paths: ["/home/dev/Series"], source: "default" },
  },
  "/api/indexers": [],
};
const check = (name: string, ok: boolean, detail: string) => ({ name, ok, detail, required: true, group: "setup" });
const health = (...checks: ReturnType<typeof check>[]) => ({
  instance: { version: "0.4.0", configFile: "/srv/skoop/config.toml" },
  checks,
  at: "2026-12-30T16:00:00.000Z",
});

// An owner's first run, a step at a time. In the desktop app the folders are picked, not typed.
const meta = {
  title: "Review/Setup",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

// How the steps before were left, for the stepper.
const left = (how: Record<string, "done" | "skipped">) => () =>
  localStorage.setItem("skoop.setup.steps", JSON.stringify(how));
const ONE = left({ folders: "done" });
const TWO = left({ folders: "done", indexers: "skipped" });
const FOUR = left({ folders: "done", indexers: "done", info: "skipped", subtitles: "done" });
const THREE = left({ folders: "done", indexers: "done", info: "skipped" });

export const Folders: Story = at("/welcome/folders", UNSET);
export const FoldersInTheApp: Story = at("/welcome/folders", UNSET, { inApp: true });
export const Downloads: Story = { ...at("/welcome/indexers", UNSET), beforeEach: ONE };
export const TitleInfo: Story = { ...at("/welcome/info", UNSET), beforeEach: TWO };
export const TitleInfoSaved: Story = { ...at("/welcome/info", OWN), beforeEach: TWO };
export const Subtitles: Story = { ...at("/welcome/subtitles", UNSET), beforeEach: THREE };
export const SubtitlesSaved: Story = { ...at("/welcome/subtitles", OWN), beforeEach: THREE };
export const Ready: Story = {
  ...at("/welcome/ready", {
    "/api/settings/library": FOLDERS,
    "/api/health": health(check("movies", true, "/srv/media/Movies")),
  }),
  beforeEach: FOUR,
};
export const ReadyButSomethingIsMissing: Story = {
  ...at("/welcome/ready", {
    "/api/settings/library": FOLDERS,
    "/api/health": health(check("indexers", false, "none configured")),
  }),
  beforeEach: FOUR,
};
