import { describe, type RA } from "../result";
import type { Check } from "../types";

export const toCheck = <T>(name: string, r: RA<T>, detail: (v: T) => string = () => "ok"): Promise<Check> =>
  r.match(
    (v) => ({ name, ok: true, detail: detail(v) }),
    (f) => ({ name, ok: false, detail: describe(f) }),
  );
