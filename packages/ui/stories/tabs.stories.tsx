import type { Meta, StoryObj } from "@storybook/react-vite";
import { Captions, Download, SlidersHorizontal } from "lucide-react";
import { expect, waitFor } from "storybook/test";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../src/tabs";

const SECTIONS = [
  { id: "general", label: "General", Icon: SlidersHorizontal },
  { id: "subtitles", label: "Subtitles", Icon: Captions },
  { id: "downloads", label: "Downloads", Icon: Download },
];

const meta = {
  title: "Molecules/Tabs",
  render: () => (
    <div className="flex flex-col gap-10 p-6">
      <Tabs defaultValue="1">
        <TabsList label="Seasons">
          {[1, 2, 3].map((n) => (
            <TabsTrigger key={n} value={String(n)} size="sm">
              Season {n}
            </TabsTrigger>
          ))}
          <TabsTrigger value="4" size="sm" disabled>
            Season 4
          </TabsTrigger>
        </TabsList>
        {[1, 2, 3].map((n) => (
          <TabsContent key={n} value={String(n)} className="text-body">
            Episodes of season {n}
          </TabsContent>
        ))}
      </Tabs>
      <Tabs defaultValue="general" orientation="vertical" className="flex-row gap-8">
        <TabsList label="Settings" className="w-44">
          {SECTIONS.map(({ id, label, Icon }) => (
            <TabsTrigger key={id} value={id}>
              <Icon aria-hidden /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {SECTIONS.map(({ id, label }) => (
          <TabsContent key={id} value={id} className="text-body">
            {label} settings
          </TabsContent>
        ))}
      </Tabs>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const one = canvas.getByRole("tab", { name: "Season 1" });
    await expect(one).toHaveFocus();
    await expect(one.matches(":focus-visible")).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(canvas.getByRole("tab", { name: "Season 2" })).toHaveAttribute("aria-selected", "true"));
    await expect(canvas.getByRole("tabpanel", { name: "Season 2" })).toHaveTextContent("Episodes of season 2");
    const general = canvas.getByRole("tab", { name: "General" });
    await userEvent.click(general);
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(canvas.getByRole("tab", { name: "Subtitles" })).toHaveAttribute("aria-selected", "true"),
    );
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
