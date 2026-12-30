import type { MediaFile } from "@skoop/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor } from "storybook/test";
import { recorded } from "../fixtures";
import { at, REVIEW, Screen } from "./screen";

const FILES = "/api/items/tt0000002/files";
const recordedFiles = recorded(FILES);
// Played as it is: a still of twelve minutes stands in for the episode (fixtures/media).
const files = (patch: Partial<MediaFile> = {}) => ({
  [FILES]: Array.isArray(recordedFiles)
    ? recordedFiles.map((f: MediaFile) => ({ ...f, container: "mp4", audio: f.audio.slice(0, 1), ...patch }))
    : [],
});
const PLAY = "/title/tt0000002/play/S01E03";

// In the browser a <video>, in the app mpv, whose picture is under the page and so not here.
const meta = {
  title: "Review/Player",
  component: Screen,
  parameters: REVIEW,
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;

const pressing =
  (key: string): Story["play"] =>
  async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument;
    await waitFor(() => expect(doc.querySelector("[data-zone]")).toBeInTheDocument(), { timeout: 10_000 });
    await userEvent.keyboard(key);
  };

export const Controls: Story = at(`${PLAY}?t=312`, files());
export const Episodes: Story = { ...Controls, play: pressing("e") };
export const Subtitles: Story = { ...Controls, play: pressing("c") };
export const Audio: Story = { ...Controls, play: pressing("a") };
export const NextUp: Story = at("/title/tt0000002/play/S01E02?t=690", files());
export const Preparing: Story = at(PLAY, files({ container: "mkv", indexed: false }));
export const CannotPlay: Story = at(
  PLAY,
  files({ video: { index: 0, type: "video", codec: "mpeg2video", default: true, forced: false } }),
);
