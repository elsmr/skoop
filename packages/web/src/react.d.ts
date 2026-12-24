import "react";

// The custom properties player.css and shared/art.ts read, set from JSX.
declare module "react" {
  interface CSSProperties {
    // The scrubber (player/Scrubber.tsx), in seconds: where playback is, what is
    // buffered, what has downloaded, the file's length; a segment's own ends;
    // the pill's width in px and the place pointed at, a percentage.
    "--at"?: number;
    "--ahead"?: number;
    "--have"?: number;
    "--dur"?: number;
    "--from"?: number;
    "--to"?: number;
    "--w"?: string;
    "--peek"?: string;
    // The volume's level, a percentage.
    "--level"?: string;
    // A title's colour, sampled from its art (shared/art.ts); the spill and the card glow mix it.
    "--art"?: string;
  }
}
