import type { Check } from "@skoop/contract";
import { describe, type RA } from "@skoop/std/result";

export const toCheck = <T>(name: string, r: RA<T>, detail: (v: T) => string = () => "ok"): Promise<Check> =>
  r.match(
    (v) => ({ name, ok: true, detail: detail(v) }),
    (f) => ({ name, ok: false, detail: describe(f), ...(f.code && { code: f.code, params: f.params }) }),
  );
