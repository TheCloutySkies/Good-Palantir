package org.cloutyskies.goodpalantir.native

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun goodSize(value: Double, text: String): String = if (text.isNotBlank()) text else "${value}"

private fun agoText(ms: Long): String {
    if (ms <= 0L) return ""
    val minutes = ((System.currentTimeMillis() - ms) / 60000L).coerceAtLeast(0L)
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 1440 -> "${minutes / 60}h ago"
        else -> "${minutes / 1440}d ago"
    }
}

private fun dayText(ms: Long): String {
    if (ms <= 0L) return ""
    return SimpleDateFormat("MMM d", Locale.getDefault()).format(Date(ms))
}

@Composable
private fun threatColor(level: String): Color {
    val lower = level.lowercase()
    return when {
        listOf("critical", "severe", "high", "red").any { it in lower } -> GoodStyle.red
        listOf("elevated", "guarded", "orange", "amber").any { it in lower } -> GoodStyle.amber
        listOf("low", "green").any { it in lower } -> GoodStyle.green
        else -> GoodStyle.blue
    }
}

private fun sendHome(action: JSONObject, onAction: (JSONObject) -> Unit) = onAction(action)

@Composable
fun HomeScreen(onAction: (JSONObject) -> Unit) {
    val context = LocalContext.current
    val data = HomeStore.data
    val dark = GoodPrefs.theme == "dark"
    var showAllScreens by remember { mutableStateOf(false) }
    var showFullThreat by remember { mutableStateOf(false) }

    GoodScreen(
        topBar = {
            GoodTopBar(
                title = "Good Palantir",
                subtitle = when {
                    data.state == "failed" && data.updatedMs > 0 -> "Offline · ${agoText(data.updatedMs)}"
                    data.state == "waking" && data.updatedMs <= 0 -> "Waking the wire"
                    else -> agoText(data.updatedMs).ifBlank { "Good Palantir" }
                },
                leading = { GoodMark(32.dp) },
                trailing = {
                    GoodBarButton("⌕", "Search") {
                        sendHome(JSONObject().put("type", "search"), onAction)
                    }
                    GoodBarButton("✉", "Messages", badge = data.counts.unread) {
                        sendHome(JSONObject().put("type", "messages"), onAction)
                    }
                    GoodBarButton(if (dark) "☀" else "☾", if (dark) "Switch to light mode" else "Switch to dark mode") {
                        val next = GoodPrefs.toggleTheme()
                        sendHome(JSONObject().put("type", "theme").put("theme", next), onAction)
                    }
                    GoodBarButton("⋯", "All screens") { showAllScreens = true }
                },
            )
        },
        bottomBar = {
            GoodTabBar(selectedId = "home") { tab ->
                sendHome(JSONObject().put("type", "go").put("path", tab.path), onAction)
            }
        },
    ) {
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item(key = "threat") {
                val level = data.threatLevel.trim()
                val narrative = data.threatNarrative.trim()
                val tint = threatColor(level)
                GoodCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.width(9.dp).height(9.dp).background(tint, RoundedCornerShape(999.dp)))
                        Text(
                            text = "THIELBOT'S THREAT SUMMARY",
                            color = GoodStyle.dim,
                            fontSize = goodSp(10f),
                            fontWeight = FontWeight.Black,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        data.doomsdayClock?.let { GoodPill("${it.secondsToMidnight}s to midnight", GoodStyle.amber) }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = level.ifBlank { "Waiting for the wire" },
                        color = GoodStyle.ink,
                        fontSize = goodSp(30f),
                        fontWeight = FontWeight.Bold,
                    )
                    if (narrative.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = narrative,
                            color = GoodStyle.ink.copy(alpha = 0.9f),
                            fontSize = goodSp(15f),
                            maxLines = if (showFullThreat) Int.MAX_VALUE else 5,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (narrative.length > 220) {
                            Text(
                                text = if (showFullThreat) "Show less" else "Show more",
                                color = GoodStyle.blue,
                                fontSize = goodSp(13f),
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clickable { showFullThreat = !showFullThreat }
                                    .padding(top = 6.dp, bottom = 2.dp),
                            )
                        }
                    } else if (level.isBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Good Palantir reads earthquakes, storms, wildfires, airspace and advisories. Refresh when the wire is quiet.",
                            color = GoodStyle.dim,
                            fontSize = goodSp(15f),
                        )
                    }
                    val meta = buildString {
                        if (data.average > 0) append("${"%.1f".format(data.average)}/5 average")
                        if (data.highRisk > 0) {
                            if (isNotEmpty()) append(" · ")
                            append("${data.highRisk} high risk")
                        }
                    }
                    if (meta.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(meta, color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.Medium)
                    }
                    data.doomsdayClock?.let { doom ->
                        Spacer(Modifier.height(10.dp))
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(GoodStyle.card2, RoundedCornerShape(12.dp))
                                .clickable { openExternal(context, doom.sourceUrl) }
                                .padding(10.dp),
                        ) {
                            Text(
                                "Doomsday Clock: ${doom.secondsToMidnight} seconds to midnight",
                                color = GoodStyle.ink,
                                fontSize = goodSp(14f),
                                fontWeight = FontWeight.SemiBold,
                            )
                            val sub = listOf(
                                if (doom.setDateText.isNotBlank()) "Set ${doom.setDateText}" else "",
                                if (doom.nextAnnouncementText.isNotBlank()) "Next ${doom.nextAnnouncementText}" else "",
                            ).filter { it.isNotBlank() }.joinToString(" · ")
                            if (sub.isNotBlank()) {
                                Text(sub, color = GoodStyle.dim, fontSize = goodSp(11f))
                            }
                        }
                    }
                    if (data.webSources.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            data.webSources.take(4).forEach { source ->
                                Text(
                                    text = source.source.ifBlank { source.title },
                                    color = GoodStyle.blue,
                                    fontSize = goodSp(12f),
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier
                                        .clickable { openExternal(context, source.url) }
                                        .padding(vertical = 4.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        GoodSecondaryButton("Refresh") {
                            sendHome(JSONObject().put("type", "refresh"), onAction)
                        }
                        if (data.counts.unread > 0) {
                            GoodSecondaryButton("Mark read") {
                                sendHome(JSONObject().put("type", "messages"), onAction)
                            }
                        }
                    }
                }
            }

            item(key = "quick") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    GoodSectionTitle("Quick actions")
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        HomeShortcut("Tools", "Tools and links", "⚒", GoodStyle.blue, Modifier.weight(1f)) {
                            sendHome(JSONObject().put("type", "tools"), onAction)
                        }
                        HomeShortcut("ThielBot", "Ask the records", "✦", GoodStyle.violet, Modifier.weight(1f)) {
                            sendHome(JSONObject().put("type", "thielbot"), onAction)
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        HomeShortcut(
                            "Batman Mode",
                            if (data.counts.cases == 1) "1 case" else "${data.counts.cases} cases",
                            "◆",
                            GoodStyle.green,
                            Modifier.weight(1f),
                        ) {
                            sendHome(JSONObject().put("type", "go").put("path", "/batman/investigate"), onAction)
                        }
                        HomeShortcut("Settings", "Account and privacy", "⚙", GoodStyle.amber, Modifier.weight(1f)) {
                            sendHome(JSONObject().put("type", "go").put("path", "/settings"), onAction)
                        }
                    }
                }
            }

            if (data.counts.unread > 0) {
                item(key = "messages") {
                    GoodCard {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(
                                Modifier
                                    .width(42.dp)
                                    .height(42.dp)
                                    .background(GoodStyle.blue.copy(alpha = 0.15f), RoundedCornerShape(12.dp)),
                                contentAlignment = Alignment.Center,
                            ) { Text("✉", color = GoodStyle.blue, fontSize = goodSp(20f)) }
                            Column(Modifier.weight(1f)) {
                                Text("Messages", color = GoodStyle.ink, fontSize = goodSp(15f), fontWeight = FontWeight.SemiBold)
                                Text(
                                    if (data.counts.unread == 1) "1 unread message" else "${data.counts.unread} unread messages",
                                    color = GoodStyle.dim,
                                    fontSize = goodSp(13f),
                                )
                            }
                            GoodSecondaryButton("Open") {
                                sendHome(JSONObject().put("type", "messages"), onAction)
                            }
                        }
                    }
                }
            }

            item(key = "counts") {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GoodCountPill(data.counts.cases.toString(), "Cases", GoodStyle.green, Modifier.weight(1f)) {
                        sendHome(JSONObject().put("type", "go").put("path", "/batman/investigate"), onAction)
                    }
                    GoodCountPill(data.counts.saved.toString(), "Saved", GoodStyle.amber, Modifier.weight(1f)) {
                        sendHome(JSONObject().put("type", "go").put("path", "/settings"), onAction)
                    }
                    GoodCountPill(data.counts.unread.toString(), "Unread", GoodStyle.blue, Modifier.weight(1f)) {
                        sendHome(JSONObject().put("type", "messages"), onAction)
                    }
                }
            }

            item(key = "headlines") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    GoodSectionTitle("Headlines", trailing = "All of GPN") {
                        sendHome(JSONObject().put("type", "go").put("path", "/news"), onAction)
                    }
                    GoodCard(padding = 0.dp) {
                        if (data.headlines.isEmpty()) {
                            GoodEmptyLine("No headlines yet.")
                        } else {
                            data.headlines.forEachIndexed { index, row ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { openExternal(context, row.url) }
                                        .padding(horizontal = 16.dp, vertical = 13.dp),
                                    verticalAlignment = Alignment.Top,
                                ) {
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            row.title,
                                            color = GoodStyle.ink,
                                            fontSize = goodSp(15f),
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 3,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                            Text(row.source.ifBlank { "GPN" }, color = GoodStyle.blue, fontSize = goodSp(12f), fontWeight = FontWeight.Medium)
                                            if (row.timeMs > 0) {
                                                Text("· ${agoText(row.timeMs)}", color = GoodStyle.dim, fontSize = goodSp(12f))
                                            }
                                        }
                                    }
                                    Spacer(Modifier.width(6.dp))
                                    Text("↗", color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.SemiBold)
                                }
                                if (index < data.headlines.lastIndex) {
                                    GoodDivider()
                                }
                            }
                        }
                    }
                }
            }

            item(key = "hazards") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    GoodSectionTitle("Earthquakes")
                    GoodCard {
                        Text(
                            if (data.hazards.isEmpty()) "Nothing on the wire right now." else "Recent earthquakes on the live feeds.",
                            color = GoodStyle.dim,
                            fontSize = goodSp(14f),
                        )
                        if (data.hazards.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            data.hazards.forEach { hazard ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier.padding(vertical = 4.dp),
                                ) {
                                    GoodPill(hazard.magnitude.ifBlank { "M —" }, GoodStyle.amber)
                                    Text(
                                        hazard.title,
                                        color = GoodStyle.ink,
                                        fontSize = goodSp(14f),
                                        fontWeight = FontWeight.Medium,
                                        modifier = Modifier.weight(1f),
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (hazard.timeMs > 0) {
                                        Text(dayText(hazard.timeMs), color = GoodStyle.dim, fontSize = goodSp(11f))
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item(key = "markets") {
                val economy = data.economy
                val indicators = economy?.indicators ?: emptyList()
                val gas = data.gas
                if (data.markets.isNotEmpty() || gas != null || indicators.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        GoodSectionTitle("Markets & Economy")
                        GoodCard {
                            if (data.markets.isEmpty() && gas == null && indicators.isEmpty()) {
                                Text("Economic data is not available right now.", color = GoodStyle.dim, fontSize = goodSp(14f))
                            }
                            data.markets.forEach { quote ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.padding(vertical = 4.dp),
                                ) {
                                    Text(quote.symbol, color = GoodStyle.ink, fontSize = goodSp(13f), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                    Text(quote.price, color = GoodStyle.ink, fontSize = goodSp(13f), fontWeight = FontWeight.SemiBold)
                                    if (quote.change.isNotBlank()) {
                                        Text(
                                            quote.change,
                                            color = if (quote.changePercent >= 0) GoodStyle.green else GoodStyle.red,
                                            fontSize = goodSp(12f),
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                    }
                                }
                            }
                            gas?.let {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                                    Text("⛽", color = GoodStyle.amber, fontSize = goodSp(13f))
                                    Text("US gasoline average", color = GoodStyle.ink, fontSize = goodSp(13f), fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                    Text("$${"%.2f".format(it.national)}", color = GoodStyle.ink, fontSize = goodSp(13f), fontWeight = FontWeight.SemiBold)
                                    if (it.weekEnding.isNotBlank()) {
                                        Text(it.weekEnding, color = GoodStyle.dim, fontSize = goodSp(11f), maxLines = 1)
                                    }
                                }
                            }
                            if (indicators.isNotEmpty()) {
                                Spacer(Modifier.height(10.dp))
                                indicators.chunked(2).forEach { pair ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        pair.forEach { row ->
                                            Column(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .background(GoodStyle.card2, RoundedCornerShape(12.dp))
                                                    .padding(10.dp),
                                            ) {
                                                Text(row.label, color = GoodStyle.dim, fontSize = goodSp(11f), fontWeight = FontWeight.Medium, maxLines = 1)
                                                Text(row.display, color = GoodStyle.ink, fontSize = goodSp(19f), fontWeight = FontWeight.Bold)
                                                if (row.date.isNotBlank()) Text(row.date, color = GoodStyle.dim, fontSize = goodSp(10f), maxLines = 1)
                                            }
                                        }
                                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                                    }
                                    Spacer(Modifier.height(8.dp))
                                }
                            }
                            if (economy != null && economy.source.isNotBlank()) {
                                Text(
                                    economy.source,
                                    color = GoodStyle.blue,
                                    fontSize = goodSp(11f),
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.clickable { openExternal(context, economy.sourceUrl) }.padding(vertical = 4.dp),
                                )
                            }
                        }
                    }
                }
            }

            item(key = "footer") {
                Row(modifier = Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    GoodMark(18.dp)
                    Spacer(Modifier.width(6.dp))
                    Text("Good Palantir", color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }

    if (showAllScreens) {
        Dialog(
            onDismissRequest = { showAllScreens = false },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = GoodStyle.panel,
                modifier = Modifier.fillMaxWidth().padding(16.dp),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text("All screens", color = GoodStyle.ink, fontSize = goodSp(20f), fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(10.dp))
                    GoodTabs.forEach { tab ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    showAllScreens = false
                                    sendHome(JSONObject().put("type", "go").put("path", tab.path), onAction)
                                }
                                .padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Text(tab.symbol, color = GoodStyle.blue, fontSize = goodSp(20f), modifier = Modifier.width(28.dp), textAlign = TextAlign.Center)
                            Text(tab.title, color = GoodStyle.ink, fontSize = goodSp(16f), fontWeight = FontWeight.Medium)
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    GoodSecondaryButton("Close", Modifier.fillMaxWidth()) { showAllScreens = false }
                }
            }
        }
    }
}

@Composable
private fun HomeShortcut(
    title: String,
    subtitle: String,
    symbol: String,
    tint: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(18.dp),
        color = GoodStyle.card,
        border = androidx.compose.foundation.BorderStroke(1.dp, GoodStyle.line),
    ) {
        Row(
            modifier = Modifier.clickable(onClick = onClick).padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier
                    .width(38.dp)
                    .height(38.dp)
                    .background(tint.copy(alpha = 0.16f), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) { Text(symbol, color = tint, fontSize = goodSp(19f)) }
            Column(Modifier.weight(1f)) {
                Text(title, color = GoodStyle.ink, fontSize = goodSp(14f), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, color = GoodStyle.dim, fontSize = goodSp(11f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun GoodCountPill(value: String, label: String, tint: Color, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = GoodStyle.card,
        border = androidx.compose.foundation.BorderStroke(1.dp, GoodStyle.line),
    ) {
        Column(
            modifier = Modifier.clickable(onClick = onClick).padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(value, color = tint, fontSize = goodSp(22f), fontWeight = FontWeight.Bold)
            Text(label, color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.Medium)
        }
    }
}
