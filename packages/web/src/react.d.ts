import "react";

// Custom properties in inline styles (`.slider` reads --p for its fill, --b for the buffered part).
declare module "react" {
  interface CSSProperties {
    "--p"?: string;
    "--b"?: string;
  }
}
