import { annotate, inSpan, log, type Segment } from "@skoop/core";
import { type Box, boxes } from "./mp4";
import { attemptAsync, err, fail, ok, type R, type RA } from "@skoop/std/result";

const SCOPE = "hls";
// A viewer who stops asking for segments (paused, gone) keeps ffmpeg this long.
const IDLE_MS = 60_000;
// Live ffmpeg pipes at once; past this the least recently served viewer loses its run.
const MAX_SLOTS = 8;
// A run that has not finished a segment in this long is dead to the viewer;
// it is killed so the requests queued behind it get a fresh one.
const STALL_MS = 30_000;
// Keyframe times in the index and fragment times out of the remux come from
// the same millisecond timestamps; this only absorbs float noise.
const EPS = 0.005;
// fftools moves `-ss` this far back before seeking when the video has
// B-frames and the demuxer is not AVFMT_SEEK_TO_PTS (Matroska is not, MP4
// is), so `-ss` on a keyframe lands one GOP early. Asking for the keyframe
// plus this lands on it either way, as long as the GOP is longer than it.
const SEEK_SLACK = 3 / 23;

export type Layout = { offset: number; times: number[]; segments: Segment[] };
type Fragment = Extract<Box, { kind: "fragment" }>;
type Proc = Bun.Subprocess<"ignore", "pipe", "pipe">;

// One ffmpeg, reading the remux one GOP at a time. `cursor` is the segment
// it will hand out next; `carry` is a fragment already read that belongs to
// that segment.
type Run = { cursor: number; carry?: Fragment; gen: AsyncGenerator<Box>; proc: Proc };
// A viewer's place on one file, surviving the runs it kills and restarts.
// `last` is the segment most recently handed out: a player that loses the
// connection mid-segment asks for it again from the byte it reached, and two
// runs never remux the same segment to the same bytes.
type Slot = {
  chain: Promise<unknown>;
  run?: Run;
  timer?: ReturnType<typeof setTimeout>;
  last?: { n: number; parts: Uint8Array<ArrayBuffer>[] };
};

// A segment as it is served: streamed while its run remuxes it, or whole
// when it is the one handed out last, asked for again.
export type Body = ReadableStream<Uint8Array> | Blob;

// Serves HLS segments out of live ffmpeg pipes. A segment is the fragments
// whose first video time falls inside it, streamed out as each one arrives
// once the first is in hand, so a bad start is still an HTTP error; the pipe
// is read only as far as the segment being served, so ffmpeg blocks on the
// socket instead of remuxing the whole film into memory. Sequential requests reuse the run;
// anything else (a seek) kills it and starts one at the keyframe before the
// asked segment. The init segment is the same for every run on a file, so
// the first one seen is kept.
export const hls = <F>(spawn: (file: F, o: { ss?: number; audio?: number; aac: boolean }) => Proc) => {
  const slots = new Map<string, Slot>();
  const inits = new Map<string, Uint8Array<ArrayBuffer>>();

  // SIGKILL: ffmpeg catches SIGTERM and only checks the flag between
  // writes, so one blocked on a full pipe would never see it.
  const stop = (run: Run | undefined) => {
    if (!run) return;
    run.proc.kill("SIGKILL");
    void run.gen.return(undefined).catch(() => {});
  };
  const forget = (key: string) => {
    const s = slots.get(key);
    stop(s?.run);
    clearTimeout(s?.timer);
    slots.delete(key);
  };
  const touch = (key: string): Slot => {
    const s = slots.get(key) ?? { chain: Promise.resolve() };
    clearTimeout(s.timer);
    s.timer = setTimeout(() => forget(key), IDLE_MS);
    // Re-insert so Map order is least recently used first.
    slots.delete(key);
    slots.set(key, s);
    const oldest = slots.keys().next().value;
    if (slots.size > MAX_SLOTS && oldest !== undefined) forget(oldest);
    return s;
  };

  // `key` names the file; `file` is whatever `spawn` needs to remux it.
  type Target = { key: string; file: F; audio?: number; aac: boolean; layout: Layout };
  const start = (t: Target, n: number): Run => {
    const at = t.layout.segments[n]?.start;
    // One keyframe early: audio due between a keyframe's decode and
    // presentation time is muxed into the fragment before it, which a run
    // started on the keyframe never reads, so the segment would open on an
    // audio gap that a player crossing it unseeked turns into drift.
    // `collect` drops the extra fragment.
    const i = (at === undefined ? 0 : t.layout.times.indexOf(at)) - 1;
    const from = t.layout.times[i];
    const gap = (t.layout.times[i + 1] ?? Number.POSITIVE_INFINITY) - (from ?? 0);
    // `-ss` lands at or before what it is given, never after. A GOP too
    // short for the slack seeks to the keyframe before instead.
    const ss =
      from === undefined || i <= 0 ? undefined : gap > 2 * SEEK_SLACK ? from + SEEK_SLACK + EPS : t.layout.times[i - 1];
    const proc = spawn(t.file, { ss, audio: t.audio, aac: t.aac });
    log.debug("hls.run", { key: t.key, segment: n, ss, audio: t.audio, aac: t.aac });
    return { cursor: n, gen: boxes(proc.stdout), proc };
  };

  const fileKey = (t: Target) => `${t.key}|${t.audio ?? ""}|${t.aac ? "aac" : ""}`;

  const pull = async (t: Target, run: Run): Promise<R<Fragment | undefined>> => {
    for (;;) {
      const { done, value } = await run.gen.next();
      if (done) return ok(undefined);
      if (value.kind === "error") return err(fail(SCOPE, value.message));
      if (value.kind === "fragment") return ok(value);
      if (!inits.has(fileKey(t))) inits.set(fileKey(t), value.bytes);
    }
  };

  // The segment is complete once the fragment of its last keyframe is in
  // hand; the remux flushes that one the moment the next segment starts,
  // whereas waiting for the next segment's fragment would cost a GOP more.
  const collect = async (
    t: Target,
    run: Run,
    seg: Segment,
    n: number,
    emit: (parts: Uint8Array<ArrayBuffer>[]) => void,
  ): Promise<R<Uint8Array<ArrayBuffer>[]>> => {
    const lo = seg.start + t.layout.offset - EPS;
    const hi = seg.end + t.layout.offset - EPS;
    const last = (t.layout.times.findLast((k) => k < seg.end) ?? seg.start) + t.layout.offset - EPS;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let next = run.carry ? ok(run.carry) : await pull(t, run); ; next = await pull(t, run)) {
      if (next.isErr()) return err(next.error);
      const frag = next.value;
      // Killed (evicted, stalled) or crashed: what was read is not the whole segment.
      if (frag === undefined) return err(fail(SCOPE, `segment ${n} ended early: the remux stopped`));
      if (frag.pts >= hi) {
        run.carry = frag;
        break;
      }
      if (frag.pts >= lo) {
        parts.push(...frag.parts);
        emit(frag.parts);
      }
      if (frag.pts >= last) {
        run.carry = undefined;
        break;
      }
    }
    run.cursor = n + 1;
    return parts.length
      ? ok(parts)
      : err(fail(SCOPE, `no fragments for segment ${n} (${seg.start}–${seg.end}s): keyframe index is stale`));
  };

  // `started` gets the body as soon as there is one; the promise settles
  // when the segment is complete, which is when the next request may run.
  const read = async (
    t: Target,
    slot: Slot,
    n: number,
    signal: AbortSignal | undefined,
    started: (body: Body) => void,
  ): Promise<R<void>> => {
    const seg = t.layout.segments[n];
    if (!seg) return err(fail("not-found", `no segment ${n}`));
    if (signal?.aborted) return err(fail(SCOPE, `segment ${n} request aborted`));
    if (slot.last?.n === n) {
      annotate({ "skoop.hls.run": "repeat" });
      started(new Blob(slot.last.parts));
      return ok(undefined);
    }
    annotate({ "skoop.hls.run": slot.run?.cursor === n ? "reused" : slot.run ? "restarted" : "started" });
    if (slot.run?.cursor !== n) {
      stop(slot.run);
      slot.run = start(t, n);
    }
    const run = slot.run;
    // Pushed as the remux produces it, not pulled by the client: a slow
    // client must not hold ffmpeg or trip the stall timeout. A client that
    // hangs up cancels the stream; its request's signal stops the run.
    const out: { c?: ReadableStreamDefaultController<Uint8Array>; gone?: boolean } = {};
    const emit = (parts: Uint8Array<ArrayBuffer>[]) => {
      if (!out.c && !out.gone)
        started(new ReadableStream({ start: (c) => void (out.c = c), cancel: () => void (out.gone = true) }));
      if (!out.gone) for (const p of parts) out.c?.enqueue(p);
    };
    const r = await guard(slot, run, `segment ${n}`, signal, () => collect(t, run, seg, n, emit));
    if (r.isOk()) slot.last = { n, parts: r.value };
    if (!out.gone) {
      if (r.isOk()) out.c?.close();
      else out.c?.error(new Error(r.error.message));
    }
    return r.map(() => undefined);
  };

  // A viewer that gives up on a request has seeked away, and a run that
  // stalls is no use to anyone: either way its run is killed so the request
  // queued behind does not wait on it.
  const guard = async <T>(
    slot: Slot,
    run: Run,
    what: string,
    signal: AbortSignal | undefined,
    job: () => Promise<R<T>>,
  ): Promise<R<T>> => {
    const s = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(STALL_MS)]);
    const abort = () => {
      if (slot.run !== run) return;
      stop(run);
      slot.run = undefined;
    };
    s.addEventListener("abort", abort, { once: true });
    try {
      const r = await job();
      return s.aborted ? err(fail(SCOPE, `${what}: ${s.reason instanceof Error ? s.reason.message : "aborted"}`)) : r;
    } finally {
      s.removeEventListener("abort", abort);
    }
  };

  // Requests on one slot run one at a time, in order.
  const queue = <T>(key: string, job: (slot: Slot) => Promise<R<T>>): RA<T> => {
    const slot = touch(key);
    const p = slot.chain.then(() => job(slot));
    slot.chain = p.catch(() => undefined);
    return attemptAsync(SCOPE, p).andThen((r) => r);
  };

  return {
    // `viewer` separates two players on the same file.
    // The span tells the wait behind this viewer's previous request from the
    // remux itself, and whether this segment cost a new ffmpeg.
    // The span covers the whole remux and says how long the first byte took;
    // the caller has the body from then on.
    segment: (viewer: string, t: Target, n: number, signal?: AbortSignal): RA<Body> => {
      const asked = performance.now();
      const body = Promise.withResolvers<R<Body>>();
      void inSpan("hls segment", { attributes: { "skoop.hls.segment": n } }, (span) =>
        queue(`${viewer}|${fileKey(t)}`, (slot) => {
          annotate({ "skoop.hls.queued_ms": Math.round(performance.now() - asked) });
          return read(t, slot, n, signal, (b) => {
            span.setAttribute("skoop.hls.first_byte_ms", Math.round(performance.now() - asked));
            body.resolve(ok(b));
          });
        }),
      ).match(
        () => body.resolve(err(fail(SCOPE, `segment ${n} produced nothing`))),
        (f) => body.resolve(err(f)),
      );
      return attemptAsync(SCOPE, body.promise).andThen((r) => r);
    },
    init: (viewer: string, t: Target): RA<Uint8Array<ArrayBuffer>> =>
      queue(`${viewer}|${fileKey(t)}`, async (slot) => {
        const have = inits.get(fileKey(t));
        if (have) return ok(have);
        const run = (slot.run ??= start(t, 0));
        const first = await guard(slot, run, "init", undefined, () => pull(t, run));
        if (first.isErr()) return err(first.error);
        if (first.value) run.carry = first.value;
        const init = inits.get(fileKey(t));
        return init ? ok(init) : err(fail(SCOPE, "remux produced no init segment"));
      }),
    close: () => {
      for (const key of slots.keys()) forget(key);
    },
  };
};
