# VitalGuard ProGuard / R8 rules
# Preserve core pure-Kotlin models and crypto reflection entry points if needed.
-keepattributes SourceFile,LineNumberTable
-keep class com.vitalguard.app.core.** { *; }
-dontwarn java.util.Base64
