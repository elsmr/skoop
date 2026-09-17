import { expect, test } from "bun:test";
import { muxerDts } from "./probe";

test("muxer dts is read from ffmpeg 7 and 6.1 traces alike", () => {
  const v7 =
    "[vost#0:0/copy @ 0xc35420000] muxer <- pts:0 pts_time:0 dts:-3200 dts_time:-0.2 duration:1600 duration_time:0.1 size:1652";
  const v6 =
    "[vist#0:0/h264 @ 0x1] demuxer -> ist_index:0:0 type:video pkt_pts:0 pkt_pts_time:0 pkt_dts:NOPTS pkt_dts_time:NOPTS\n" +
    "[vost#0:0/copy @ 0x2] muxer <- type:video pkt_pts:0 pkt_pts_time:0 pkt_dts:-3200 pkt_dts_time:-0.2 duration:1600";
  expect(muxerDts(v7)).toBe(-0.2);
  expect(muxerDts(v6)).toBe(-0.2);
  expect(muxerDts("[vist#0:0/h264 @ 0x1] demuxer -> pkt_dts_time:-0.2")).toBeUndefined();
});
