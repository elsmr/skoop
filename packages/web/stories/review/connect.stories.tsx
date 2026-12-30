import type { Meta, StoryObj } from "@storybook/react-vite";
import { isPlatform, TITLE_BAR } from "../../.storybook/platform";
import { REVIEW } from "./screen";
// The desktop app's own page, for choosing a server: plain HTML, no React.
import page from "../../../desktop/ui/index.html?raw";

type Found = { name: string; host?: string; address: string; port: number; version?: string };
type Known = { builtin: boolean; servers: { name: string; url: string }[]; current?: string };
type Props = {
  platform: string;
  // How it was opened: Switch Server…, Add a server, or at the start of the app.
  by: "switch" | "add" | "start";
  known: Known;
  // Servers on the network; still looking without.
  found?: Found[];
  fails?: string;
  // First run with "Connect to a server" chosen.
  elsewhere?: boolean;
  // And the first server found picked.
  picks?: boolean;
};

// What the page is told that it cannot see in here: a frame, and no address of its own.
const told = (html: string, by: Props["by"]) =>
  html.replace("window.top !== window", "false").replace("location.search", JSON.stringify(`?${by}`));

const Connect = ({ platform, by, known, found, fails, elsewhere, picks }: Props) => {
  const shell = `<script>
    {
      document.documentElement.dataset.desktop = ${JSON.stringify(platform)};
      const answers = { connections: ${JSON.stringify(known)}, servers: ${JSON.stringify(found)} };
      const fails = ${JSON.stringify(fails)};
      const invoke = (cmd) =>
        cmd === "connect" && fails ? Promise.reject(fails)
        : cmd === "connect" || (cmd === "servers" && !answers.servers) ? new Promise(() => {})
        : Promise.resolve(answers[cmd] ?? null);
      window.__TAURI__ = { core: { invoke } };
      window.__TAURI_INTERNALS__ = { invoke };
    }
  </script><script src="${TITLE_BAR}"></script>`;
  const pick = picks ? `find().then(() => $("found").querySelector("button").click());` : "";
  const choose = elsewhere ? `<script>form.elements.mode.value = "server"; render(); ${pick}</script>` : "";
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- our own page, which reads localStorage
    <iframe
      key={shell + choose}
      title="Connect"
      className="block h-dvh w-full border-0"
      srcDoc={told(page, by).replace("<head>", `<head>${shell}`).replace("</body>", `${choose}</body>`)}
    />
  );
};

const NOTHING: Known = { builtin: false, servers: [] };
const SERVERS: Known = {
  builtin: true,
  servers: [
    { name: "Living room NAS", url: "http://nas.local:5700" },
    { name: "skoop.example.com", url: "https://skoop.example.com" },
  ],
};
const FOUND: Found[] = [
  { name: "Living room NAS", host: "nas.local", address: "192.168.1.20", port: 5700, version: "0.4.0" },
  { name: "Skoop", host: "attic-pc.local", address: "192.168.1.31", port: 5700, version: "0.3.2" },
];

const meta = {
  title: "Review/Connect",
  component: Connect,
  parameters: REVIEW,
  args: { platform: "windows", by: "switch", known: NOTHING },
  // Only the app has this page, so a browser here is Windows.
  render: (args, { globals }) => (
    <Connect {...args} platform={isPlatform(globals.platform) && globals.platform === "macos" ? "macos" : "windows"} />
  ),
} satisfies Meta<typeof Connect>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FirstRun: Story = {};
export const Looking: Story = { args: { elsewhere: true } };
export const ServersFound: Story = { args: { elsewhere: true, found: FOUND } };
export const ServerPicked: Story = { args: { elsewhere: true, found: FOUND, picks: true } };
export const NoServerFound: Story = { args: { elsewhere: true, found: [] } };
export const YourServers: Story = { args: { known: SERVERS } };
export const AddAServer: Story = { args: { by: "add", known: SERVERS, found: FOUND } };
export const CouldNotConnect: Story = {
  args: {
    by: "start",
    known: { ...SERVERS, current: "http://nas.local:5700" },
    fails: "Could not reach http://nas.local:5700. Is Skoop running there?",
  },
};
