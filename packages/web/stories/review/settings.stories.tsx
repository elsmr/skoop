import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ProfileLayer } from "@skoop/contract";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { type Answers, never } from "../fixtures";
import { at, OWN, REVIEW, Screen, settingsWith, SLOW } from "./screen";

const meta = {
  title: "Review/Settings",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

const tab = (name: string, answers: Answers = {}): Story => at(`/settings/${name}`, { ...OWN, ...answers });
const AT = "2026-12-29T19:20:00.000Z";

export const General: Story = at("/settings", OWN);
export const Subtitles = tab("subtitles");
export const Devices = tab("devices", {
  "/api/me/devices": [
    { family: "a", device: { name: "Living room TV", model: "Google TV Streamer" }, lastActive: AT },
    { family: "b", device: { name: "Bedroom", model: "Chromecast HD" }, lastActive: "2026-12-12T20:00:00.000Z" },
  ],
  "/api/me/apps": [
    {
      client: "https://claude.ai/mcp.json",
      name: "Claude",
      verified: true,
      resources: ["mcp"],
      scopes: ["library:read", "downloads:write"],
      grantedAt: "2026-12-01T10:00:00.000Z",
      lastUsed: AT,
    },
  ],
});
export const NoDevices = tab("devices");
// Only the desktop app has it.
const servers = (connections: object): Story => at("/settings/server", OWN, { inApp: true, shell: { connections } });
const NAS = { name: "Living room NAS", url: "http://nas.local:5700" };
const AWAY = { name: "skoop.example.com", url: "https://skoop.example.com" };
export const Server = servers({ builtin: true, servers: [NAS, AWAY], current: "this-computer" });
export const ServerElsewhere = servers({ builtin: false, servers: [NAS, AWAY], current: NAS.url });
export const ServerOnlyThisComputer = servers({ builtin: true, servers: [], current: "this-computer" });
export const Library = tab("library");
export const LibraryOnSeveralDrives = tab("library", {
  "/api/settings/library": {
    movies: {
      paths: ["/media/Movies", "/more/movies/Arjan extra"],
      source: "env",
      folders: [
        { path: "/media/Movies", usable: true, free: 212e9 },
        { path: "/more/movies/Arjan extra", usable: true, free: 3.1e12 },
      ],
    },
    series: {
      paths: ["/media/Series", "/more/series/Arjan extra"],
      source: "env",
      folders: [
        { path: "/media/Series", usable: true, free: 212e9 },
        { path: "/more/series/Arjan extra", usable: false },
      ],
    },
  },
});
export const Metadata = tab("metadata");
// The tab in use is in sight among those that do not fit.
export const OnAPhone: Story = {
  ...tab("quality"),
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const chosen = await within(canvasElement).findByRole("tab", { name: "Quality" }, SLOW);
    await waitFor(() => {
      const { left, right } = chosen.getBoundingClientRect();
      void expect(left).toBeGreaterThanOrEqual(0);
      void expect(right).toBeLessThanOrEqual(window.innerWidth);
    });
  },
};
export const MetadataWithoutKeys = tab("metadata", { "/api/settings": settingsWith() });
// A key on its way, and how it went: an icon in its field.
const trying = (check: unknown): Story => ({
  ...tab("metadata", { "/api/settings": settingsWith(), "/api/health": check }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("checkbox", { name: "TMDB" }, SLOW));
    await userEvent.type(page.getByLabelText("API key"), "a-key");
    await userEvent.click(page.getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(page.getByLabelText("API key")).toHaveValue(""));
  },
});
const tmdb = (check: object) => ({ checks: [{ name: "tmdb", ...check }], at: AT });
export const KeyBeingTried: Story = trying(never);
export const KeyAccepted: Story = trying(tmdb({ ok: true }));
export const KeyNotTried: Story = trying(tmdb({ ok: false, detail: "api.themoviedb.org did not answer" }));
export const KeyRefused: Story = {
  ...trying(tmdb({ ok: false, code: "key_refused" })),
  play: async (context) => {
    await trying(undefined).play?.(context);
    const body = within(context.canvasElement.ownerDocument.body);
    await userEvent.hover(await body.findByRole("button", { name: "Why it failed" }, SLOW));
    await expect(await body.findByRole("dialog", {}, SLOW)).toHaveTextContent("TMDB says this key is wrong");
  },
};
export const SubtitleSearch = tab("subtitle-search");
export const MediaServers = tab("media-servers");
export const Downloads = tab("downloads");
const UHD: ProfileLayer = {
  resolutions: ["2160p", "1080p", "720p"],
  hdr: ["hdr", "dv+hdr", "sdr", "dv"],
  sources: ["web", "bluray", "remux", "hdtv"],
  codecs: ["x265", "x264", "av1"],
  audio: ["en"],
  reject: ["cam", "telesync"],
  min_seeders: 5,
  bitrate: { "2160p": { min: 6, max: 60 }, "1080p": { min: 2, max: 25 }, "720p": { min: 1, max: 8 } },
};
const SMALL: ProfileLayer = { ...UHD, resolutions: ["1080p", "720p"], hdr: ["sdr"], codecs: ["x265"] };
export const Quality = tab("quality", {
  "/api/settings/quality": {
    default: { name: "living-room", source: "web" },
    profiles: [
      { id: "uhd", label: "4K, HDR preferred", source: "builtin", builtin: true, rules: UHD },
      { id: "compact", label: "Compact 1080p, x265", source: "web", builtin: true, layer: SMALL, rules: SMALL },
      { id: "living-room", label: "Living room", source: "web", builtin: false, layer: UHD, rules: UHD },
    ],
    over: ["audio"],
  },
});
export const Playback = tab("playback");
export const Trackers = tab("trackers", {
  "/api/settings/trackers": { trackers: ["udp://tracker.example.org:1337/announce"], source: "web" },
});
export const System = tab("system");
export const Users = tab("users", {
  "/api/users": [
    { id: 1, name: "dev", role: "owner", createdAt: "2026-06-01T10:00:00Z", active: true },
    { id: 2, name: "mara", role: "manager", createdAt: "2026-08-14T10:00:00Z", active: true, provider: "Halden ID" },
    { id: 3, name: "guest", role: "viewer", createdAt: "2026-11-02T10:00:00Z", active: false },
  ],
});
const NETWORK = {
  "daemon.listen": "0.0.0.0:5700",
  "daemon.origins": ["https://skoop.example.com", "http://nas.local:5700"],
};
export const SignIn = tab("sign-in", { "/api/settings": settingsWith(NETWORK) });
export const SignInWithAProvider = tab("sign-in", {
  "/api/settings": settingsWith({
    ...NETWORK,
    "auth.oidc.issuer": "https://id.example.com",
    "auth.oidc.client_id": "skoop",
    "auth.oidc.client_secret": "set",
    "auth.oidc.name": "Halden ID",
    "auth.scim.token": "set",
    "auth.scim.token_expires": "2027-12-31",
  }),
});
export const Network = tab("network", { "/api/settings": settingsWith(NETWORK) });
// What a change that could shut everyone out says before it is saved.
export const NetworkBeforeARiskyChange: Story = {
  ...Network,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const address = await page.findByDisplayValue("0.0.0.0:5700", {}, SLOW);
    await userEvent.clear(address);
    await userEvent.type(address, "127.0.0.1:5800");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
  },
};
const pressing =
  (name: string): Story["play"] =>
  async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name }, SLOW));
    await expect(await body.findByRole("dialog", {}, SLOW)).toBeInTheDocument();
  };
export const AddAUser: Story = { ...Users, play: pressing("Add") };
export const QualityProfile: Story = { ...Quality, play: pressing("Edit Living room") };
// Most of it from the config file, which the app cannot change.
export const FromTheConfigFile: Story = at("/settings/downloads");
export const Loading = tab("metadata", { "/api/settings": never });
// Someone who only watches.
export const AsAViewer: Story = at("/settings", {}, { scope: "openid profile library:read media:read account watch" });
