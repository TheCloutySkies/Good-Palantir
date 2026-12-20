package org.cloutyskies.goodpalantir.native

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import androidx.compose.ui.layout.ContentScale
import org.cloutyskies.goodpalantir.R

@Composable
fun GoodScreen(
    topBar: @Composable () -> Unit = {},
    bottomBar: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Box(Modifier.fillMaxSize().background(GoodStyle.bg)) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding(),
        ) {
            topBar()
            content()
            bottomBar()
        }
    }
}

@Composable
fun GoodTopBar(
    title: String,
    subtitle: String = "",
    leading: @Composable RowScope.() -> Unit = {},
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Column(Modifier.fillMaxWidth().background(GoodStyle.panel)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            leading()
            Column(Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = GoodStyle.ink,
                    fontSize = goodSp(18f),
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (subtitle.isNotBlank()) {
                    Text(
                        text = subtitle,
                        color = GoodStyle.dim,
                        fontSize = goodSp(11f),
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            trailing()
        }
        HorizontalDivider(color = GoodStyle.line, thickness = 1.dp)
    }
}

@Composable
fun GoodMark(size: Dp = 30.dp) {
    Image(
        painter = painterResource(R.mipmap.ic_launcher_round),
        contentDescription = "Good Palantir",
        contentScale = ContentScale.Crop,
        modifier = Modifier.size(size),
    )
}

@Composable
fun GoodBarButton(
    symbol: String,
    label: String,
    badge: Int = 0,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .size(44.dp)
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = symbol,
            color = if (enabled) GoodStyle.ink else GoodStyle.dim.copy(alpha = 0.5f),
            fontSize = goodSp(20f),
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        if (badge > 0) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 4.dp, end = 2.dp)
                    .background(GoodStyle.red, CircleShape)
                    .padding(horizontal = 4.dp, vertical = 1.dp),
            ) {
                Text(
                    text = if (badge > 9) "9+" else badge.toString(),
                    color = Color.White,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
fun GoodCard(
    modifier: Modifier = Modifier,
    padding: Dp = 14.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = GoodStyle.card,
        border = BorderStroke(1.dp, GoodStyle.line),
    ) {
        Column(Modifier.padding(padding), content = content)
    }
}

@Composable
fun GoodSectionTitle(title: String, trailing: String? = null, onTrailing: (() -> Unit)? = null) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 2.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            color = GoodStyle.ink,
            fontSize = goodSp(16f),
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        if (!trailing.isNullOrBlank()) {
            Text(
                text = trailing,
                color = GoodStyle.blue,
                fontSize = goodSp(13f),
                fontWeight = FontWeight.SemiBold,
                modifier = if (onTrailing != null) Modifier.clickable(onClick = onTrailing).padding(6.dp) else Modifier,
            )
        }
    }
}

@Composable
fun GoodPill(text: String, color: Color = GoodStyle.amber) {
    Box(
        modifier = Modifier
            .background(color.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
            .padding(horizontal = 8.dp, vertical = 4.dp),
    ) {
        Text(text, color = color, fontSize = goodSp(12f), fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
fun GoodPrimaryButton(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        modifier = modifier
            .background(if (enabled) GoodStyle.blue else GoodStyle.line, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = Color.White,
            fontSize = goodSp(15f),
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
fun GoodSecondaryButton(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        color = GoodStyle.card2,
        border = BorderStroke(1.dp, GoodStyle.line),
    ) {
        Box(
            modifier = Modifier.clickable(enabled = enabled, onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(text, color = if (enabled) GoodStyle.ink else GoodStyle.dim, fontSize = goodSp(14f), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
fun GoodDivider() {
    HorizontalDivider(color = GoodStyle.line, thickness = 1.dp)
}

@Composable
fun GoodEmptyLine(text: String) {
    Text(
        text = text,
        color = GoodStyle.dim,
        fontSize = goodSp(14f),
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
    )
}

@Composable
fun GoodLoadingBar(label: String, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LinearProgressIndicator(
            modifier = Modifier.width(54.dp).height(6.dp),
            color = GoodStyle.blue,
            trackColor = GoodStyle.line,
        )
        Text(label, color = GoodStyle.dim, fontSize = goodSp(13f), fontWeight = FontWeight.Medium)
    }
}

@Composable
fun GoodSearchField(
    value: String,
    placeholder: String,
    modifier: Modifier = Modifier,
    onValueChange: (String) -> Unit,
    onClear: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(GoodStyle.card2, RoundedCornerShape(14.dp))
            .border(1.dp, GoodStyle.line, RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("⌕", color = GoodStyle.dim, fontSize = goodSp(18f))
        Spacer(Modifier.width(8.dp))
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.weight(1f).padding(vertical = 10.dp),
            singleLine = true,
            textStyle = TextStyle(color = GoodStyle.ink, fontSize = goodSp(15f)),
            cursorBrush = SolidColor(GoodStyle.blue),
            decorationBox = { inner ->
                Box {
                    if (value.isEmpty()) {
                        Text(placeholder, color = GoodStyle.dim, fontSize = goodSp(15f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    inner()
                }
            },
        )
        if (value.isNotEmpty() && onClear != null) {
            Text(
                text = "✕",
                color = GoodStyle.dim,
                fontSize = goodSp(16f),
                modifier = Modifier.clickable(onClick = onClear).padding(horizontal = 8.dp, vertical = 10.dp),
            )
        }
    }
}

@Composable
fun GoodTabBar(selectedId: String, onSelect: (GoodTabDefinition) -> Unit) {
    val tabs = GoodPrefs.tabDefinitions()
    Column(Modifier.fillMaxWidth().background(GoodStyle.panel)) {
        HorizontalDivider(color = GoodStyle.line, thickness = 1.dp)
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            tabs.forEach { tab ->
                val on = tab.id == selectedId
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clickable { onSelect(tab) }
                        .padding(vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = tab.symbol,
                        color = if (on) GoodStyle.blue else GoodStyle.dim,
                        fontSize = goodSp(20f),
                        fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                    )
                    Text(
                        text = tab.title,
                        color = if (on) GoodStyle.blue else GoodStyle.dim,
                        fontSize = goodSp(10f),
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

fun openExternal(context: Context, url: String?) {
    val target = url?.trim().orEmpty()
    if (target.isEmpty()) return
    try {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    } catch (_: Exception) {
        // No browser in this profile: leave the page as it is.
    }
}
