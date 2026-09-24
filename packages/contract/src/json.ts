// Kept free of valibot and neverthrow so a browser bundle can use it.

// JSON.parse without the throw. `T` is the caller's word, not a check: this
// is where bytes become a type, so it is the one place that trust is taken.
// `parseJsonWith` in result.ts checks the shape against a schema instead.
export const parseJson = <T = unknown>(text: string): { ok: true; data: T } | { ok: false; error: string } => {
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};
