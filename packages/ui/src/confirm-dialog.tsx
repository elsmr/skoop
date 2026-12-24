import * as React from "react";
import { AlertDialog } from "radix-ui";
import { Button } from "./button";
import { DialogFooter, DialogHeader, DialogIcon, dialogContent, dialogOverlay } from "./dialog";
import { cn } from "./utils";

// Asks before an action that cannot be undone. Radix's AlertDialog focuses Cancel when it opens, so Enter and Escape
// are both the safe answer; only a deliberate move to the verb confirms. `icon` marks the panel and leads the verb,
// which is how a destructive confirm is told apart from a primary action in the same red. `children`, when given, is
// the trigger; else drive it with `open`.
function ConfirmDialog({
  title,
  description,
  icon,
  confirm,
  cancel,
  onConfirm,
  tone = "destructive",
  className,
  children,
  ...root
}: Omit<React.ComponentProps<typeof AlertDialog.Root>, "children"> & {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  tone?: "default" | "destructive";
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <AlertDialog.Root {...root}>
      {children && <AlertDialog.Trigger asChild>{children}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={dialogOverlay} />
        <AlertDialog.Content
          data-slot="confirm-dialog"
          className={cn(dialogContent, "sm:max-w-md", className)}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <DialogHeader>
            {icon && <DialogIcon tone={tone}>{icon}</DialogIcon>}
            <AlertDialog.Title className="text-title leading-tight font-semibold">{title}</AlertDialog.Title>
            {description && (
              <AlertDialog.Description className="text-body text-muted-foreground">
                {description}
              </AlertDialog.Description>
            )}
          </DialogHeader>
          <DialogFooter>
            <AlertDialog.Cancel asChild>
              <Button variant="secondary">{cancel}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant={tone} icon={icon} onClick={onConfirm}>
                {confirm}
              </Button>
            </AlertDialog.Action>
          </DialogFooter>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export { ConfirmDialog };
