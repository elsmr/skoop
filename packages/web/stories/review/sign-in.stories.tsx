import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Consent } from "@/auth/Consent";
import { Login } from "@/auth/Login";
import { type Answers, refused } from "../fixtures";
import { at, REVIEW, Screen } from "./screen";

// These pages read the address bar itself, so a story's query goes there and leaves with it.
const query = (o: Record<string, string>) => () => {
  const change = (how: (p: URLSearchParams, key: string, value: string) => void) => {
    const url = new URL(location.href);
    for (const [k, v] of Object.entries(o)) how(url.searchParams, k, v);
    history.replaceState(null, "", url);
  };
  change((p, k, v) => p.set(k, v));
  return () => change((p, k) => p.delete(k));
};
const server = (status: object, more: Answers = {}) => ({
  answers: { "/oauth/status": { user: null, claimable: false, ...status }, ...more },
});

const meta = {
  title: "Review/Sign in",
  component: Login,
  args: { onDone: () => {} },
  parameters: { ...REVIEW, ...server({}) },
} satisfies Meta<typeof Login>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SignIn: Story = {};
export const WrongPassword: Story = {
  parameters: server({}, { "POST /oauth/login": refused(401, "", { error: "wrong name or password" }) }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.type(await page.findByLabelText("Username"), "dev");
    await userEvent.type(page.getByLabelText("Password"), "nope");
    await userEvent.click(page.getByRole("button", { name: "Sign in" }));
    await expect(await page.findByRole("alert")).toBeInTheDocument();
  },
};
export const WithAProvider: Story = { parameters: server({ provider: "Halden ID" }) };
export const RefusedByTheProvider: Story = {
  parameters: server({ provider: "Halden ID" }),
  beforeEach: query({ error: "ungrouped" }),
};
export const ServerNotReachable: Story = {
  parameters: { answers: { "/oauth/status": () => Promise.reject(new TypeError("offline")) } },
};
// A server without an owner asks for the code it printed.
export const SetupCode: Story = { parameters: server({ claimable: true }) };
export const WrongSetupCode: Story = {
  parameters: server(
    { claimable: true },
    { "POST /oauth/claim/check": refused(403, "", { error: "that code is not right" }) },
  ),
  beforeEach: query({ token: "ABCDEFGH" }),
};
export const FirstAccount: Story = {
  parameters: server({ claimable: true }, { "POST /oauth/claim/check": {} }),
  beforeEach: query({ token: "K7QM2XRD" }),
};
// The same in the desktop app, which hands the code over itself.
export const FirstAccountInTheApp: Story = {
  ...FirstAccount,
  parameters: { ...FirstAccount.parameters, inApp: true },
};

export const SignInATv: Story = { render: () => <Screen />, ...at("/activate") };
export const ATvThatAsks: Story = {
  render: () => <Screen />,
  ...at("/activate?code=K7QM2XRD", {
    "/oauth/device": {
      client: "skoop-tv",
      code: "K7QM2XRD",
      device: { name: "Living room TV", model: "Google TV Streamer" },
    },
  }),
};
export const AnAppAsksForAccess: Story = {
  render: () => <Consent />,
  parameters: {
    answers: {
      "/oauth/consent": {
        name: "Claude",
        verified: true,
        clientHost: "claude.ai",
        redirectHost: "claude.ai",
        loopback: false,
        scopes: ["library:read", "watch", "downloads:write", "follows:write"],
        groups: [
          { name: "library", scopes: ["library:read", "watch"] },
          { name: "downloads", scopes: ["downloads:write", "follows:write"] },
        ],
        resources: ["mcp"],
      },
    },
  },
};
