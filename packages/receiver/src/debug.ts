// Console output on the TV, for development builds only; build.ts defines
// NODE_ENV for releases, and the minifier empties this body.
export const debug = (...args: unknown[]) => {
  if (process.env.NODE_ENV !== "production") console.debug(...args);
};
