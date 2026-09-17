import * as m from "motion/react-m";
import { type ComponentProps, useId } from "react";

const SCOOP = "M18 12Q15 32 18 52Q36 46 52 34Q54 32 52 30Q36 18 18 12Z";
const EYES = "M20.5 30a3.5 3.5 0 0 1 7 0M32.5 30a3.5 3.5 0 0 1 7 0";

const snap = { type: "spring", stiffness: 500, damping: 22 } as const;
// Trail follows on a looser spring so it visibly lags the body, then catches up.
const drag = { type: "spring", stiffness: 180, damping: 16, delay: 0.05 } as const;

export function Logo(props: ComponentProps<typeof m.svg>) {
  const id = useId();
  return (
    <m.svg
      viewBox="0 0 64 64"
      fill="#ba0329"
      stroke="#ba0329"
      strokeWidth={10}
      strokeLinejoin="round"
      initial="rest"
      whileHover="hover"
      {...props}
    >
      <mask id={id}>
        <path fill="#fff" stroke="#fff" d={SCOOP} />
        <m.path
          d={EYES}
          fill="none"
          stroke="#000"
          strokeWidth={2.4}
          strokeLinecap="round"
          style={{ originY: 1 }}
          variants={{ rest: { scaleY: 1 }, hover: { scaleY: 0.55 } }}
          transition={snap}
        />
      </mask>
      <g transform="rotate(-12 32 32)">
        <m.path opacity={0.35} d={SCOOP} variants={{ rest: { x: -8 }, hover: { x: -5 } }} transition={drag} />
        <m.rect
          width={64}
          height={64}
          stroke="none"
          mask={`url("#${id}")`}
          variants={{ rest: { x: 0 }, hover: { x: 3 } }}
          transition={snap}
        />
      </g>
    </m.svg>
  );
}
