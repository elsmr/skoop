import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { contrast, swatches, type Theme } from "../scripts/tokens";
import base from "../tokens/base.json";

const names = (group: object) => Object.keys(group).filter((k) => !k.startsWith("$"));

// Literal class names, so Tailwind sees them.
const TEXT = {
  "2xs": "text-2xs",
  meta: "text-meta",
  body: "text-body",
  title: "text-title",
  "display-sm": "text-display-sm",
  display: "text-display",
};
const RADIUS = { sm: "rounded-sm", md: "rounded-md", lg: "rounded-lg", sheet: "rounded-sheet", xl: "rounded-xl" };
const SHADOW = { raised: "shadow-raised", lift: "shadow-lift", float: "shadow-float" };

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-3">
    <h2 className="text-title font-semibold">{title}</h2>
    {children}
  </section>
);

const Label = ({ children }: { children: ReactNode }) => (
  <span className="text-meta text-muted-foreground tabular-nums">{children}</span>
);

const Colours = ({ theme }: { theme: Theme }) => {
  const all = swatches(theme).unwrapOr([]);
  const bg = all.find((s) => s.name === "background")?.rgba ?? [0, 0, 0, 1];
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4">
      {all.map((s) => (
        <li key={s.name} className="flex items-center gap-3">
          <span
            aria-hidden
            className="size-10 shrink-0 rounded-md border border-foreground/15"
            style={{ background: `var(--${s.name})` }}
          />
          <span className="flex min-w-0 flex-col">
            <span className="text-meta font-medium">{s.name}</span>
            <Label>{`${contrast(s.rgba, bg).toFixed(2)}:1 · ${s.css}`}</Label>
          </span>
        </li>
      ))}
    </ul>
  );
};

const Motion = () => {
  const [on, setOn] = useState(false);
  const rows = [
    ...names(base.easing).map((e) => ({
      name: `ease-${e}`,
      curve: `var(--ease-${e})`,
      duration: "var(--duration-page)",
    })),
    ...names(base.spring).map((s) => {
      const name = s === "base" ? "ease-spring" : `ease-spring-${s}`;
      return { name, curve: `var(--${name})`, duration: "var(--duration-page)" };
    }),
    ...names(base.duration).map((d) => ({
      name: `duration-${d}`,
      curve: "var(--ease-out)",
      duration: `var(--duration-${d})`,
    })),
  ];
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-pressed={on}
        onClick={() => setOn(!on)}
        className="rounded-md bg-primary px-3 py-1.5 text-meta font-medium text-primary-foreground"
      >
        {"Play"}
      </button>
      {rows.map((r) => (
        <div key={r.name} className="grid grid-cols-[10rem_1fr] items-center gap-3">
          <Label>{r.name}</Label>
          <div className="h-3 rounded-full bg-muted">
            <span
              className="block size-3 rounded-full bg-foreground"
              style={{
                transform: on ? "translateX(min(30rem, 60vw))" : "none",
                transition: `transform ${r.duration} ${r.curve}`,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

const Tokens = ({ theme }: { theme: Theme }) => (
  <div className="space-y-10 p-6">
    <Section title="Colour">
      <Colours theme={theme} />
    </Section>
    <Section title="Type">
      {Object.entries(TEXT).map(([name, cls]) => (
        <p key={name} className={cls}>
          <Label>{`${name} `}</Label>
          {"Harbor Lights · 2019 · 1h 52m"}
        </p>
      ))}
    </Section>
    <Section title="Spacing">
      {names(base.spacing).map((s) => (
        <div key={s} className="grid grid-cols-[6rem_1fr] items-center gap-3">
          <Label>{s === "unit" ? "spacing" : `space-${s}`}</Label>
          <span className="h-3 bg-primary" style={{ width: s === "unit" ? "var(--spacing)" : `var(--space-${s})` }} />
        </div>
      ))}
    </Section>
    <Section title="Radius">
      <div className="flex gap-4">
        {Object.entries(RADIUS).map(([name, cls]) => (
          <div key={name} className="flex flex-col items-center gap-1">
            <span className={`size-16 bg-accent ${cls}`} />
            <Label>{name}</Label>
          </div>
        ))}
      </div>
    </Section>
    <Section title="Shadow">
      <div className="flex flex-wrap gap-8 py-6">
        {Object.entries(SHADOW).map(([name, cls]) => (
          <div key={name} className="flex flex-col items-start gap-2">
            <span className={`h-24 w-48 rounded-sheet ${name === "float" ? "bg-popover" : "bg-card"} ${cls}`} />
            <Label>{name}</Label>
          </div>
        ))}
      </div>
    </Section>
    <Section title="Art">
      <div className="flex flex-wrap gap-8">
        <div className="flex flex-col items-start gap-2">
          <span className="relative block h-32 w-56 overflow-hidden rounded-lg bg-linear-to-b from-info to-scrim grain" />
          <Label>{"grain"}</Label>
        </div>
        <div className="flex flex-col items-start gap-2">
          <span className="relative block h-32 w-56 overflow-hidden rounded-lg bg-linear-to-br from-warning to-brand">
            <span className="absolute inset-x-0 top-0 flex h-12 items-center px-3 text-body font-semibold glass-header">
              {"Header"}
            </span>
          </span>
          <Label>{"glass-header"}</Label>
        </div>
      </div>
    </Section>
    <Section title="Motion">
      <Motion />
    </Section>
  </div>
);

const meta = {
  title: "Foundations/Tokens",
  parameters: { layout: "fullscreen" },
  render: (_args, { globals }) => <Tokens theme={globals.theme === "light" ? "light" : "dark"} />,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dark: Story = { globals: { theme: "dark" } };
export const Light: Story = { globals: { theme: "light" } };
