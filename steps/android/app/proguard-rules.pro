# The web page calls these by name.
-keepattributes RuntimeVisibleAnnotations
-keepclassmembers class app.stepoff.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
