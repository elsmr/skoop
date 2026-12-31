declare module "*.svg" {
  const url: string;
  export default url;
}
declare module "*.png" {
  const url: string;
  export default url;
}

// hls.js ships types for the full build only; the light build has the same surface minus the features it drops.
declare module "hls.js/light" {
  export * from "hls.js";
  export { default } from "hls.js";
}
