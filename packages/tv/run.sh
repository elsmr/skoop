#!/bin/sh
# Build, install and start the app on whatever adb sees (the `tv` AVD, or a box over Wi-Fi).
# Toolchain: brew install openjdk@17 android-commandlinetools; sdkmanager platform/build-tools/emulator (see plans/tv-app.md).
set -e
cd "$(dirname "$0")"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
./gradlew :app:installDebug -q
"$ANDROID_HOME/platform-tools/adb" shell am start -n dev.skoop.tv/.MainActivity >/dev/null
