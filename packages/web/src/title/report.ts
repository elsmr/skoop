import { toast } from "@skoop/ui";
import { can } from "@/auth/session";
import { settingsPath } from "@/settings/Settings";
import { m as msg } from "@/paraglide/messages";
import { cap, shortKey } from "@/shared/format";
import { ACTIVITY, playPath, titlePath } from "@/routes";
import { beginStarting, endStarting } from "@/activity/starting";
import { downloads } from "@/api/downloads";
import { useLive } from "@/api/status";
import type { RA } from "@skoop/std/result";
import type { AddRequest, AddResult, ImdbId } from "@skoop/contract";
import { type playNow, playNowSource } from "./play";
import { overTitle, type Seed } from "./seed";

type Navigate = (to: string, o?: { replace?: boolean; state?: unknown }) => void;
type Asked = { imdbId: ImdbId; seed: Seed };

// What POST /api/downloads did not do, as toasts; what it did shows in the tray or the player.
const reportAdd = (r: AddResult, navigate: Navigate) => {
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
  if (r.downloads.length === 0) for (const n of r.notes) toast(n);
};

const begin = ({ imdbId, seed }: Asked) => beginStarting({ imdbId, title: seed.title, art: seed.art ?? seed.poster });
// Nothing started: back to the title, unless the user has left `waitingAt` meanwhile.
const nothing = ({ imdbId, seed }: Asked, waitingAt: string, navigate: Navigate) => {
  endStarting(imdbId);
  if (window.location.pathname.startsWith(waitingAt)) navigate(titlePath(imdbId), { replace: true, state: seed });
};

// Asks for a download, with the tray open over the title while the daemon looks for a release.
export const startDownload = (a: Asked, request: Omit<AddRequest, "imdbId">, navigate: Navigate) => {
  begin(a);
  navigate(ACTIVITY, { state: overTitle(a.imdbId, a.seed) });
  return downloads
    .add({ imdbId: a.imdbId, ...request })
    .andTee((added) => {
      reportAdd(added, navigate);
      if (added.downloads.length === 0) nothing(a, ACTIVITY, navigate);
    })
    .orTee(() => nothing(a, ACTIVITY, navigate));
};

// Play now: the player opens on `key` at once and waits there. `plan` may know better which file it is.
export const startPlayNow = (a: Asked, key: string, plan: RA<ReturnType<typeof playNow>>, navigate: Navigate) => {
  const player = `${titlePath(a.imdbId)}/play/`;
  begin(a);
  navigate(playPath(a.imdbId, key));
  return plan
    .andTee((p) => {
      if (p.key !== key && window.location.pathname.startsWith(player))
        navigate(playPath(a.imdbId, p.key), { replace: true });
    })
    .andThen((p) => downloads.add(p.request).map((added) => ({ added, key: p.key })))
    .andTee(({ added, key: k }) => {
      reportAdd(added, navigate);
      const from = playNowSource(added, useLive.getState().snapshot?.downloads ?? [], a.imdbId, k);
      if (!from?.stream) {
        if (from) toast(msg.play_now_elsewhere({ client: cap(from.client) }));
        nothing(a, player, navigate);
      } else if (added.downloads.length === 0) endStarting(a.imdbId);
    })
    .orTee(() => nothing(a, player, navigate));
};
