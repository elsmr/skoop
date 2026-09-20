#!/bin/sh
# Build, install and start the app on whatever adb sees (the `tv` AVD, or a box over Wi-Fi).
# Toolchain: brew install openjdk@17 android-commandlinetools; sdkmanager platform/build-tools/emulator (see plans/tv-app.md).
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
./gradlew :app:assembleDebug -q
# The Cast stack launches only apps Play installed (INSTALLER_NOT_WHITELISTED otherwise); -i names Play as the installer.
"$ANDROID_HOME/platform-tools/adb" install -r -i com.android.vending app/build/outputs/apk/debug/app-debug.apk >/dev/null
"$ANDROID_HOME/platform-tools/adb" shell am start -n io.github.elsmr.skoop/.MainActivity >/dev/null
