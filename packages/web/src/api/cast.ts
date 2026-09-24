import type { CastLoad, CastSession, CastState, CastSubtitles } from "@skoop/contract";
import { call, json } from "@/api/http";

export const cast = {
  state: () => call<CastState>("/api/cast"),
  load: (device: string, o: CastLoad) => call<CastSession>(`/api/cast/${device}/load`, json(o)),
  command: (
    device: string,
    c:
      | { type: "play" | "pause" | "stop" }
      | { type: "seek"; seconds: number }
      | ({ type: "subtitles" } & CastSubtitles),
  ) => call<CastState>(`/api/cast/${device}`, json(c)),
};
