// Top-level build file for VitalGuard (AGP 8.6.1 + Kotlin 2.0.21 + Compose Compiler Plugin).
// Intentionally omits com.google.gms.google-services so sideloaded offline builds never crash
// when google-services.json is absent.
plugins {
    id("com.android.application") version "8.6.1" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
