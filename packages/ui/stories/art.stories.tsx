import type { Meta, StoryObj } from "@storybook/react-vite";
import { Art } from "../src/art";

const picture = (a: string, b: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="16" height="9" fill="url(#g)"/></svg>`,
  );

const meta = {
  title: "Atoms/Art",
  render: () => (
    <div className="grid grid-cols-[repeat(4,10rem)] items-start gap-4 p-6 text-meta text-muted-foreground">
      <figure className="flex flex-col gap-1.5">
        <Art src={picture("#1e3a5f", "#e0a458")} alt="Harbor Lights" />
        <figcaption>16:9, loaded</figcaption>
      </figure>
      <figure className="flex flex-col gap-1.5">
        <Art ratio="poster" src={picture("#3b1f2b", "#c96b4f")} alt="Paper Moons" />
        <figcaption>2:3</figcaption>
      </figure>
      <figure className="flex flex-col gap-1.5">
        <Art fallback="linear-gradient(160deg, #2a3b4c, #101418)" />
        <figcaption>No picture: fallback colour</figcaption>
      </figure>
      <figure className="flex flex-col gap-1.5">
        <Art src="/does-not-exist.png" radius="sm" />
        <figcaption>Failed: the muted surface</figcaption>
      </figure>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
