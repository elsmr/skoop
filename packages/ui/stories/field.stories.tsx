import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Field, Locked } from "../src/field";
import { Input } from "../src/input";
import { Switch } from "../src/switch";

const meta = {
  title: "Molecules/Field",
  render: () => (
    <div className="flex w-96 flex-col gap-5 p-6">
      <Field label="Library folder" htmlFor="folder" hint="Where finished downloads are moved to.">
        <Input id="folder" defaultValue="/media" />
      </Field>
      <Field label="Start paused" inline hint="New downloads wait until you start them.">
        <Switch label="Start paused" checked={false} onChange={() => {}} />
      </Field>
      <Field
        label="A label long enough to wrap onto a second line in this column"
        inline
        hint="And a hint that is longer still, so the two of them push against the control on the right."
      >
        <Locked tip="Set in config.toml" label="Locked" />
      </Field>
      <Field label="Small lock" inline>
        <Locked tip="Set in the environment" label="Locked" size="sm" />
      </Field>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const input = canvas.getByLabelText("Library folder");
    await expect(input).toHaveFocus();
    await expect(input.matches(":focus-visible")).toBe(true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
