plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
  alias(libs.plugins.kotlin.serialization)
  alias(libs.plugins.ktfmt)
}

android {
  namespace = "io.github.elsmr.skoop"
  compileSdk = 37

  defaultConfig {
    applicationId = "io.github.elsmr.skoop"
    // Play's TV track wants 31 or lower; 26 covers every box still receiving apps.
    minSdk = 26
    // Compile/target follow what current Media3 and Compose require.
    targetSdk = 37
    versionCode = 2
    versionName = "0.1.0"
  }

  buildTypes {
    release {
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      // Installable from run.sh; a store upload re-signs anyway.
      signingConfig = signingConfigs.getByName("debug")
    }
  }

  buildFeatures { compose = true }
}

kotlin { jvmToolchain(17) }

dependencies {
  implementation(platform(libs.compose.bom))
  implementation(libs.compose.ui)
  implementation(libs.compose.foundation)
  implementation(libs.lucide)
  implementation(libs.tv.material)
  implementation(libs.core.ktx)
  implementation(libs.core.splashscreen)
  implementation(libs.activity.compose)
  implementation(libs.lifecycle.runtime.compose)
  implementation(libs.media3.exoplayer)
  implementation(libs.media3.exoplayer.hls)
  implementation(libs.media3.ui.compose)
  implementation(libs.okhttp)
  implementation(libs.okhttp.sse)
  implementation(libs.serialization.json)
  implementation(libs.coil.compose)
  implementation(libs.coil.okhttp)
  implementation(libs.haze)
  implementation(libs.cast.tv)
  implementation(libs.tvprovider)
}

ktfmt {
  googleStyle()
  maxWidth = 120
}
