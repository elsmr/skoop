import "react";

// Custom properties in inline styles (`.slider` reads --p for its fill, --b for the buffered part;
// `.scrubber-pending` starts at --a, the end of what a downloading file can play).
declare module "react" {
  interface CSSProperties {
    "--p"?: string;
    "--b"?: string;
    "--a"?: string;
    // A title's colour, sampled from its art (shared/art.ts); the spill and the card glow mix it.
    "--art"?: string;
  }
}
