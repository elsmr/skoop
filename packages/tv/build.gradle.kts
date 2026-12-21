// AGP 9.5's bundled R8 miscompiles Compose 1.13: the release APK dies with a VerifyError in
// PlayerScreenKt on Play and a zero-size toImageBitmap in HomeScreen; debug builds are fine.
// Drop this once AGP 9.6 is stable, which bundles R8 9.6.
buildscript {
  repositories { google() }
  dependencies { classpath("com.android.tools:r8:9.6.3") }
}

plugins {
  alias(libs.plugins.android.application) apply false
  alias(libs.plugins.kotlin.compose) apply false
  alias(libs.plugins.kotlin.serialization) apply false
  alias(libs.plugins.ktfmt) apply false
}
