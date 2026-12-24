plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
  alias(libs.plugins.kotlin.serialization)
  alias(libs.plugins.ktfmt)
}

// The app's own version, bumped by changesets in packages/tv/package.json.
// Read through providers so the configuration cache sees a new version.
val skoopVersion =
  (groovy.json
    .JsonSlurper()
    .parseText(providers.fileContents(rootProject.layout.projectDirectory.file("package.json")).asText.get())
    as Map<*, *>)["version"]
    as String

android {
  namespace = "io.github.elsmr.skoop"
  compileSdk { version = release(37) { minorApiLevel = 2 } }

  defaultConfig {
    applicationId = "io.github.elsmr.skoop"
    // Play's TV track wants 31 or lower; 26 covers every box still receiving apps.
    minSdk = 26
    // Compile/target follow what current Media3 and Compose require.
    targetSdk = 37
    // Must only ever rise: Android and Play refuse a lower one. The APK carried the server's version up
    // to 0.4.0 (400), so the app's own versions continue from there.
    versionCode =
      skoopVersion.split(".").map(String::toInt).let { (major, minor, patch) -> major * 10000 + minor * 100 + patch }
    versionName = skoopVersion
  }

  // The release workflow's key, so a published APK installs over the last one. Without it the
  // release build is debug-signed, which is all run.sh needs.
  signingConfigs {
    System.getenv("SKOOP_TV_KEYSTORE")?.let { path ->
      create("release") {
        storeFile = file(path)
        storePassword = System.getenv("SKOOP_TV_KEYSTORE_PASSWORD")
        keyAlias = "skoop"
        keyPassword = System.getenv("SKOOP_TV_KEYSTORE_PASSWORD")
      }
    }
  }

  buildTypes {
    release {
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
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
  implementation(libs.cast.tv)
  implementation(libs.tvprovider)
}

// The player's arithmetic, checked on the JVM: src/test holds one main() and no test framework.
tasks.register<JavaExec>("checkPlayer") {
  dependsOn("compileDebugUnitTestKotlin")
  mainClass = "io.github.elsmr.skoop.player.PlayerCheckKt"
  classpath(
    tasks.named("compileDebugKotlin"),
    tasks.named("compileDebugUnitTestKotlin"),
    configurations.named("debugUnitTestRuntimeClasspath").map {
      it.incoming
        .artifactView { attributes { attribute(Attribute.of("artifactType", String::class.java), "jar") } }
        .files
    },
  )
}

ktfmt {
  googleStyle()
  maxWidth = 120
}
