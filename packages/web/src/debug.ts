// The only console output the app has, and only in development: production
// builds define NODE_ENV, and the minifier empties this body.
export const debug = (...args: unknown[]) => {
  if (process.env.NODE_ENV !== "production") console.debug(...args);
};
