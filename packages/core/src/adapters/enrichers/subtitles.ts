import { readdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { replaceFile } from "../../files";
import * as v from "valibot";
import {
  decodeSubtitle,
  hashFile,
  missingSubtitles,
  rankHits,
  readsAs,
  sidecarSubtitles,
  subtitlePath,
} from "../../plan/subtitles";
import { log } from "../../log";
import type { Check, Enricher, Probe, SubtitleHit, SubtitleProvider, SubVariant, Target } from "@skoop/contract";
import { ProvidersSchema, subtitleProviders } from "../subtitles";
import type { EnricherModule } from "./module";
import { attemptAsync, okAsync, type RA, settle, traverse } from "@skoop/std/result";

const SCOPE = "subtitles";
const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const firstDownload = (providers: SubtitleProvider[], ranked: SubtitleHit[]) =>
  ranked.reduce<RA<{ hit: SubtitleHit; text: string } | undefined>>(
    (acc, hit) =>
      acc.andThen((found) => {
        if (found) return okAsync(found);
        const p = providers.find((x) => x.name === hit.provider);
        if (!p) return okAsync(undefined);
        // Uploaders mislabel languages; a file that reads as another one is
        // passed over for the next hit.
        return p
          .download(hit)
          .map((bytes) => decodeSubtitle(bytes))
          .map((text) => {
            if (readsAs(text, hit.language)) return { hit, text };
            log.warn("subtitles: labelled one language, reads as another; skipped", {
              provider: hit.provider,
              release: hit.release,
              language: hit.language,
            });
            return undefined;
          })
          .orElse((f) => (log.failure(f), okAsync(undefined)));
      }),
    okAsync(undefined),
  );

const schema = v.optional(
  v.strictObject({
    // Fetched only once a provider key is configured; empty disables.
    languages: v.optional(v.array(v.string()), ["en"]),
    ...ProvidersSchema.entries,
    // Also fetch subtitles for the hard of hearing (SDH), beside the plain
    // ones. Signed-in users can ask for either in the web app.
    sdh: v.optional(v.boolean(), false),
  }),
  {},
);

export type SubtitlesConfig = { languages: string[]; sdh: boolean };

const label = ({ lang, sdh }: SubVariant) => `${lang}${sdh ? "-sdh" : ""}`;

export const subtitlesEnricher = (cfg: SubtitlesConfig, providers: SubtitleProvider[], probe: Probe): Enricher => {
  const present = (t: Target): RA<SubVariant[]> =>
    fs(readdir(dirname(t.path))).andThen((names) =>
      probe.subtitleTracks(t.input ?? t.path).map((embedded) => {
        const sidecar = sidecarSubtitles(t.path, names);
        log.debug("subtitles.present", {
          file: basename(t.path),
          sidecar: sidecar.map(label),
          embedded: embedded?.map(label) ?? "no ffprobe",
        });
        return [...sidecar, ...(embedded ?? [])];
      }),
    );

  const wanted = (t: Target): SubVariant[] =>
    [...new Set([cfg.sdh, ...(t.sdh ?? [])])].flatMap((sdh) =>
      [...new Set([...cfg.languages, ...(t.languages ?? [])])].map((lang) => ({ lang, sdh })),
    );

  const search = (t: Target, missing: SubVariant[], hash: string | undefined) =>
    settle(
      providers.map((p) =>
        p.search({ ...t, languages: [...new Set(missing.map((m) => m.lang))], hash }).andTee((hits) =>
          log.debug("subtitles.search", {
            provider: p.name,
            file: basename(t.path),
            hits: hits.length,
            hash: hits.filter((h) => h.hashMatch).length,
            languages: [...new Set(hits.map((h) => h.language))],
          }),
        ),
      ),
      log.failure,
    ).map((lists) => lists.flat());

  const fetchOne = (t: Target, hits: SubtitleHit[], want: SubVariant): RA<string | undefined> => {
    const ranked = rankHits(hits, t, want);
    log.debug("subtitles.rank", {
      file: basename(t.path),
      want: label(want),
      eligible: ranked.length,
      best: ranked[0]?.release,
    });
    return firstDownload(providers, ranked).andThen((got) =>
      got
        ? fs(replaceFile(subtitlePath(t.path, want), got.text)).map(
            () => `${label(want)}:${got.hit.provider}${got.hit.hashMatch ? ":hash" : ""}`,
          )
        : okAsync(undefined),
    );
  };

  return {
    name: "subtitles",
    essential: false,
    apply: (t) =>
      present(t)
        .map((have) => missingSubtitles(wanted(t), have))
        .andThen((missing) => {
          if (missing.length === 0) return okAsync({ status: "skipped" as const, note: "already subtitled" });
          return hashFile(t.source ?? t.path)
            .andThen((hash) => search(t, missing, hash))
            .andThen((hits) => traverse(missing, (want) => fetchOne(t, hits, want)))
            .map((got) => {
              const fetched = got.filter((g): g is string => g !== undefined);
              const left = missing.filter((_, i) => got[i] === undefined);
              return {
                status: left.length === 0 ? ("done" as const) : ("retry" as const),
                note: [...fetched, ...left.map((l) => `${label(l)}:none`)].join(" "),
              };
            });
        }),
    test: () =>
      Promise.all(providers.map((p) => p.test())).then((checks): Check => {
        const bad = checks.filter((c) => c.ok !== true);
        return {
          name: "subtitles",
          ok: bad.length === 0 ? true : bad.length === checks.length ? false : "warn",
          detail: `${cfg.languages.join(",")}${cfg.sdh ? " +sdh" : ""} via ${checks.map((c) => `${c.name}${c.ok === true ? "" : " (down)"}`).join(", ")}`,
        };
      }),
  };
};

export const subtitles: EnricherModule<"subtitles", typeof schema> = {
  schemas: { subtitles: schema },
  build: ({ subtitles: cfg }, d) => {
    const providers = subtitleProviders(cfg);
    return cfg.languages.length && providers.length ? subtitlesEnricher(cfg, providers, d.probe) : undefined;
  },
};
