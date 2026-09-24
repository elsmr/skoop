import { Check, Download, MoreHorizontal, Pause, Play, Repeat, Rss, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { gb } from "@/model";
import { m as msg } from "@/paraglide/messages";
import type { Follow, MediaItem } from "@skoop/contract";
import { AutoDialog } from "./AutoDialog";

// Everything on a title that is not playing or fetching. Each group is
// offered only when it applies; none at all and there is no menu.
export const MoreMenu = ({
  kind,
  title,
  seasons,
  watched,
  replace,
  follow,
  onFollow,
  onSetFollow,
  onStopFollow,
  remove,
}: {
  kind: MediaItem["kind"];
  title: string;
  seasons: number[];
  watched?: { all: boolean; toggle: () => void };
  replace?: { run: () => void; file?: { href: string; size: number } };
  follow?: Follow;
  // Set while there is nothing followed and following would fetch something.
  onFollow?: (scope: string) => void;
  onSetFollow: (state: Follow["state"]) => void;
  onStopFollow: () => void;
  remove?: { active: boolean; run: () => void };
}) => {
  const [choosing, setChoosing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!watched && !replace && !onFollow && !follow && !remove) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="outline" aria-label={msg.more_actions()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {watched && (
            <DropdownMenuItem onClick={watched.toggle}>
              <Check className="size-4" />
              {watched.all ? msg.mark_unwatched() : kind === "movie" ? msg.mark_watched() : msg.mark_all_watched()}
            </DropdownMenuItem>
          )}
          {replace && (
            <DropdownMenuItem onClick={replace.run}>
              <Repeat className="size-4" /> {msg.replace_with_another_release()}
            </DropdownMenuItem>
          )}
          {replace?.file && (
            <DropdownMenuItem asChild>
              <a href={replace.file.href}>
                <Download className="size-4" /> {msg.download_file()}
                <span className="ml-auto tabular-nums text-muted-foreground">{gb(replace.file.size)}</span>
              </a>
            </DropdownMenuItem>
          )}
          {(watched || replace) && (onFollow || follow || remove) && <DropdownMenuSeparator />}
          {onFollow && kind === "series" && (
            <DropdownMenuItem onClick={() => setChoosing(true)}>
              <Rss className="size-4" /> {msg.auto_download_ellipsis()}
            </DropdownMenuItem>
          )}
          {onFollow && kind === "movie" && (
            <DropdownMenuItem onClick={() => onFollow("*")}>
              <Rss className="size-4" /> {msg.download_when_better()}
            </DropdownMenuItem>
          )}
          {follow &&
            (follow.state === "active" ? (
              <DropdownMenuItem onClick={() => onSetFollow("paused")}>
                <Pause className="size-4" /> {msg.pause_auto_download()}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => onSetFollow("active")}>
                <Play className="size-4" /> {msg.resume_auto_download()}
              </DropdownMenuItem>
            ))}
          {follow && (
            <DropdownMenuItem onClick={onStopFollow}>
              <X className="size-4" /> {msg.stop_auto_download()}
            </DropdownMenuItem>
          )}
          {remove && (
            <>
              {(watched || replace || onFollow || follow) && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                <Trash2 className="size-4" /> {msg.delete_from_library()}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{msg.delete_title_q({ title })}</DialogTitle>
            <DialogDescription>
              {remove?.active ? msg.delete_description_active() : msg.delete_description()}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {msg.cancel()}
            </Button>
            <Button
              variant="destructive"
              icon={<Trash2 />}
              onClick={() => {
                setConfirming(false);
                remove?.run();
              }}
            >
              {msg.delete()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {onFollow && (
        <AutoDialog
          open={choosing}
          onOpenChange={setChoosing}
          seasons={seasons}
          onPick={(scope) => {
            setChoosing(false);
            onFollow(scope);
          }}
        />
      )}
    </>
  );
};
