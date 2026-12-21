import type { Meta, StoryObj } from "@storybook/react-vite";
import { Moon, Sun } from "lucide-react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { Segmented } from "../src/segmented";

const Theme = () => {
  const [v, setV] = useState<"light" | "dark">("dark");
  return (
    <Segmented
      label="Theme"
      value={v}
      onChange={setV}
      options={[
        { value: "light", label: "Light", icon: <Sun /> },
        { value: "dark", label: "Dark", icon: <Moon /> },
      ]}
    />
  );
};

const Colour = () => {
  const [v, setV] = useState("#ffffff");
  return (
    <Segmented
      label="Colour"
      size="sm"
      value={v}
      onChange={setV}
      options={[
        { value: "#ffffff", label: "White", swatch: "#ffffff" },
        { value: "#ffd400", label: "Yellow", swatch: "#ffd400" },
      ]}
    >
      <button type="button" className="rounded-full px-3 text-meta text-muted-foreground">
        Custom
      </button>
    </Segmented>
  );
};

const Picture = () => {
  const [v, setV] = useState<"sdr" | "hdr">("sdr");
  return (
    <Segmented
      label="Picture"
      size="sm"
      tone="picture"
      value={v}
      onChange={setV}
      options={[
        { value: "sdr", label: "SDR" },
        { value: "hdr", label: "HDR" },
      ]}
    />
  );
};

const meta = {
  title: "Molecules/Segmented",
  render: () => (
    <div className="flex w-80 flex-col gap-4 p-6">
      <Theme />
      <Colour />
      <div className="rounded-lg bg-scrim/60 p-6">
        <Picture />
      </div>
      <Segmented
        label="Long"
        value="a"
        onChange={() => {}}
        options={[
          { value: "a", label: "A choice with a long name" },
          { value: "b", label: "Another" },
        ]}
      />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const dark = canvas.getByRole("radio", { name: "Dark" });
    await expect(dark).toHaveFocus();
    await expect(dark.matches(":focus-visible")).toBe(true);
    // Radix moves focus a tick after keydown and checks only while the key is down.
    await userEvent.keyboard("{ArrowLeft>}");
    const light = canvas.getByRole("radio", { name: "Light" });
    await waitFor(() => expect(light).toHaveAttribute("aria-checked", "true"));
    await userEvent.keyboard("{/ArrowLeft}");
    await expect(light).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole("radio", { name: "White" })).toHaveFocus();
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
