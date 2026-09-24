#!/bin/sh
# Build, install and start the app on whatever adb sees (the `tv` AVD, or a box over Wi-Fi).
# The release build, as shipped: R8 and the libraries' baseline profiles make it a different
# app from the debug one on a TV box. `run.sh --debug` for the debuggable build.
# Toolchain: brew install openjdk@17 android-commandlinetools, then
#   sdkmanager "platforms;android-37.0" "build-tools;36.0.0" platform-tools emulator "system-images;android-34;android-tv;arm64-v8a"
#   avdmanager create avd -n tv -k "system-images;android-34;android-tv;arm64-v8a"
#
# A Google TV box over Wi-Fi (once per box; adb is not on PATH, use $ANDROID_HOME/platform-tools/adb):
#   Settings → System → About → press "Android TV OS build" seven times, then
#   Settings → System → Developer options → Wireless debugging: on → "Pair device with pairing code".
#   adb pair <ip>:<pairing port> <six-digit code>     # the dialog's port and code; keep the dialog open
#   adb connect <ip>:<port>                           # the port at the top of the Wireless debugging screen
# The connect port changes on every reboot; pairing holds. `adb devices` lists the box, then this script installs.
set -e
cd "$(dirname "$0")"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
if [ "$1" = "--debug" ]; then variant=debug; task=assembleDebug; else variant=release; task=assembleRelease; fi
./gradlew ":app:$task" -q
# The Cast stack launches only apps Play installed (INSTALLER_NOT_WHITELISTED otherwise); -i names Play as the installer.
"$ANDROID_HOME/platform-tools/adb" install -r -i com.android.vending "app/build/outputs/apk/$variant/app-$variant.apk" >/dev/null
# A sideload never gets Play's install-time compile: the box would run the app interpreted and
# JIT it while you scroll, dropping a frame per row, until the nightly dexopt. ~10 s.
"$ANDROID_HOME/platform-tools/adb" shell cmd package compile -m speed -f io.github.elsmr.skoop >/dev/null
"$ANDROID_HOME/platform-tools/adb" shell am start -n io.github.elsmr.skoop/.MainActivity >/dev/null
