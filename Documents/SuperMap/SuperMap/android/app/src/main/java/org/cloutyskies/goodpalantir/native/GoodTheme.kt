package org.cloutyskies.goodpalantir.native

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp

@Immutable
data class GoodLook(
    val dark: Boolean,
    val accent: Color,
    val textScale: Float,
)

val LocalGoodLook = compositionLocalOf {
    GoodLook(dark = true, accent = Color(0xFF0A84FF), textScale = 1f)
}

fun goodHex(value: String?, fallback: Color = Color(0xFF0A84FF)): Color {
    val text = value?.trim()?.removePrefix("#") ?: return fallback
    if (text.length != 6) return fallback
    val parsed = text.toLongOrNull(16) ?: return fallback
    return Color(0xFF000000L.toInt() or parsed.toInt())
}

object GoodStyle {
    val dark: Boolean @Composable get() = LocalGoodLook.current.dark
    val bg: Color @Composable get() = if (dark) Color(0xFF0D1013) else Color(0xFFF2F2F7)
    val panel: Color @Composable get() = if (dark) Color(0xFF14181C) else Color(0xFFFFFFFF)
    val card: Color @Composable get() = if (dark) Color(0xFF1A1F24) else Color(0xFFFFFFFF)
    val card2: Color @Composable get() = if (dark) Color(0xFF242B32) else Color(0xFFF2F2F7)
    val line: Color @Composable get() = if (dark) Color(0xFF2E363E) else Color(0xFFD1D1D6)
    val ink: Color @Composable get() = if (dark) Color(0xFFEDF1F5) else Color(0xFF1C1C1E)
    val dim: Color @Composable get() = if (dark) Color(0xFF9AA4AE) else Color(0xFF6C6C70)
    val blue: Color @Composable get() = LocalGoodLook.current.accent
    val blueDeep: Color @Composable get() = LocalGoodLook.current.accent.copy(alpha = 0.78f)
    val accentSoft: Color @Composable get() = LocalGoodLook.current.accent.copy(alpha = 0.16f)
    val green: Color @Composable get() = if (dark) Color(0xFF32D74B) else Color(0xFF34C759)
    val red: Color @Composable get() = if (dark) Color(0xFFFF453A) else Color(0xFFFF3B30)
    val amber: Color @Composable get() = if (dark) Color(0xFFFF9F0A) else Color(0xFFFF9500)
    val violet: Color @Composable get() = if (dark) Color(0xFFA78BFA) else Color(0xFF7C5CFF)
}

@Composable
fun goodSp(size: Float): TextUnit = (size * LocalGoodLook.current.textScale).sp

@Composable
fun goodFs(size: Float): Float = size * LocalGoodLook.current.textScale

@Composable
fun GoodTheme(content: @Composable () -> Unit) {
    val dark = GoodPrefs.theme == "dark"
    val accent = goodHex(GoodPrefs.accent)
    val scale = when (GoodPrefs.textSize) {
        "small" -> 0.92f
        "large" -> 1.14f
        else -> 1f
    }
    val look = GoodLook(dark = dark, accent = accent, textScale = scale)
    val scheme = if (dark) {
        darkColorScheme(
            primary = accent,
            onPrimary = Color.White,
            background = Color(0xFF0D1013),
            onBackground = Color(0xFFEDF1F5),
            surface = Color(0xFF14181C),
            onSurface = Color(0xFFEDF1F5),
            outline = Color(0xFF2E363E),
        )
    } else {
        lightColorScheme(
            primary = accent,
            onPrimary = Color.White,
            background = Color(0xFFF2F2F7),
            onBackground = Color(0xFF1C1C1E),
            surface = Color.White,
            onSurface = Color(0xFF1C1C1E),
            outline = Color(0xFFD1D1D6),
        )
    }
    CompositionLocalProvider(LocalGoodLook provides look) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
