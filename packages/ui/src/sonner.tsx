"use client";

import { CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { Spinner } from "./spinner";

// Raised ink like every panel. Sonner styles its own parts by attribute, so ours need `!` to win.
const Toaster = ({ theme = "system", toastOptions, ...props }: ToasterProps) => {
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4 text-success" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4 text-warning" />,
        error: <OctagonXIcon className="size-4 text-destructive" />,
        loading: <Spinner />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--popover)",
          "--border-radius": "var(--radius-sheet)",
        } as React.CSSProperties
      }
      toastOptions={{
        ...toastOptions,
        classNames: {
          toast: "shadow-float! text-body!",
          description: "text-muted-foreground!",
          actionButton:
            "h-8! rounded-full! bg-accent! px-3.5! text-meta! font-semibold! text-foreground! hover:bg-foreground/18!",
          cancelButton: "h-8! rounded-full! bg-transparent! px-3.5! text-meta! font-semibold! text-muted-foreground!",
          ...toastOptions?.classNames,
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
