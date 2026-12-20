package org.cloutyskies.goodpalantir.native

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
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

private val TOOL_CATEGORIES = listOf("All", "Favorites", "Tracking", "Maps", "Media", "Search", "Other")

private fun toolCategory(tool: ToolItem): String {
    val id = "${tool.id} ${tool.title}".lowercase()
    return when {
        listOf("adsb", "aircraft", "flight", "radio", "ship", "marine", "antenna", "gps", "satellite").any { it in id } -> "Tracking"
        listOf("map", "nuke", "missile", "rail", "geofind", "earth").any { it in id } -> "Maps"
        listOf("forensics", "video", "youtube", "photo", "image", "media").any { it in id } -> "Media"
        listOf("search", "dork").any { it in id } -> "Search"
        else -> "Other"
    }
}

private fun toolSymbol(tool: ToolItem): String {
    if (tool.isForensics) return "◈"
    val id = "${tool.id} ${tool.title}".lowercase()
    return when {
        listOf("adsb", "aircraft", "flight").any { it in id } -> "✈"
        "map" in id -> "◎"
        listOf("nuke", "missile").any { it in id } -> "⚡"
        listOf("search", "dork").any { it in id } -> "⌕"
        listOf("radio", "sonde").any { it in id } -> "📡"
        listOf("weather", "ventusky").any { it in id } -> "☁"
        listOf("video", "youtube").any { it in id } -> "▶"
        listOf("land", "native").any { it in id } -> "🌐"
        else -> "↗"
    }
}

@Composable
private fun toolTint(tool: ToolItem): Color {
    if (tool.isForensics) return GoodStyle.green
    val id = "${tool.id} ${tool.title}".lowercase()
    return when {
        listOf("adsb", "aircraft").any { it in id } -> GoodStyle.blue
        listOf("nuke", "missile").any { it in id } -> GoodStyle.red
        "map" in id -> GoodStyle.amber
        else -> GoodStyle.violet
    }
}

private fun readFavorites(context: Context): Set<String> {
    val raw = context.getSharedPreferences("goodpalantir.tools", Context.MODE_PRIVATE)
        .getString("goodpalantir.tools.favorites.v1", "")
        .orEmpty()
    return raw.split(",").map { it.trim() }.filter { it.isNotBlank() }.toSet()
}

private fun writeFavorites(context: Context, favorites: Set<String>) {
    context.getSharedPreferences("goodpalantir.tools", Context.MODE_PRIVATE)
        .edit()
        .putString("goodpalantir.tools.favorites.v1", favorites.sorted().joinToString(","))
        .apply()
}

@Composable
fun ToolsScreen(onAction: (JSONObject) -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val data = ToolsStore.data
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf(0) }
    var favorites by remember { mutableStateOf(readFavorites(context)) }
    var expanded by remember { mutableStateOf(setOf<String>()) }
    val needle = query.trim().lowercase()

    val tools = data.tools.filter { tool ->
        val matchesText = needle.isEmpty() || "${tool.title} ${tool.desc}".lowercase().contains(needle)
        val matchesCategory = when (category) {
            1 -> tool.id in favorites
            2 -> toolCategory(tool) == "Tracking"
            3 -> toolCategory(tool) == "Maps"
            4 -> toolCategory(tool) == "Media"
            5 -> toolCategory(tool) == "Search"
            6 -> toolCategory(tool) == "Other"
            else -> true
        }
        matchesText && matchesCategory
    }
    val sections = data.sections.mapNotNull { section ->
        if (needle.isEmpty()) return@mapNotNull section
        if (section.title.lowercase().contains(needle)) return@mapNotNull section
        val links = section.items.filter { "${it.name} ${it.desc}".lowercase().contains(needle) }
        if (links.isEmpty()) null else section.copy(items = links)
    }

    fun openTool(tool: ToolItem) {
        if (tool.isForensics) {
            onAction(JSONObject().put("type", "forensics"))
            return
        }
        openExternal(context, tool.embedUrl.ifBlank { tool.apiDocsUrl })
    }

    GoodScreen(
        topBar = {
            GoodTopBar(
                title = "Tools/Resources",
                subtitle = "${data.tools.size} tools · ${data.sections.size} link groups",
                leading = { GoodMark(32.dp) },
                trailing = {
                    Text(
                        text = "Done",
                        color = GoodStyle.blue,
                        fontSize = goodSp(15f),
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onClose).padding(horizontal = 8.dp, vertical = 12.dp),
                    )
                },
            )
        },
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Spacer(Modifier.height(10.dp))
            GoodSearchField(
                value = query,
                placeholder = "Search tools and links",
                onValueChange = { query = it },
                onClear = { query = "" },
            )
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TOOL_CATEGORIES.forEachIndexed { index, label ->
                    val on = category == index
                    Box(
                        modifier = Modifier
                            .background(if (on) GoodStyle.blue else GoodStyle.card2, RoundedCornerShape(999.dp))
                            .clickable { category = index }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        Text(
                            label,
                            color = if (on) Color.White else GoodStyle.ink,
                            fontSize = goodSp(13f),
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "tools-head") {
                GoodSectionTitle(
                    title = if (category == 1) "Favorites" else "Tools",
                    trailing = if (needle.isNotEmpty() || category != 0) "${tools.size} shown" else null,
                )
            }
            if (tools.isEmpty()) {
                item(key = "tools-empty") {
                    GoodCard {
                        GoodEmptyLine(
                            if (category == 1) "No favorites yet. Tap the star on a tool to keep it here."
                            else "No tools match that search.",
                        )
                    }
                }
            } else {
                tools.forEach { tool ->
                    item(key = "tool-${tool.id}") {
                        val fav = tool.id in favorites
                        Surface(
                            shape = RoundedCornerShape(18.dp),
                            color = GoodStyle.card,
                            border = BorderStroke(1.dp, GoodStyle.line),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Row(
                                    modifier = Modifier
                                        .weight(1f)
                                        .clickable { openTool(tool) }
                                        .padding(start = 14.dp, top = 14.dp, bottom = 14.dp, end = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    Box(
                                        Modifier
                                            .size(42.dp)
                                            .background(toolTint(tool).copy(alpha = 0.15f), RoundedCornerShape(12.dp)),
                                        contentAlignment = Alignment.Center,
                                    ) { Text(toolSymbol(tool), color = toolTint(tool), fontSize = goodSp(18f), fontWeight = FontWeight.SemiBold) }
                                    Column(Modifier.weight(1f)) {
                                        Text(tool.title, color = GoodStyle.ink, fontSize = goodSp(15f), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(tool.desc, color = GoodStyle.dim, fontSize = goodSp(13f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    }
                                    Text(if (tool.isForensics) "›" else "↗", color = GoodStyle.dim, fontSize = goodSp(13f), fontWeight = FontWeight.SemiBold)
                                }
                                Text(
                                    text = if (fav) "★" else "☆",
                                    color = if (fav) GoodStyle.amber else GoodStyle.dim,
                                    fontSize = goodSp(18f),
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier
                                        .clickable {
                                            val next = if (fav) favorites - tool.id else favorites + tool.id
                                            favorites = next
                                            writeFavorites(context, next)
                                        }
                                        .padding(14.dp),
                                )
                            }
                        }
                    }
                }
            }

            item(key = "resources-head") {
                GoodSectionTitle("Resources", trailing = if (needle.isEmpty()) null else "${sections.size} groups")
            }
            if (sections.isEmpty()) {
                item(key = "resources-empty") {
                    GoodCard { GoodEmptyLine("No links match that search.") }
                }
            } else {
                sections.forEach { section ->
                    val open = needle.isNotEmpty() || section.id in expanded
                    item(key = "section-${section.id}") {
                        Surface(
                            shape = RoundedCornerShape(18.dp),
                            color = GoodStyle.card,
                            border = BorderStroke(1.dp, GoodStyle.line),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            expanded = if (section.id in expanded) expanded - section.id else expanded + section.id
                                        }
                                        .padding(horizontal = 16.dp, vertical = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        section.title,
                                        color = GoodStyle.ink,
                                        fontSize = goodSp(15f),
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Text("${section.items.size}", color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.SemiBold)
                                    Text(if (open) "⌃" else "⌄", color = GoodStyle.dim, fontSize = goodSp(13f), fontWeight = FontWeight.SemiBold)
                                }
                                if (open) {
                                    GoodDivider()
                                    section.items.forEachIndexed { index, link ->
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clickable { openExternal(context, link.url) }
                                                .padding(horizontal = 16.dp, vertical = 11.dp),
                                            verticalAlignment = Alignment.Top,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        ) {
                                            Column(Modifier.weight(1f)) {
                                                Text(link.name, color = GoodStyle.ink, fontSize = goodSp(14f), fontWeight = FontWeight.SemiBold)
                                                if (link.desc.isNotBlank()) {
                                                    Text(link.desc, color = GoodStyle.dim, fontSize = goodSp(12f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                                }
                                            }
                                            Text("↗", color = GoodStyle.dim, fontSize = goodSp(12f), fontWeight = FontWeight.SemiBold)
                                        }
                                        if (index < section.items.lastIndex) GoodDivider()
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item(key = "tools-footer") {
                Text(
                    "Tools open on their own site or in this app. Links open in the browser.",
                    color = GoodStyle.dim,
                    fontSize = goodSp(12f),
                    modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
                )
            }
        }
    }
}
