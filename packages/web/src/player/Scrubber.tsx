import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { cn, DUR, spring } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { clock } from "@/player/labels";
import { Preview } from "@/player/Preview";
import { distance, segments, type Skipping, targetOf } from "@/player/skip";
import type { MediaFile } from "@skoop/contract";

const ROLL = {
  from: (dir: number) => ({ y: `${dir * 90}%`, opacity: 0, position: "relative" as const }),
  at: { y: 0, opacity: 1, position: "relative" as const },
  // Out of the flow at once, so a wide digit does not hold a colon's column open.
  to: (dir: number) => ({ y: `${dir * -90}%`, opacity: 0, position: "absolute" as const, insetInline: 0 }),
};
// Each character is a column of its own, counted from the right, so only what
// changed rolls: up going forward, down going back.
const Roll = ({ text, dir }: { text: string; dir: number }) => (
  <span className="inline-flex">
    {[...text].map((c, i) => (
      <span key={text.length - i} className="relative inline-block">
        <AnimatePresence initial={false} custom={dir}>
          <m.span
            key={c}
            custom={dir}
            variants={ROLL}
            initial="from"
            animate="at"
            exit="to"
            transition={spring()}
            className="inline-block text-center"
          >
            {c}
          </m.span>
        </AnimatePresence>
      </span>
    ))}
  </span>
);

// The pill gives a little per press, and more for a longer way.
const DOT = 14;
const pillOf = (total: number, text: string) => {
  const grow = Math.min(1, Math.abs(total) / 120);
  return { width: text.length * (8 + grow) + 18, height: 26 + grow * 8, fontSize: 13 + grow * 2 };
};

// The position, as one bar: what has played, is buffered and has downloaded,
// cut at the intro and the credits. The dot grows into the distance of a skip.
// Pointing at the bar or dragging it shows what is there. Its keys are the
// player's (Player onKey), which hears them wherever focus is.
export const Scrubber = ({
  imdbId,
  file,
  time,
  buffered = 0,
  available,
  duration,
  skip,
  onDrag,
  onDrop,
}: {
  imdbId: string;
  file: MediaFile;
  // Where the skip or the drag has got to, while there is one.
  time: number;
  buffered?: number;
  // Seconds of a file still downloading that can be played: a seek stops
  // there, and the track past it is hatched. Undefined for a whole file.
  available?: number;
  duration: number;
  skip?: Skipping;
  onDrag: (t: number) => void;
  onDrop: () => void;
}) => {
  const [hover, setHover] = useState<number>();
  const pill = useRef<HTMLSpanElement>(null);
  const pressed = useEffectEvent(() => {
    if (!skip || skip.drag || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const d = skip.dir;
    pill.current?.animate(
      skip.stuck ? { translate: ["0", `${5 * d}px`, `${-3 * d}px`, "0"] } : { scale: ["1", "1.14", "1"] },
      { duration: DUR.base * 1000, easing: "ease-out" },
    );
  });
  useEffect(() => pressed(), [skip?.n]);

  const text = skip && distance(skip.total);
  const box = text ? pillOf(skip.total, text) : { width: DOT, height: DOT, fontSize: DOT };
  const front = available !== undefined && available < duration ? available : undefined;
  const drag = skip?.drag === true;
  const atFront = front !== undefined && skip !== undefined && targetOf(skip) >= front - 1.5;
  // A skip by key moves the picture itself, so nothing shows over the bar but that it has run out.
  const peek = drag ? time : skip ? undefined : hover;
  const missing = front !== undefined && peek !== undefined && !drag && peek > front;
  const said = atFront ? msg.downloaded_up_to_here() : missing ? msg.not_downloaded_yet() : undefined;
  // Nothing divides by a length that is not known yet.
  const whole = duration || 1;
  const cuts = segments(file.skips, whole);
  const kind = peek === undefined ? undefined : cuts.find((c) => peek >= c.from && peek < c.to)?.kind;
  const timeAt = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * duration;
  };
  const place = (t: number) => `${duration ? (Math.min(t, duration) / duration) * 100 : 0}%`;
  return (
    <>
      <div
        role="slider"
        tabIndex={0}
        data-zone="scrub"
        data-skipping={skip && !drag ? "" : undefined}
        data-drag={drag ? "" : undefined}
        aria-label={msg.position()}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(Math.min(time, duration || time))}
        aria-valuetext={
          front === undefined
            ? msg.time_of_duration({ time: clock(time), duration: clock(duration) })
            : msg.time_of_duration_downloaded({ time: clock(time), duration: clock(duration), front: clock(front) })
        }
        className="scrub relative h-7 w-full cursor-pointer touch-none outline-none select-none"
        style={{
          "--at": Math.min(time, whole),
          "--ahead": Math.max(buffered, time),
          "--have": front ?? whole,
          "--dur": whole,
          "--w": `${box.width}px`,
        }}
        onPointerMove={(e) => {
          setHover(timeAt(e));
          if (drag) onDrag(timeAt(e));
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerDown={(e) => {
          if (e.button !== 0 || !duration) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          onDrag(timeAt(e));
        }}
        onPointerUp={() => drag && onDrop()}
        onPointerCancel={() => drag && onDrop()}
      >
        {cuts.map((c) => (
          <div key={c.from} className="scrub-segment" style={{ "--from": c.from, "--to": c.to }}>
            {front !== undefined && <i className="scrub-pending" />}
            <i className="scrub-have" />
            <i className="scrub-ahead" />
            <i className="scrub-played" />
          </div>
        ))}
        {(peek !== undefined || atFront) && duration > 0 && (
          <span
            aria-hidden
            data-wide={file.trickplay && peek !== undefined && !missing ? "" : undefined}
            className="scrub-peek pointer-events-none absolute bottom-full mb-2 flex -translate-x-1/2 flex-col items-center gap-1 text-meta font-medium whitespace-nowrap tabular-nums [text-shadow:var(--text-shadow-art)]"
            style={{ "--peek": place(peek ?? time) }}
          >
            {peek !== undefined && !missing && <Preview imdbId={imdbId} file={file} at={peek} />}
            <span className="flex gap-1.5 rounded-sm bg-scrim/65 px-1.5 glass-sm">
              {peek !== undefined && clock(peek)}
              {said ? (
                <span className="text-scrim-foreground/70">{said}</span>
              ) : (
                kind && (
                  <span className="text-scrim-foreground/70">{kind === "intro" ? msg.intro() : msg.credits()}</span>
                )
              )}
            </span>
          </span>
        )}
        <span className="scrub-knob">
          <span ref={pill} className="absolute">
            <m.span
              initial={false}
              animate={{ width: box.width, height: box.height }}
              transition={spring()}
              style={{ fontSize: box.fontSize }}
              className={cn(
                "scrub-dot absolute grid -translate-1/2 place-items-center overflow-hidden rounded-full bg-scrim-foreground leading-snug font-semibold whitespace-nowrap text-scrim tabular-nums shadow-knob",
              )}
            >
              {text && skip && <Roll text={text} dir={skip.dir} />}
            </m.span>
          </span>
        </span>
      </div>
      {/* Beside the slider, whose own children are not read out. */}
      <span className="sr-only" aria-live="polite">
        {skip && !drag && text
          ? skip.total < 0
            ? msg.back_seconds({ s: Math.round(-skip.total) })
            : msg.forward_seconds({ s: Math.round(skip.total) })
          : ""}
      </span>
    </>
  );
};
