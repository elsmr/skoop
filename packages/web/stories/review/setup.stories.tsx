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

export const Folders: Story = at("/welcome/folders", UNSET);
export const FoldersInTheApp: Story = { ...Folders, globals: { platform: "windows" } };
export const Indexers: Story = at("/welcome/indexers", UNSET);
export const TitleInfo: Story = at("/welcome/info", UNSET);
export const TitleInfoSaved: Story = at("/welcome/info", OWN);
export const Subtitles: Story = at("/welcome/subtitles", UNSET);
export const Ready: Story = at("/welcome/ready", {
  "/api/settings/library": FOLDERS,
  "/api/health": health(check("movies", true, "/srv/media/Movies")),
});
export const ReadyButSomethingIsMissing: Story = at("/welcome/ready", {
  "/api/settings/library": FOLDERS,
  "/api/health": health(check("indexers", false, "none configured")),
});
