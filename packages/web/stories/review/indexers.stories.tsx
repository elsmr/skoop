import type { IndexerView } from "@skoop/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { type Answers, never } from "../fixtures";
import { at, OWN, REVIEW, Screen, SLOW } from "./screen";

const torznab = (name: string, more: Partial<IndexerView> = {}): IndexerView => ({
  name,
  spec: { kind: "torznab", url: `http://127.0.0.1:9117/api/v2.0/indexers/${name}/results/torznab`, api_key: "" },
  source: "web",
  enabled: true,
  check: { name, ok: true, detail: "16 results" },
  ...more,
});
const bad = (name: string, code: string, params: Record<string, string>) =>
  torznab(name, { check: { name, ok: false, code, params } });
const site: IndexerView = {
  name: "open-archive",
  spec: {
    kind: "custom",
    url: "https://archive.example/search?q={query}&cat={cat}",
    format: "json",
    kinds: ["movie", "series"],
    cat: { movie: "movies", series: "tv" },
    trackers: [],
    items: "results",
    title: "name",
    hash: "info_hash",
    seeders: "seeders",
  },
  source: "web",
  enabled: true,
  check: { name: "open-archive", ok: true, detail: "40 results" },
};
const WORKING = [torznab("halden"), torznab("vellmar"), site];
const LINE = "https://tracker.example/torznab/api?apikey=wrong";
const REFUSED = {
  name: LINE,
  ok: false,
  code: "indexer_said",
  params: { host: "tracker.example", said: "Invalid API key" },
};

const page = (list: IndexerView[], answers: Answers = {}): Story =>
  at("/settings/indexers", { ...OWN, "/api/indexers": list, ...answers });

// In setup it is the same page, in the card of its step (Setup, Indexers).
const meta = {
  title: "Review/Indexers",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

type Play = NonNullable<Story["play"]>;
const opening =
  (name: RegExp): Play =>
  async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name }, SLOW));
    await expect(await body.findByRole("dialog", {}, SLOW)).toBeInTheDocument();
  };
const pasting: Play = async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.type(await body.findByRole("textbox", {}, SLOW), LINE);
  await userEvent.click(body.getByRole("button", { name: "Add" }));
};

export const Empty: Story = page([]);
export const Working: Story = page(WORKING);
export const Checking: Story = page(
  WORKING.map((x) => ({ ...x, check: undefined })),
  { "POST /api/indexers/test": never },
);
export const SomeDoNotWork: Story = page([
  torznab("halden"),
  bad("vellmar", "indexer_unreachable", { host: "127.0.0.1:9117" }),
  bad("orbital", "indexer_http", { host: "orbital.example", status: "503" }),
  { ...site, enabled: false },
  torznab("nas", { source: "config" }),
]);
export const PastedAndBeingAsked: Story = {
  ...page(WORKING, { "POST /api/indexers/import": never }),
  play: pasting,
};
export const PastedAndRefused: Story = {
  ...page(WORKING, { "POST /api/indexers/import": [{ check: REFUSED }] }),
  play: pasting,
};
export const FixTheRefusedOne: Story = {
  ...PastedAndRefused,
  play: async (context) => {
    await pasting(context);
    await opening(/tracker\.example/)(context);
  },
};
export const Editor: Story = { ...Working, play: opening(/^halden/) };
export const EditorOfAFailingOne: Story = { ...SomeDoNotWork, play: opening(/^vellmar/) };
export const EditorWithEveryField: Story = {
  ...Working,
  play: async (context) => {
    await opening(/^open-archive/)(context);
    const body = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(within(body.getByRole("dialog")).getByRole("button", { name: "Advanced" }));
  },
};
