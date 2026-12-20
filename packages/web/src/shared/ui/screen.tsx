import { ArrowLeft } from "lucide-react";
import * as React from "react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/utils";

// Escape leaves a full page. Dialogs and menus on it claim Escape first
// (Radix marks the event handled).
function useEscape(onClose: () => void) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

function BackButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className={cn("-ml-2 gap-1.5 text-muted-foreground", className)}
      icon={<ArrowLeft aria-hidden />}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

const WIDTH = { md: "max-w-md", "2xl": "max-w-2xl", "5xl": "max-w-5xl" } as const;

// A page over the library: a pinned bar with the way back (and `title`
// beside it), then the page's own content. `width` is the column both share;
// `className` adjusts the content's.
function Screen({
  back,
  onClose,
  title,
  width = "5xl",
  className,
  children,
}: {
  back: string;
  onClose: () => void;
  title?: React.ReactNode;
  width?: keyof typeof WIDTH;
  className?: string;
  children: React.ReactNode;
}) {
  useEscape(onClose);
  return (
    <>
      <div
        data-tauri-drag-region="deep"
        className="sticky top-0 z-30 border-b bg-background/55 glass macos:px-(--toolbar-inset)"
      >
        <div className={cn("mx-auto flex h-12 items-center gap-2 px-4 sm:px-6 macos:h-(--toolbar-h)", WIDTH[width])}>
          <BackButton label={back} onClick={onClose} />
          {title && <span className="text-sm font-medium">{title}</span>}
        </div>
      </div>
      <main id="main" className={cn("mx-auto px-4 pb-16 sm:px-6", WIDTH[width], className)} tabIndex={-1}>
        {children}
      </main>
    </>
  );
}

export { BackButton, Screen, useEscape };
