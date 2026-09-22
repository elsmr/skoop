// Wait before retry `attempt` (0-based): doubles from `baseMs`, capped at
// `maxMs`, spread over ±50 % so clients that failed together do not retry
// together. Pure, so it runs in the browser as well as the daemon.
export type Backoff = { baseMs: number; maxMs: number };

export const backoff = (attempt: number, { baseMs, maxMs }: Backoff) =>
  Math.min(maxMs, baseMs * 2 ** attempt * (0.5 + Math.random()));
