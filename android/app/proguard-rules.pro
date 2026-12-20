-keepattributes *Annotation*
-keepattributes JavascriptInterface

-keep class com.treinomd.app.AndroidBridge { *; }
-keepclassmembers class com.treinomd.app.AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
