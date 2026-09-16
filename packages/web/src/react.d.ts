import "react";

// Custom properties in inline styles (`.slider` reads --p for its fill).
declare module "react" {
  interface CSSProperties {
    "--p"?: string;
  }
}
