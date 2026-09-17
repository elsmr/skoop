// web/build.ts writes this module; it is absent until the web app is built,
// so it is declared here rather than resolved.
declare module "@skoop/web/dist/embed" {
  const files: Record<string, string>;
  export default files;
}
