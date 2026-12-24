import type { Meta, StoryObj } from "@storybook/react-vite";
import { KeyRound } from "lucide-react";
import { Button } from "../src/button";
import { Callout, CalloutTitle } from "../src/callout";

const meta = {
  title: "Molecules/Callout",
  render: () => (
    <div className="flex max-w-xl flex-col gap-4 p-6">
      <Callout tone="info">Subtitles are fetched from SubDL when a title finishes downloading.</Callout>
      <Callout tone="warning">
        This app redirects to your own machine. Approve it only if you started it yourself.
      </Callout>
      <Callout tone="error" role="region" aria-labelledby="callout-setup">
        <CalloutTitle asChild>
          <h2 id="callout-setup">Finish setting up</h2>
        </CalloutTitle>
        <ul className="space-y-1.5 text-muted-foreground">
          <li>No indexer is enabled, so nothing can be searched.</li>
          <li>The library folder does not exist yet.</li>
        </ul>
      </Callout>
      <Callout tone="info" icon={<KeyRound aria-hidden />}>
        <CalloutTitle>Sign-in codes expire after ten minutes</CalloutTitle>
        <p className="text-muted-foreground">Ask for a new one on the TV if this one stopped working.</p>
        <Button size="xs" variant="secondary">
          New code
        </Button>
      </Callout>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
