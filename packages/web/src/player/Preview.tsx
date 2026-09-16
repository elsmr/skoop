import { useState } from "react";
import { type MediaFile, mediaUrl } from "@/api";
import { clock } from "@/player/labels";

// Thumb size comes from the first sheet that loads: the enricher only records
// the grid, and every sheet shares one geometry.
export const Preview = ({ imdbId, file, at, x }: { imdbId: string; file: MediaFile; at: number; x: number }) => {
  const tp = file.trickplay;
  const [size, setSize] = useState<{ w: number; h: number } | undefined>(undefined);
  if (!tp) return null;
  const i = Math.floor(at / tp.interval);
  const per = tp.cols * tp.rows;
  const url = mediaUrl.sheet(imdbId, file.key, Math.floor(i / per));
  const cell = i % per;
  const w = size?.w ?? 0;
  const h = size?.h ?? 0;
  return (
    <div
      className="pointer-events-none absolute bottom-full mb-2 flex -translate-x-1/2 flex-col items-center gap-1"
      style={{ left: x }}
    >
      {size ? (
        <div
          className="rounded border border-white/30 shadow-lg"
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
          onLoad={(e) =>
            setSize({ w: e.currentTarget.naturalWidth / tp.cols, h: e.currentTarget.naturalHeight / tp.rows })
          }
        />
      )}
      <span className="rounded bg-black/50 px-1.5 glass text-xs tabular-nums">{clock(at)}</span>
    </div>
  );
};
