# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Preserve source line information and runtime annotations/signatures
-keepattributes SourceFile,LineNumberTable
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Preserve Capacitor plugin classes and public plugin methods
-keep public class * extends com.getcapacitor.Plugin {
    public *;
}

-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback public *;
}

-keep @interface com.getcapacitor.annotation.CapacitorPlugin { *; }
-keep @interface com.getcapacitor.annotation.PluginMethod { *; }
-keep @interface com.getcapacitor.annotation.Permission { *; }
-keep @interface com.getcapacitor.annotation.PermissionCallback { *; }

# Preserve WebView JavaScript interface methods (AdMobNativePlugin VidoraNativeAdBridge)
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve native/JNI method declarations
-keepclasseswithmembernames class * {
    native <methods>;
}

# Preserve NextLib native/media components where required
-keep class io.github.anilbeesetti.nextlib.** { *; }

# Preserve Media3 Extractors (including custom PatchedMatroskaExtractor)
-keep class androidx.media3.extractor.mkv.PatchedMatroskaExtractor { *; }
-keep class androidx.media3.extractor.** { *; }

# Suppress warnings for optional platform classes in R8 Full Mode
-dontwarn android.media.metrics.**
-dontwarn androidx.media3.**

