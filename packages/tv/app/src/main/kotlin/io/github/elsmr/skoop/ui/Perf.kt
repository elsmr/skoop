package io.github.elsmr.skoop.ui

// TEMP A/B switches: adb shell setprop debug.skoop.perf nohaze,noposter,noscale
object Perf {
  val flags: Set<String> by lazy {
    runCatching {
        Runtime.getRuntime()
          .exec(arrayOf("getprop", "debug.skoop.perf"))
          .inputStream
          .bufferedReader()
          .readText()
          .trim()
          .split(",")
          .filter { it.isNotEmpty() }
          .toSet()
      }
      .getOrDefault(emptySet())
  }

  operator fun contains(f: String) = f in flags
}
