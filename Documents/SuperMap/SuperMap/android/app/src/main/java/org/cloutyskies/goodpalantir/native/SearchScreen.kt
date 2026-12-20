package org.cloutyskies.goodpalantir.native

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import java.util.Locale

private fun searchSymbol(id: String): String = when (id) {
    "home" -> "⌂"
    "maps" -> "◎"
    "news" -> "▤"
    "crime" -> "▥"
    "batman" -> "◆"
    "thielbot" -> "✦"
    "bulletin" -> "▦"
    "tools" -> "⚒"
    "handover" -> "≡"
    "settings" -> "⚙"
    else -> "▦"
}

@Composable
private fun SearchRow(
    symbol: String,
    title: String,
    subtitle: String,
    tint: Color,
    onClick: (() -> Unit)?,
) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = GoodStyle.card,
        border = BorderStroke(1.dp, GoodStyle.line),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = onClick != null) { onClick?.invoke() }
                .padding(12.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier
                    .size(34.dp)
                    .background(tint.copy(alpha = 0.14f), RoundedCornerShape(10.dp)),
                contentAlignment = Alignment.Center,
            ) { Text(symbol, color = tint, fontSize = goodSp(15f), fontWeight = FontWeight.SemiBold) }
            Column(Modifier.weight(1f)) {
                Text(title, color = GoodStyle.ink, fontSize = goodSp(15f), fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (subtitle.isNotBlank()) {
                    Text(subtitle, color = GoodStyle.dim, fontSize = goodSp(12f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Text("›", color = GoodStyle.dim, fontSize = goodSp(13f), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
fun SearchScreen(onAction: (JSONObject) -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val data = SearchStore
    var query by remember { mutableStateOf(data.query) }

    fun sendQuery(next: String) {
        onAction(JSONObject().put("type", "query").put("q", next))
    }

    GoodScreen(
        topBar = {
            GoodTopBar(
                title = "Search",
                subtitle = "App sections, records and places",
                leading = { GoodMark(32.dp) },
                trailing = {
                    Text(
                        "Done",
                        color = GoodStyle.blue,
                        fontSize = goodSp(15f),
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onClose).padding(horizontal = 8.dp, vertical = 12.dp),
                    )
                },
            )
        },
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 10.dp, bottom = 8.dp)) {
            GoodSearchField(
                value = query,
                placeholder = "Search Good Palantir",
                onValueChange = { value ->
                    query = value
                    sendQuery(value)
                },
                onClear = {
                    query = ""
                    sendQuery("")
                },
            )
        }
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (data.state == "loading") {
                item(key = "search-loading") { GoodLoadingBar("Searching the records") }
            }
            if (data.sections.isNotEmpty()) {
                item(key = "search-sections-head") {
                    GoodSectionTitle(if (data.query.isBlank()) "Jump to" else "Sections")
                }
                data.sections.forEach { section ->
                    item(key = "search-section-${section.id}") {
                        SearchRow(
                            symbol = searchSymbol(section.id),
                            title = section.title,
                            subtitle = section.subtitle,
                            tint = GoodStyle.blue,
                        ) {
                            onAction(JSONObject().put("type", "go").put("path", section.path))
                        }
                    }
                }
            }
            if (data.records.isNotEmpty()) {
                item(key = "search-records-head") { GoodSectionTitle("Records") }
                data.records.forEach { record ->
                    item(key = "search-record-${record.id}") {
                        SearchRow(
                            symbol = "▤",
                            title = record.title,
                            subtitle = if (record.summary.isBlank()) record.source else "${record.source} · ${record.summary}",
                            tint = GoodStyle.violet,
                            onClick = if (record.url.isNotBlank()) {
                                { openExternal(context, record.url) }
                            } else null,
                        )
                    }
                }
            }
            if (data.places.isNotEmpty()) {
                item(key = "search-places-head") { GoodSectionTitle("Places") }
                data.places.forEach { place ->
                    item(key = "search-place-${place.id}") {
                        SearchRow(
                            symbol = "◎",
                            title = place.name,
                            subtitle = String.format(Locale.US, "%.3f, %.3f", place.lat, place.lon),
                            tint = GoodStyle.green,
                        ) {
                            onAction(
                                JSONObject()
                                    .put("type", "openPlace")
                                    .put("lat", place.lat)
                                    .put("lon", place.lon)
                                    .put("title", place.name),
                            )
                        }
                    }
                }
            }
            if (data.state == "empty") {
                item(key = "search-empty") {
                    GoodEmptyLine("Nothing matched “${data.query}”. Try a shorter word.")
                }
            }
            if (data.state == "failed") {
                item(key = "search-failed") {
                    GoodEmptyLine("Search is not answering right now. Try again in a moment.")
                }
            }
            item(key = "search-end") { Spacer(Modifier.height(24.dp)) }
        }
    }
}
