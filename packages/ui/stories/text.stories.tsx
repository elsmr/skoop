import type { Meta, StoryObj } from "@storybook/react-vite";
import { Heading, Text } from "../src/text";

const meta = {
  title: "Atoms/Text",
  render: () => (
    <div className="flex max-w-xl flex-col gap-3 p-6">
      <Heading as="h1" variant="display">
        Harbor Lights
      </Heading>
      <Heading variant="display-sm">Unwatched drama films</Heading>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <Heading>Recently added</Heading>
        <a href="#all" className="ml-auto text-meta text-muted-foreground hover:text-foreground">
          See all ›
        </a>
      </div>
      <Heading as="h3">Season 1</Heading>
      <Heading as="h4" variant="eyebrow">
        Getting ready
      </Heading>
      <Text>A lighthouse keeper's daughter and a winter that will not end. Body copy, the default.</Text>
      <Text variant="meta" tone="muted">
        2017 1h 35m Drama
      </Text>
      <Text variant="meta" tone="faint">
        Faint: added 3 days ago
      </Text>
      <Text variant="2xs" tone="muted">
        The smallest: counts and hints
      </Text>
      <Text as="span" variant="eyebrow">
        An eyebrow that is not a heading
      </Text>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
