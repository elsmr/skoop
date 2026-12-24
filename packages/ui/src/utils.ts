import { type ClassValue, clsx } from "clsx";
import { createContext } from "react";
import { extendTailwindMerge } from "tailwind-merge";
import { THEME } from "./tokens";

const twMerge = extendTailwindMerge({ extend: { theme: THEME } });

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

// Every panel floating over the page — menus, peeks, suggestions — so they read as one family: opaque raised ink,
// lifted by depth, not outlined. Opaque so a long list behind composites nothing.
export const surface = "rounded-sheet bg-popover text-popover-foreground shadow-float";

// Where tooltips and menus portal to when not told: a subtree rendered into
// another document (a Picture-in-Picture window) provides that document's body.
export const PortalContainer = createContext<Element | null>(null);
