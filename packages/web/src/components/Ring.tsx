import { useSpring, useTransform } from "motion/react";
import * as m from "motion/react-m";
import { useEffect } from "react";

// A ring that eases toward the reported ratio, so the 3-second snapshot
// cadence reads as motion rather than steps.
export const Ring = ({ ratio, size = 36, stroke = 3 }: { ratio: number; size?: number; stroke?: number }) => {
  const r = (size - 4) / 2;
  const c = 2 * Math.PI * r;
  const spring = useSpring(ratio, { stiffness: 60, damping: 20 });
  useEffect(() => spring.set(ratio), [ratio, spring]);
  const dash = useTransform(spring, (v) => c * (1 - Math.min(1, Math.max(0, v))));
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.2}
        strokeWidth={stroke}
      />
      <m.circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        style={{ strokeDashoffset: dash }}
      />
    </svg>
  );
};
