package com.vitalguard.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * Anti-Cliché Warm Tactile Daylight + Dim Mode Material 3 Theme.
 * Mirrors PROJECT.md HSL tokens exactly (zero purple/neon clichés, zero external fonts).
 */
object VitalGuardColors {
    // Daylight (default)
    val CanvasLight = Color(0xFFFAF8F4)       // hsl(38, 33%, 97%) warm oat
    val SurfaceLight = Color(0xFFFDFCFB)      // hsl(36, 30%, 99%) soft parchment
    val RecessedLight = Color(0xFFF1EEE9)     // hsl(35, 22%, 93%) sand
    val InkLight = Color(0xFF2A231D)          // hsl(28, 18%, 14%) espresso charcoal
    val MutedLight = Color(0xFF70655C)        // hsl(28, 10%, 40%)
    val SageLight = Color(0xFF305E49)         // hsl(152, 32%, 28%) botanical sage
    val AmberLight = Color(0xFFBC5B24)        // hsl(22, 68%, 44%) terracotta amber
    val TealLight = Color(0xFF366378)         // hsl(196, 38%, 34%) calm slate-teal
    val ClayLight = Color(0xFFAC3930)         // hsl(6, 56%, 43%) soft clay-red

    // Dim / Wind-down
    val CanvasDark = Color(0xFF1D1916)        // hsl(28, 14%, 10%)
    val SurfaceDark = Color(0xFF28231F)       // hsl(28, 12%, 14%)
    val RecessedDark = Color(0xFF332D28)
    val InkDark = Color(0xFFF0EBE2)           // hsl(38, 25%, 92%)
    val MutedDark = Color(0xFFAFA499)
    val SageDark = Color(0xFF77B395)          // hsl(150, 28%, 58%)
    val AmberDark = Color(0xFFDA9962)         // hsl(28, 62%, 62%)
    val TealDark = Color(0xFF6DA7BE)
    val ClayDark = Color(0xFFDC756B)
}

private val LightColors = lightColorScheme(
    primary = VitalGuardColors.SageLight,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDCEBE3),
    onPrimaryContainer = Color(0xFF163225),
    secondary = VitalGuardColors.TealLight,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFDCE8EE),
    onSecondaryContainer = Color(0xFF193542),
    tertiary = VitalGuardColors.AmberLight,
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFF7E2D5),
    onTertiaryContainer = Color(0xFF4A1F07),
    error = VitalGuardColors.ClayLight,
    onError = Color.White,
    errorContainer = Color(0xFFF7DCD9),
    onErrorContainer = Color(0xFF4C110C),
    background = VitalGuardColors.CanvasLight,
    onBackground = VitalGuardColors.InkLight,
    surface = VitalGuardColors.SurfaceLight,
    onSurface = VitalGuardColors.InkLight,
    surfaceVariant = VitalGuardColors.RecessedLight,
    onSurfaceVariant = VitalGuardColors.MutedLight,
    outline = Color(0xFFD8D0C6)
)

private val DarkColors = darkColorScheme(
    primary = VitalGuardColors.SageDark,
    onPrimary = Color(0xFF11291D),
    primaryContainer = Color(0xFF214232),
    onPrimaryContainer = Color(0xFFD6EDE1),
    secondary = VitalGuardColors.TealDark,
    onSecondary = Color(0xFF102833),
    secondaryContainer = Color(0xFF1E3E4C),
    onSecondaryContainer = Color(0xFFD7ECF4),
    tertiary = VitalGuardColors.AmberDark,
    onTertiary = Color(0xFF3A1D08),
    tertiaryContainer = Color(0xFF563218),
    onTertiaryContainer = Color(0xFFFCE4D2),
    error = VitalGuardColors.ClayDark,
    onError = Color(0xFF44100C),
    errorContainer = Color(0xFF5D211B),
    onErrorContainer = Color(0xFFFBDCD9),
    background = VitalGuardColors.CanvasDark,
    onBackground = VitalGuardColors.InkDark,
    surface = VitalGuardColors.SurfaceDark,
    onSurface = VitalGuardColors.InkDark,
    surfaceVariant = VitalGuardColors.RecessedDark,
    onSurfaceVariant = VitalGuardColors.MutedDark,
    outline = Color(0xFF4B423A)
)

private val VitalGuardTypography = Typography(
    headlineLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 26.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.4).sp
    ),
    headlineSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 26.sp
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.2.sp
    )
)

@Composable
fun VitalGuardTheme(
    themeMode: String = "system",
    content: @Composable () -> Unit
) {
    val useDark = when (themeMode) {
        "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme()
    }
    MaterialTheme(
        colorScheme = if (useDark) DarkColors else LightColors,
        typography = VitalGuardTypography,
        content = content
    )
}
