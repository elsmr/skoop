import { toast } from "@skoop/ui";
import { can } from "@/auth/session";
import { settingsPath } from "@/settings/Settings";
import { m as msg } from "@/paraglide/messages";
import { shortKey } from "@/shared/format";
import type { AddResult } from "@skoop/contract";

// What POST /api/downloads did, as toasts.
export const reportAdd = (r: AddResult, navigate: (to: string) => void) => {
  for (const j of r.downloads)
    toast.success(msg.downloading_release({ title: j.release.title }), {
      description: j.client === "builtin" ? undefined : msg.sent_to({ client: j.client }),
    });
  for (const s of r.skipped)
    toast(s.want === "movie" ? msg.not_added() : msg.key_not_added({ key: shortKey(s.want) }), {
      description: s.reason,
      action:
        /indexers/.test(s.reason) && can("settings:write")
          ? {
              label: msg.indexers(),
              onClick: () => navigate(settingsPath("indexers")),
            }
          : undefined,
    });
  for (const n of r.notes) toast(n);
};
