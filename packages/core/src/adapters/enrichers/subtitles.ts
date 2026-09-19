import { readdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import * as v from "valibot";
import {
  decodeSubtitle,
  hashFile,
  type HiPolicy,
  missingLanguages,
  rankHits,
  sidecarLanguages,
  subtitlePath,
} from "../../plan/subtitles";
import { attemptAsync, type Failure, okAsync, type RA, settle, traverse } from "../../result";
import type { Check, Debug, Enricher, Probe, SubtitleHit, SubtitleProvider, Target } from "../../types";
import { ProvidersSchema, subtitleProviders } from "../subtitles";
import type { EnricherModule } from "./module";

const SCOPE = "subtitles";
const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const firstDownload = (providers: SubtitleProvider[], ranked: SubtitleHit[], log: (f: Failure) => void) =>
  ranked.reduce<RA<{ hit: SubtitleHit; text: string } | undefined>>(
    (acc, hit) =>
      acc.andThen((found) => {
        if (found) return okAsync(found);
        const p = providers.find((x) => x.name === hit.provider);
        if (!p) return okAsync(undefined);
        return p
          .download(hit)
          .map((bytes) => ({ hit, text: decodeSubtitle(bytes) }))
          .orElse((f) => (log(f), okAsync(undefined)));
      }),
    okAsync(undefined),
  );

const schema = v.optional(
  v.strictObject({
    // Fetched only once a provider key is configured; empty disables.
    languages: v.optional(v.array(v.string()), ["en"]),
    ...ProvidersSchema.entries,
    sdh: v.optional(v.picklist(["never", "fallback", "prefer"]), "never"),
  }),
  {},
);

export type SubtitlesConfig = { languages: string[]; sdh: HiPolicy };

export const subtitlesEnricher = (
  cfg: SubtitlesConfig,
  providers: SubtitleProvider[],
  probe: Probe,
  log: (f: Failure) => void = () => {},
  debug: Debug = () => {},
): Enricher => {
  const present = (t: Target): RA<string[]> =>
    fs(readdir(dirname(t.path))).andThen((names) =>
      probe.subtitleLanguages(t.path).map((embedded) => {
        const sidecar = sidecarLanguages(t.path, names);
        debug("subtitles.present", { file: basename(t.path), sidecar, embedded: embedded ?? "no ffprobe" });
        return [...sidecar, ...(embedded ?? [])];
      }),
    );

  const search = (t: Target, missing: string[], hash: string | undefined) =>
    settle(
      providers.map((p) =>
        p.search({ ...t, languages: missing, hash }).andTee((hits) =>
          debug("subtitles.search", {
            provider: p.name,
            file: basename(t.path),
            hits: hits.length,
            hash: hits.filter((h) => h.hashMatch).length,
            languages: [...new Set(hits.map((h) => h.language))],
          }),
        ),
      ),
      log,
    ).map((lists) => lists.flat());

  const fetchOne = (t: Target, hits: SubtitleHit[], lang: string): RA<string | undefined> => {
    const ranked = rankHits(hits, t, lang, cfg.sdh);
    debug("subtitles.rank", { file: basename(t.path), lang, eligible: ranked.length, best: ranked[0]?.release });
    return firstDownload(providers, ranked, log).andThen((got) =>
      got
        ? fs(Bun.write(subtitlePath(t.path, lang, got.hit.hearingImpaired), got.text)).map(
            () => `${lang}:${got.hit.provider}${got.hit.hashMatch ? ":hash" : ""}`,
          )
        : okAsync(undefined),
    );
  };

  return {
    name: "subtitles",
    essential: false,
    apply: (t) =>
      present(t)
        .map((have) => missingLanguages(cfg.languages, have))
        .andThen((missing) => {
          if (missing.length === 0) return okAsync({ status: "skipped" as const, note: "already subtitled" });
          return hashFile(t.path)
            .andThen((hash) => search(t, missing, hash))
            .andThen((hits) => traverse(missing, (lang) => fetchOne(t, hits, lang)))
            .map((got) => {
              const fetched = got.filter((g): g is string => g !== undefined);
              const left = missing.filter((_, i) => got[i] === undefined);
              return {
                status: left.length === 0 ? ("done" as const) : ("retry" as const),
                note: [...fetched, ...left.map((l) => `${l}:none`)].join(" "),
              };
            });
        }),
    test: () =>
      Promise.all(providers.map((p) => p.test())).then((checks): Check => {
        const bad = checks.filter((c) => c.ok !== true);
        return {
          name: "subtitles",
          ok: bad.length === 0 ? true : bad.length === checks.length ? false : "warn",
          detail: `${cfg.languages.join(",")} via ${checks.map((c) => `${c.name}${c.ok === true ? "" : " (down)"}`).join(", ")}`,
        };
      }),
  };
};

export const subtitles: EnricherModule<"subtitles", typeof schema> = {
  schemas: { subtitles: schema },
  build: ({ subtitles: cfg }, d) => {
    const providers = subtitleProviders(cfg);
    return cfg.languages.length && providers.length
      ? subtitlesEnricher(cfg, providers, d.probe, d.log, d.debug)
      : undefined;
  },
};
