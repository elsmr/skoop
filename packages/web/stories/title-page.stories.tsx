import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { TitlePage } from "@/title/TitlePage";
import { fixture, title } from "./fixtures";

// The hero's buttons come from title/actions.ts: one primary that says what
// happens (play, downloading, waiting, add), a secondary, the rest in ⋯.
const meta = {
  title: "TitlePage",
  component: TitlePage,
  args: { imdbId: "tt0000001", titles: fixture.titles, onPlay: () => {}, onClose: () => {} },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TitlePage>;
export default meta;
type Story = StoryObj<typeof meta>;

const heading =
  (name: string): Story["play"] =>
  async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("heading", { level: 1, name })).toBeInTheDocument();
  };

// Primary: Resume (dev is 42% in).
export const Movie: Story = {
  args: { subs: title("Harbor Lights").subs },
  play: heading("Harbor Lights"),
};

// Primary: Play the next episode; the episode rows below.
export const Series: Story = { args: { imdbId: "tt0000002" }, play: heading("Quiet Signal") };

// Primary: Downloading, while episodes arrive.
export const Downloading: Story = {
  args: { imdbId: "tt0000013" },
  play: heading("Tidewater Hollow"),
};

// Primary: waiting for peers.
export const Stalled: Story = { args: { imdbId: "tt0000009" }, play: heading("Orbital Decay") };

// In the catalogue only: Add.
export const Catalogue: Story = { args: { imdbId: "tt0000005" }, play: heading("The Cartographer's Daughter") };
