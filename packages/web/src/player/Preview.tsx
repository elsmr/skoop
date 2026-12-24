import { useState } from "react";
import { cn } from "@skoop/ui";
import type { MediaFile } from "@skoop/contract";
import { mediaUrl } from "@/api/streams";

// The sheet and the cell on it that show the file at a time, if it has trickplay.
const cellAt = (imdbId: string, file: MediaFile, at: number) => {
  const tp = file.trickplay;
  if (!tp) return undefined;
  const i = Math.floor(at / tp.interval);
  const per = tp.cols * tp.rows;
  return {
    url: mediaUrl.sheet(imdbId, file.key, Math.floor(i / per)),
    col: (i % per) % tp.cols,
    row: Math.floor((i % per) / tp.cols),
    ...tp,
  };
};

// Thumb size comes from the first sheet that loads: the enricher only records
// the grid, and every sheet shares one geometry. A sheet is shown only once
// it has loaded; one that never does leaves nothing, not an empty frame.
export const Preview = ({ imdbId, file, at }: { imdbId: string; file: MediaFile; at: number }) => {
  const [loaded, setLoaded] = useState<{ size: { w: number; h: number }; urls: ReadonlySet<string> } | undefined>();
  const cell = cellAt(imdbId, file, at);
  if (!cell) return null;
  const { url, col, row } = cell;
  const { w, h } = loaded?.size ?? { w: 0, h: 0 };
  return loaded?.urls.has(url) ? (
    <div
      className="rounded-sm border border-scrim-foreground/30 shadow-float"
      style={{
        width: w,
        height: h,
        backgroundImage: `url(${url})`,
        backgroundPosition: `-${col * w}px -${row * h}px`,
      }}
    />
  ) : (
    <img
      src={url}
      alt=""
      className="hidden"
      onLoad={(e) => {
        const { naturalWidth, naturalHeight } = e.currentTarget;
        setLoaded((prev) => ({
          size: prev?.size ?? { w: naturalWidth / cell.cols, h: naturalHeight / cell.rows },
          urls: new Set([...(prev?.urls ?? []), url]),
        }));
      }}
    />
  );
};

// The same thumbnail the size of the picture, over it while a skip waits for
// its frame. Until the sheet is here it is see-through: the last frame stays.
export const Standin = ({
  imdbId,
  file,
  at,
  className,
}: {
  imdbId: string;
  file: MediaFile;
  at: number;
  className?: string;
}) => {
  const cell = cellAt(imdbId, file, at);
  if (!cell) return null;
  const share = (n: number, of: number) => (of > 1 ? `${(n / (of - 1)) * 100}%` : "0%");
  const { width = 16, height = 9 } = file.video ?? {};
  return (
    <div aria-hidden className={className}>
      {/* The thumbnail has the film's shape, and sits in the frame as the film does. */}
      <div
        className={cn("absolute inset-0 m-auto", width / height > 16 / 9 ? "w-full" : "h-full")}
        style={{
          aspectRatio: width / height,
          backgroundImage: `url(${cell.url})`,
          backgroundSize: `${cell.cols * 100}% ${cell.rows * 100}%`,
          backgroundPosition: `${share(cell.col, cell.cols)} ${share(cell.row, cell.rows)}`,
        }}
      />
    </div>
  );
};
