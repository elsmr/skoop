import type { Meta, StoryObj } from "@storybook/react-vite";
import { Rating, RatingMark } from "../src/rating";

const meta = {
  title: "Atoms/Rating",
  render: () => (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center gap-4 text-meta text-muted-foreground">
        <Rating source="imdb" value="7.4" />
        <Rating source="rottenTomatoes" value="92%" score={92} />
        <Rating source="rottenTomatoes" value="41%" score={41} />
        <Rating source="tmdb" value="7.1" />
      </div>
      <div className="flex items-center gap-4 text-body">
        <Rating source="imdb" value="8.4" />
        <Rating source="rottenTomatoes" value="88%" score={88} />
        <Rating source="tmdb" value="8.0" />
      </div>
      <div className="flex items-center gap-2">
        <RatingMark source="imdb" />
        <RatingMark source="rottenTomatoes" />
        <RatingMark source="tmdb" />
      </div>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
