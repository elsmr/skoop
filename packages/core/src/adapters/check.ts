import { describe, type RA, type Check } from "@skoop/contract";

export const toCheck = <T>(name: string, r: RA<T>, detail: (v: T) => string = () => "ok"): Promise<Check> =>
  r.match(
    (v) => ({ name, ok: true, detail: detail(v) }),
    (f) => ({ name, ok: false, detail: describe(f) }),
  );
