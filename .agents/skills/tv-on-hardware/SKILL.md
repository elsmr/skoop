---
name: tv-on-hardware
description: Build, install and debug the Skoop Android TV app (packages/tv) on a real Google TV box over Wi-Fi adb, and prove Cast Connect end to end against the household daemon — launch from the phone, LOAD/PLAY/PAUSE/SEEK/STOP, join, standby, codec and HDR checks. Use when a change touches packages/tv, packages/cast or the caster in packages/api and the emulator is not enough.
---

# The TV app on a real box

The emulator proves navigation and the MediaSession plumbing; it has no Cast stack, no HDMI, no
passthrough. Anything about launching from the phone, direct play, HDR or audio formats is only
true once it ran on the box. Everything below was done on a Google TV Streamer (Android 14,
MediaTek).

`https://skoop.example` and `skoop-host` below stand for the owner's own server. The real ones are
in the main checkout's `.scratch/home.env`, which git ignores; never write them into the repo.

## Rules

- The box is the household's TV. Ask before starting playback, and stop when asked; never
  `adb reboot` without saying so — the adb connect port changes on every boot.
- Deploying the daemon (`./deploy` in the main worktree) is the owner's call each time.
- Other agents may be working too. Drive the box only while your dev stack holds
  `$(git rev-parse --git-common-dir)/skoop-tv.lock` (its banner says who does); otherwise ask.
- Never assume a frame is on screen: `screencap` returns black for the video SurfaceView on this
  box (protected output). Read state from `/api/cast`, `dumpsys` and `logcat`, or ask the owner.
- Say "unverified" for anything you did not read off the box.

## Toolchain

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
ADB="$ANDROID_HOME/platform-tools/adb -s <ip:port>"     # adb is not on PATH; always -s (an emulator is often attached too)
```

Gradle from an agent shell: run it in the background and poll, a long foreground call has hung
the shell before.

```sh
cd packages/tv && (./gradlew :app:assembleRelease --console=plain > /tmp/gradle.log 2>&1; echo exit=$? >> /tmp/gradle.log) & sleep 180; tail -2 /tmp/gradle.log
```

Build and judge **release**. It is R8-minified with the libraries' baseline profiles and signed with
the debug key so it installs; the debug build is 2–3× slower per frame in Compose and JIT-warms as
you use it, so anything about smoothness measured on it is about the debug build, not the app.
`assembleDebug` only for a debugger or `run-as`.

## Connect

Once per box: Settings → System → About → tap "Android TV OS build" 7× → Developer options →
Wireless debugging on → *Pair device with pairing code*; `adb pair <ip>:<pairPort> <code>` with the
dialog open. Then, every boot: `adb connect <ip>:<port>` with the port at the top of the Wireless
debugging screen — ask the owner for it, once. `adb devices` must list the box as `device`.

## Install

```sh
$ADB install -r -i com.android.vending packages/tv/app/build/outputs/apk/release/app-release.apk
```

`-i com.android.vending` is not optional: the Cast stack refuses to launch a sideloaded package
(`cast_CastToNative: Warg launch failed … INSTALLER_NOT_WHITELISTED`) and falls back to the web
receiver — the "Ready to cast" screen. `packages/tv/run.sh` does this. `gradlew installDebug` does
not set the installer.

Cast Connect also needs, in the Cast Developer Console for app 41EBC311: the package
`io.github.elsmr.skoop` under Android TV, and the box's **Cast** serial (Settings → System → Cast,
not the Android serial `adb` shows) under Devices; Usage & diagnostics on; then a reboot. Without
it the box never sees an unpublished app id.

## Sign in

The app needs the daemon's address (type it into the field — clear it first, `input text` appends)
and a device code the owner approves at ⋯ → *Sign in a TV*. Read the code off a screencap:

```sh
$ADB shell am start -n io.github.elsmr.skoop/.MainActivity
$ADB shell input text 'https://skoop.example'; $ADB shell input keyevent KEYCODE_ENTER
$ADB exec-out screencap -p > /tmp/x.png     # read the PNG; the code is the big red line
```

For your own `curl` you need a token with `media:read`; the CLI client has none. Mint one the same
way and keep the refresh token — access tokens last 15 min:

```sh
curl -s -d "client_id=skoop-tv&scope=library:read media:read watch" https://skoop.example/oauth/device_authorization
# owner approves user_code, then:
curl -s -d "grant_type=urn:ietf:params:oauth:grant-type:device_code&client_id=skoop-tv&device_code=<device_code>" https://skoop.example/oauth/token
curl -s -d "grant_type=refresh_token&client_id=skoop-tv&refresh_token=<rt>" https://skoop.example/oauth/token
```

`cast` is not a scope; asking for it fails the whole grant.

## Drive it from the daemon

```sh
D=$(curl -s -H "authorization: Bearer $T" https://skoop.example/api/cast | python3 -c "import json,sys;print(json.load(sys.stdin)['devices'][0]['id'])")
# load: the path must carry an access_token (the page's); the daemon re-tokens it for the address it reaches the TV by
curl -s -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d "{\"path\":\"/media/tt0000001/movie/hls/master.m3u8?access_token=$T\",\"title\":\"Harbor Lights\",\"start\":300}" \
  https://skoop.example/api/cast/$D/load
curl -s -H "authorization: Bearer $T" -H 'content-type: application/json' -d '{"type":"pause"}' https://skoop.example/api/cast/$D   # play | pause | stop | {"type":"seek","seconds":600}
curl -s -H "authorization: Bearer $T" https://skoop.example/api/cast      # devices with caps (direct:true = the app), sessions with state/path/time
```

Ask for the HLS path; `fit()` turns it into `/file` when the caps allow. The reply to a command
carries the state *before* it applied (the SDK answers before the MediaSession callback lands);
read `/api/cast` a second later. Files and codecs: `GET /api/items/<imdb>/files`.

What to expect, and what proved it:

| Step | Do | Proof |
| --- | --- | --- |
| Launch from closed | `am force-stop io.github.elsmr.skoop`, `input keyevent KEYCODE_HOME`, then a load | `dumpsys activity activities \| grep topResumedActivity` names `io.github.elsmr.skoop/.MainActivity`; logcat `WargServiceStub: Launch cast-tv app` |
| From standby | `input keyevent KEYCODE_SLEEP`, `dumpsys power \| grep mWakefulness` says Asleep, then a load | Awake again, app in front, session `playing` at the requested start |
| Join | Open the app from the launcher and play something | `/api/cast` shows the session with the file's path; a pause from the daemon lands. mDNS: `dns-sd -L Google-TV-Streamer-<id> _googlecast._tcp local` shows `st=1 rs=skoop` |
| Control | pause / seek / play / stop | states in `/api/cast`; stop = `idle` + `cancelled`, app back on Home |

## Read the box

```sh
$ADB logcat -c                                     # before each load, so the grep below is one playback
$ADB logcat -d | grep -E "CCodec *: Created component"                   # the decoder: c2.mtk.hevc.decoder, c2.mtk.avc.decoder, c2.android.aac.decoder (software)
$ADB logcat -d | grep -E "C2MtkVdec: CodedColorAspectsSetter|HdrStaticInfoSetter: old red"   # p 6 t 6 = BT.2020 + PQ; red.x 0.68 = HDR static metadata set
$ADB logcat -d | grep -iE "MediaCodecInfo: NoSupport|PlaybackException|tv error"              # what the renderer refused
$ADB shell dumpsys media.audio_flinger | grep -A6 "type 1 (DIRECT)" | grep "HAL format"      # passthrough: AUDIO_FORMAT_AC3 / E_AC3 / E_AC3_JOC; no DIRECT thread = PCM decode
$ADB logcat -d | grep -E "jocDetected|createFramer\(\) dolby"                                 # the HAL saw Atmos
$ADB shell dumpsys SurfaceFlinger | grep "HWC Support"                                        # what the HDMI sink negotiated: hdr10=… hlg=… dv=…
$ADB shell dumpsys media_session | grep -A22 "skoop io.github" | grep "state="                # the MediaSession the Cast SDK reads MEDIA_STATUS from
```

Cast-side logs live in the `mediashell` process: `logcat -d | grep -E "cast_shell|Warg|cast_CastToNative"`.
`Launch request from sender: …:sender-0` is the daemon. `Attempting fallback with config` means
the native launch failed and the web receiver took over — the line just above it says why.
`RECEIVER_STATUS` from the box lists the app as `appId 47A5C963, universalAppId 41EBC311,
appType ANDROID_TV`; `packages/cast/src/device.ts` `launch` matches either id.

Daemon side: `ssh skoop-host 'docker logs skoop --since 5m 2>&1 | grep -i cast'` — `tv error …`
is what the app sent on `urn:x-cast:skoop`; `the device did not start 41EBC311` means the LAUNCH
reply named no app we recognise.

## Measure smoothness

Numbers, not impressions, and only on the release build. Frames per stage, over a scripted walk
down the wall:

```sh
$ADB shell dumpsys gfxinfo io.github.elsmr.skoop reset >/dev/null
for i in $(seq 1 12); do $ADB shell input keyevent KEYCODE_DPAD_DOWN; sleep 0.6; done
$ADB shell dumpsys gfxinfo io.github.elsmr.skoop framestats > /tmp/fs.txt   # ---PROFILEDATA--- rows: one frame each
```

`framestats` keeps the last ~120 frames, so that is the tail of the walk. Read
`IntendedVsync→FrameCompleted` for the frame, `AnimationStart→PerformTraversalsStart` for Compose
on the UI thread, `SwapBuffers→GpuCompleted` for the GPU. On the emulator the GPU column is the host,
not the box. What the box taught, so it is not re-measured:

- The UI is 1080p: `wm size` shows `Override size: 1920x1080` under a 3840×2160 panel. That is
  the framework's `config_maxUiWidth`, not a setting; `wm size 3840x2160` is clamped back. Every
  app on the box draws at 1080p; only a SurfaceView reaches the panel at 4K.
- GPU time is not a workload metric here: the PowerVR governor stretches light frames to ~9–12 ms
  and the same config reads 12 ms one run and 24 ms the next. Rank by dropped frames (gaps of
  2–5 vsyncs between `IntendedVsync`s) and the `Janky frames` line, over three interleaved runs.
- The header blur (Haze) and the focus scale cost nothing measurable. Posters cost ~2.5 ms of GPU.
- The hitches were JIT: a sideloaded APK's baseline profile is never compiled at install
  (`dumpsys package dexopt` says `status=verify`), so `run.sh` runs `cmd package compile -m speed`.
  Check that first when frames drop; `cmd package compile --reset` brings the slow build back.
- A poster that opens a hardware codec (AVIF → `c2.mtk.av1.decoder`) costs 100–170 ms each,
  serialised. `dumpsys media.metrics | grep 'mime=image/'` after a walk must be empty; if not,
  the daemon is serving a format the TV did not ask for.

For what is inside a slow frame: `atrace --async_start -a io.github.elsmr.skoop gfx view dalvik
sched` around the walk, then `--async_stop` to a file. `Compose:*` sections show what composed;
`sched_switch` lines with `prev_state=R` for the UI thread are preemption, not app work.

## Things that bit

- **401 on the cast URL, direct play only.** The daemon mints the URL for `http://192.168.1.7:5700`
  with a token for that origin; the app's own bearer is for `https://skoop.example`. A bearer
  header on top of the query token is refused, so the player signs only URLs under `daemon.base`
  (`PlayerScreen.kt`, the `ResolvingDataSource`). Reproduce from the server: `curl -r 0-100
  -H 'Authorization: Bearer <app token>' 'http://192.168.1.7:5700/media/…/file?access_token=<retokened>'`.
- **LOAD arrived, nothing happened.** The Cast stack hands LOAD to the activity as an intent
  (`com.google.android.gms.cast.tv.action.LOAD`, logcat `WargLoadHandler: … Use cast load intent`);
  the manifest filter and `mediaManager.onNewIntent` in `MainActivity` are both needed.
- **`unexpected reply … playerState LOADING`** — the Android SDK reports a state the web receiver
  never does; the schema in `device.ts` lists it.
- **The join replaced the app with the web receiver.** Same root cause as INSTALLER_NOT_WHITELISTED:
  the daemon's LAUNCH (sent when mDNS says `rs=skoop`) is a no-op join only when the native launch
  succeeds; when it fails the box falls back and the app is stopped. Fix the install, not the join.
- `input text` appends to the address field; clear with `KEYCODE_MOVE_END` + `KEYCODE_DEL`s first.
