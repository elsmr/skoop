import type { Meta, StoryObj } from "@storybook/react-vite";
import { Kbd, KbdCombo } from "../src/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../src/tooltip";

const meta = {
  title: "Atoms/Kbd",
  render: () => (
    <div className="flex flex-col gap-4 p-6 text-meta text-muted-foreground">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex items-center gap-1.5">
          <Kbd>/</Kbd> search
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↑↓</Kbd> move
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>esc</Kbd> close
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>Space</Kbd> play
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex items-center gap-1.5">
          <KbdCombo keys={["⇧", "P"]} /> from the beginning
        </span>
        <span className="flex items-center gap-1.5">
          <KbdCombo keys={["⌘", "↵"]} /> play
        </span>
      </div>
      <Tooltip open>
        <TooltipTrigger className="w-fit">In a tooltip</TooltipTrigger>
        <TooltipContent side="right" className="flex items-center gap-2 py-1 pr-1.5">
          Activity <Kbd>D</Kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
