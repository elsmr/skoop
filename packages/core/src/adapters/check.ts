import type { Check } from "@skoop/contract";
import { describe, type Failure, type RA } from "@skoop/std/result";
import { statusOf } from "./http";

// What a service answers to a wrong key or password.
const REFUSED = [401, 403];
const codeOf = (f: Failure) => f.code ?? (REFUSED.includes(statusOf(f) ?? 0) ? "key_refused" : undefined);

export const toCheck = <T>(name: string, r: RA<T>, detail: (v: T) => string = () => "ok"): Promise<Check> =>
  r.match(
    (v) => ({ name, ok: true, detail: detail(v) }),
    (f) => ({ name, ok: false, detail: describe(f), ...(codeOf(f) && { code: codeOf(f), params: f.params }) }),
  );
