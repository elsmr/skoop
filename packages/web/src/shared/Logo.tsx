import type { AnimationPlaybackControls, AnimationSequence } from "motion";
import { useAnimate, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { type ComponentProps, useId, useRef } from "react";
import { closed, EYES, peek, settle } from "./logo-peek";

const SCOOP = "M18 12Q15 32 18 52Q36 46 52 34Q54 32 52 30Q36 18 18 12Z";

// Styled in wordmark.css. One word for assistive tech, five spans for the arc.
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      <span className="sr-only">Skoop</span>
      <span aria-hidden className="wordmark">
        {"Skoop".split("").map((ch, i) => (
          <span key={i}>{ch}</span>
        ))}
      </span>
    </span>
  );
}

// Hovering plays one peek (logo-peek.ts); leaving mid-way settles the eyes shut.
export function Logo(props: ComponentProps<typeof m.svg>) {
  const id = useId();
  const [scope, animate] = useAnimate();
  const still = useReducedMotion();
  const playing = useRef<AnimationPlaybackControls>(undefined);
  const play = (sequence: AnimationSequence) => {
    if (still) return;
    playing.current?.stop();
    playing.current = animate(sequence);
  };
  return (
    <m.svg
      ref={scope}
      viewBox="0 0 64 64"
      fill="var(--brand)"
      stroke="var(--brand)"
      strokeWidth={10}
      strokeLinejoin="round"
      onHoverStart={() => play(peek())}
      onHoverEnd={() => play(settle)}
      {...props}
    >
      <mask id={id}>
        <path fill="#fff" stroke="#fff" d={SCOOP} /* token-exempt: mask luminance, white shows */ />
        <g stroke="none" fill="#000" /* token-exempt: mask luminance, black hides */>
          <path className="eye-l" d={closed(EYES.l)} />
          <path className="eye-r" d={closed(EYES.r)} />
        </g>
      </mask>
      <g transform="rotate(-12 32 32)">
        <g className="face">
          <g className="trail">
            <path opacity={0.35} transform="translate(-8 0)" d={SCOOP} />
          </g>
          <rect width={64} height={64} stroke="none" mask={`url("#${id}")`} />
        </g>
      </g>
    </m.svg>
  );
}
