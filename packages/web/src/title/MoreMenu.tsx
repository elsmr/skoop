import { Check, Download, Pause, Play, Repeat, Rss, Trash2, X, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import {
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@skoop/ui";
import { size } from "@/shared/format";
import { uniq } from "@/player/labels";
import { items } from "@/api/items";
import { m as msg } from "@/paraglide/messages";
import type { Follow, MediaItem } from "@skoop/contract";
import { AutoDialog } from "./AutoDialog";

// Everything on a title that is not playing or fetching. Each group is
// offered only when it applies; none at all and there is no menu.
export const MoreMenu = ({
  lead,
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
  // Ways to play and to fetch, above the rest.
  lead?: React.ReactNode;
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
  if (!lead && !watched && !replace && !onFollow && !follow && !remove) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="lg" variant="secondary" label={msg.more_actions()}>
            <MoreHorizontal aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {lead}
          {lead && (watched || replace || onFollow || follow || remove) && <DropdownMenuSeparator />}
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
                <span className="ml-auto tabular-nums text-muted-foreground">{size(replace.file.size)}</span>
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
                <Trash2 className="size-4" /> {msg.remove_from_library_ellipsis()}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <RemoveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={title}
        kind={kind}
        active={remove?.active ?? false}
        onRemove={() => remove?.run()}
      />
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

// Removing a title deletes its files, so it is always confirmed: the one red
// fill in the app that is not a way to play, told apart by its icon and verb.
export const RemoveDialog = ({
  open,
  onOpenChange,
  title,
  kind,
  active,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  kind: MediaItem["kind"];
  // Downloads still running are stopped and their data deleted too.
  active: boolean;
  onRemove: () => void;
}) => (
  <ConfirmDialog
    open={open}
    onOpenChange={onOpenChange}
    icon={<Trash2 />}
    title={msg.remove_title_q({ title })}
    description={active ? msg.delete_description_active() : msg.delete_description()}
    cancel={msg.keep_it()}
    confirm={kind === "movie" ? msg.remove_film() : msg.remove_series()}
    onConfirm={onRemove}
  />
);

export const removeTitle = (imdbId: string, title: string) =>
  items.remove(imdbId).match(
    (d) =>
      void toast(msg.removed({ name: title }), {
        description: uniq([
          d.folders.length ? msg.folder_removed({ count: d.folders.length }) : msg.no_folder(),
          d.abandoned ? msg.downloads_stopped({ count: d.abandoned }) : undefined,
        ]).join(" · "),
      }),
    (f) => void toast.error(f.message),
  );
