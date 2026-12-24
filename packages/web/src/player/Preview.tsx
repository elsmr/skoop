import { useState } from "react";
import { clock } from "@/player/labels";
import type { MediaFile } from "@skoop/contract";
import { mediaUrl } from "@/api/streams";

// Thumb size comes from the first sheet that loads: the enricher only records
// the grid, and every sheet shares one geometry. A sheet is shown only once
// it has loaded; one that never does leaves just the clock, not an empty frame.
export const Preview = ({ imdbId, file, at, x }: { imdbId: string; file: MediaFile; at: number; x: number }) => {
  const tp = file.trickplay;
  const [loaded, setLoaded] = useState<{ size: { w: number; h: number }; urls: ReadonlySet<string> } | undefined>();
  if (!tp) return null;
  const i = Math.floor(at / tp.interval);
  const per = tp.cols * tp.rows;
  const url = mediaUrl.sheet(imdbId, file.key, Math.floor(i / per));
  const cell = i % per;
  const w = loaded?.size.w ?? 0;
  const h = loaded?.size.h ?? 0;
  return (
    <div
      className="pointer-events-none absolute bottom-full mb-0.5 flex -translate-x-1/2 flex-col items-center gap-1"
      style={{ left: x }}
    >
      {loaded?.urls.has(url) ? (
        <div
          className="rounded-sm border border-scrim-foreground/30 shadow-float"
          style={{
            width: w,
            height: h,
            backgroundImage: `url(${url})`,
            backgroundPosition: `-${(cell % tp.cols) * w}px -${Math.floor(cell / tp.cols) * h}px`,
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
              size: prev?.size ?? { w: naturalWidth / tp.cols, h: naturalHeight / tp.rows },
              urls: new Set([...(prev?.urls ?? []), url]),
            }));
          }}
        />
      )}
      <span className="rounded-sm bg-scrim/65 px-1.5 glass text-meta tabular-nums">{clock(at)}</span>
    </div>
  );
};
