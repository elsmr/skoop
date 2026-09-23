# The Cast stack instantiates the ReceiverOptionsProvider named in the manifest by reflection.
-keep class io.github.elsmr.skoop.cast.Options { <init>(); }

# Logcat is for development: release builds drop every android.util.Log call.
-assumenosideeffects class android.util.Log {
  public static int v(...);
  public static int d(...);
  public static int i(...);
  public static int w(...);
  public static int e(...);
  public static int wtf(...);
}
