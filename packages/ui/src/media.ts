import { useSyncExternalStore } from "react";

// Below Tailwind's `sm`: sheets come up from the bottom, menus become sheets.
export const PHONE = "(width < 40rem)";

export const useMedia = (query: string) =>
  useSyncExternalStore(
    (onChange) => {
      const mq = matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => matchMedia(query).matches,
  );
