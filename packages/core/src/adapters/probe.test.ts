import { expect, test } from "bun:test";
import { masteringOf, muxerDts } from "./probe";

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

test("mastering reads the Dolby Vision record and falls back to the transfer", () => {
  const dovi = {
    side_data_type: "DOVI configuration record",
    dv_profile: 7,
    dv_bl_signal_compatibility_id: 6,
  };
  expect(masteringOf({ color_transfer: "smpte2084", side_data_list: [dovi] })).toEqual({
    hdr: "dv",
    dv: { profile: 7, compat: 6 },
  });
  expect(masteringOf({ side_data_list: [{ side_data_type: "DOVI configuration record" }] })).toEqual({ hdr: "dv" });
  expect(masteringOf({ color_transfer: "smpte2084" })).toEqual({ hdr: "hdr10" });
  expect(masteringOf({ color_transfer: "arib-std-b67" })).toEqual({ hdr: "hlg" });
  expect(masteringOf({ color_transfer: "bt709" })).toEqual({});
});
