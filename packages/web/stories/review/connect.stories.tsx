import type { Meta, StoryObj } from "@storybook/react-vite";
import { isPlatform, TITLE_BAR } from "../../.storybook/platform";
import { REVIEW } from "./screen";
// The desktop app's own page, before there is a server: plain HTML, no React.
import page from "../../../desktop/ui/index.html?raw";

type Server = { name: string; host?: string; address: string; port: number; version?: string; url?: string };
type Props = { platform: string; servers?: Server[]; fails?: string; mode?: "server"; url?: string };

const Connect = ({ platform, servers, fails, mode, url }: Props) => {
  const stored = mode ? { mode, url } : null;
  const shell = `<script>
    {
    document.documentElement.dataset.desktop = ${JSON.stringify(platform)};
    localStorage.setItem("skoop.connection", ${JSON.stringify(JSON.stringify(stored))});
    const servers = ${JSON.stringify(servers)}, fails = ${JSON.stringify(fails)};
    const invoke = async (cmd) => {
      if (cmd === "servers") return servers ?? new Promise(() => {});
      if (cmd === "connect") return fails ? Promise.reject(fails) : new Promise(() => {});
      return null;
    };
    window.__TAURI__ = { core: { invoke } };
    window.__TAURI_INTERNALS__ = { invoke };
    }
  </script><script src="${TITLE_BAR}"></script>`;
  // Switch Server…, which asks; without it the page connects to what it remembers.
  const asking = fails === undefined ? page.replace("location.search", '"?switch"') : page;
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- our own page, which keeps its choice in localStorage
    <iframe
      key={shell}
      title="Connect"
      className="block h-dvh w-full border-0"
      srcDoc={asking.replace("<head>", `<head>${shell}`)}
    />
  );
};

const meta = {
  title: "Review/Connect",
  component: Connect,
  parameters: REVIEW,
  args: { platform: "windows" },
  // Only the app has this page, so a browser here is Windows.
  render: (args, { globals }) => (
    <Connect {...args} platform={isPlatform(globals.platform) && globals.platform === "macos" ? "macos" : "windows"} />
  ),
} satisfies Meta<typeof Connect>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FirstRun: Story = {};
export const ServersFound: Story = {
  args: {
    mode: "server",
    servers: [
      { name: "Living room NAS", host: "nas.local", address: "192.168.1.20", port: 5700, version: "0.4.0" },
      { name: "Skoop", host: "attic-pc.local", address: "192.168.1.31", port: 5700, version: "0.3.2" },
    ],
  },
};
export const Looking: Story = { args: { mode: "server" } };
export const NoServerFound: Story = { args: { mode: "server", servers: [] } };
export const CouldNotConnect: Story = {
  args: {
    mode: "server",
    url: "http://nas.local:5700",
    servers: [],
    fails: "Could not reach http://nas.local:5700. Is Skoop running there?",
  },
};
