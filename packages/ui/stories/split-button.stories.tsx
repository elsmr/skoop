import type { Meta, StoryObj } from "@storybook/react-vite";
import { List, Play, Plus, RotateCcw } from "lucide-react";
import { expect, waitFor, within } from "storybook/test";
import { Button } from "../src/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../src/dropdown-menu";
import { SplitButton, SplitButtonTrigger } from "../src/split-button";

const Profiles = () => (
  <DropdownMenuContent align="start">
    <DropdownMenuLabel>Quality profile</DropdownMenuLabel>
    <DropdownMenuRadioGroup value="hd">
      <DropdownMenuRadioItem value="hd">1080p</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="uhd">2160p HDR</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  </DropdownMenuContent>
);

const meta = {
  title: "Molecules/SplitButton",
  parameters: { a11y: { context: "body" } },
  render: () => (
    <div className="flex flex-col items-start gap-4 p-6">
      <SplitButton>
        <Button size="lg" icon={<Play className="fill-current" />}>
          Play
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SplitButtonTrigger size="lg" label="More ways to play" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem>
              <RotateCcw /> From the beginning
            </DropdownMenuItem>
            <DropdownMenuItem>
              <List /> Choose release
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SplitButton>
      <SplitButton>
        <Button size="lg" icon={<Plus />}>
          Add to library
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SplitButtonTrigger size="lg" label="Quality profile" hint="1080p" />
          </DropdownMenuTrigger>
          <Profiles />
        </DropdownMenu>
      </SplitButton>
      <SplitButton>
        <Button size="lg" variant="secondary" icon={<Plus />}>
          Download missing
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SplitButtonTrigger size="lg" variant="secondary" label="Quality profile" hint="2160p HDR" />
          </DropdownMenuTrigger>
          <Profiles />
        </DropdownMenu>
      </SplitButton>
      <SplitButton>
        <Button size="sm" variant="secondary" disabled>
          Downloading
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SplitButtonTrigger size="sm" variant="secondary" label="Download options" disabled />
          </DropdownMenuTrigger>
          <Profiles />
        </DropdownMenu>
      </SplitButton>
    </div>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const main = body.getByRole("button", { name: "Add to library" });
    const menu = body.getByRole("button", { name: "Quality profile, 1080p" });
    await expect(menu.getBoundingClientRect().height).toBe(main.getBoundingClientRect().height);
    await userEvent.click(menu);
    await expect(await body.findByRole("menuitemradio", { name: "1080p" })).toBeChecked();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu).toHaveFocus());
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
