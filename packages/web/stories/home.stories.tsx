import type { Meta, StoryObj } from "@storybook/react-vite";
import { Home } from "@/library/Home";
import { usePrefs } from "@/prefs";
import { fixture } from "./fixtures";

// Spotlight (Harbor Lights, 42% in), Continue watching, the rows and genres.
const meta = {
  title: "Home",
  component: Home,
  args: { titles: fixture.titles, loading: false, onAdd: () => {} },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <main className="px-4 pt-6 sm:px-6 lg:px-12">
        <Story />
      </main>
    ),
  ],
  beforeEach: () => usePrefs.setState({ spotlight: true, shelves: [] }),
} satisfies Meta<typeof Home>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Spotlight: Story = {};

export const WithoutSpotlight: Story = { beforeEach: () => usePrefs.setState({ spotlight: false }) };

export const Loading: Story = { args: { loading: true } };
