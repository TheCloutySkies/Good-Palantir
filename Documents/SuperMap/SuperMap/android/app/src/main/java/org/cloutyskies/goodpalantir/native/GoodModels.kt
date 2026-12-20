package org.cloutyskies.goodpalantir.native

import org.json.JSONArray
import org.json.JSONObject

fun jsonText(obj: JSONObject?, key: String, fallback: String = ""): String {
    val value = obj?.opt(key) ?: return fallback
    if (value == JSONObject.NULL) return fallback
    return value.toString()
}

fun jsonDouble(obj: JSONObject?, key: String): Double? {
    val value = obj?.opt(key) ?: return null
    if (value == JSONObject.NULL) return null
    return when (value) {
        is Number -> value.toDouble()
        is String -> value.toDoubleOrNull()
        else -> null
    }
}

fun jsonLong(obj: JSONObject?, key: String, fallback: Long = 0L): Long {
    val value = obj?.opt(key) ?: return fallback
    if (value == JSONObject.NULL) return fallback
    return when (value) {
        is Number -> value.toLong()
        is String -> value.toLongOrNull() ?: value.toDoubleOrNull()?.toLong() ?: fallback
        else -> fallback
    }
}

fun jsonInt(obj: JSONObject?, key: String, fallback: Int = 0): Int =
    jsonLong(obj, key, fallback.toLong()).toInt()

fun jsonBool(obj: JSONObject?, key: String, fallback: Boolean = false): Boolean {
    val value = obj?.opt(key) ?: return fallback
    if (value == JSONObject.NULL) return fallback
    return when (value) {
        is Boolean -> value
        is Number -> value.toInt() != 0
        is String -> value == "true" || value == "1"
        else -> fallback
    }
}

fun jsonObject(value: JSONObject?, key: String): JSONObject? {
    val raw = value?.opt(key) ?: return null
    return raw as? JSONObject
}

fun jsonArray(value: JSONObject?, key: String): JSONArray? {
    val raw = value?.opt(key) ?: return null
    return raw as? JSONArray
}

fun JSONArray.objects(): List<JSONObject> =
    (0 until length()).mapNotNull { opt(it) as? JSONObject }

fun JSONArray.texts(): List<String> =
    (0 until length()).mapNotNull { index ->
        val value = opt(index)
        if (value == null || value == JSONObject.NULL) null else value.toString()
    }

// MARK: Home

data class HomeWebSource(
    val id: String = "",
    val title: String = "",
    val source: String = "",
    val url: String = "",
    val snippet: String = "",
)

data class HomeDoomsday(
    val secondsToMidnight: Int = 0,
    val setDateText: String = "",
    val setDate: String = "",
    val nextAnnouncementText: String = "",
    val source: String = "",
    val sourceUrl: String = "",
)

data class HomeIndicator(
    val id: String = "",
    val label: String = "",
    val display: String = "",
    val date: String = "",
)

data class HomeEconomy(
    val indicators: List<HomeIndicator> = emptyList(),
    val source: String = "",
    val sourceUrl: String = "",
    val updatedAt: String = "",
)

data class HomeMarket(
    val symbol: String = "",
    val price: String = "",
    val change: String = "",
    val changePercent: Double = 0.0,
)

data class HomeGas(val national: Double = 0.0, val weekEnding: String = "")

data class HomeCounts(val cases: Int = 0, val saved: Int = 0, val unread: Int = 0)

data class HomeHeadline(
    val id: String = "",
    val title: String = "",
    val source: String = "",
    val url: String = "",
    val timeMs: Long = 0L,
)

data class HomeHazard(
    val id: String = "",
    val title: String = "",
    val magnitude: String = "",
    val timeMs: Long = 0L,
)

data class HomeData(
    val threatLevel: String = "",
    val threatNarrative: String = "",
    val average: Double = 0.0,
    val highRisk: Int = 0,
    val webSources: List<HomeWebSource> = emptyList(),
    val doomsdayClock: HomeDoomsday? = null,
    val economy: HomeEconomy? = null,
    val markets: List<HomeMarket> = emptyList(),
    val gas: HomeGas? = null,
    val counts: HomeCounts = HomeCounts(),
    val headlines: List<HomeHeadline> = emptyList(),
    val hazards: List<HomeHazard> = emptyList(),
    val updatedMs: Long = 0L,
    val state: String = "seed",
)

fun parseHomeData(raw: JSONObject?): HomeData {
    val threat = jsonObject(raw, "threat")
    val webSources = jsonArray(threat, "webSources")?.objects()?.map { row ->
        HomeWebSource(
            id = jsonText(row, "id"),
            title = jsonText(row, "title"),
            source = jsonText(row, "source"),
            url = jsonText(row, "url"),
            snippet = jsonText(row, "snippet"),
        )
    } ?: emptyList()
    val doom = jsonObject(raw, "doomsdayClock")?.let { row ->
        HomeDoomsday(
            secondsToMidnight = jsonInt(row, "secondsToMidnight"),
            setDateText = jsonText(row, "setDateText"),
            setDate = jsonText(row, "setDate"),
            nextAnnouncementText = jsonText(row, "nextAnnouncementText"),
            source = jsonText(row, "source"),
            sourceUrl = jsonText(row, "sourceUrl"),
        )
    }
    val economy = jsonObject(raw, "economy")?.let { row ->
        HomeEconomy(
            indicators = jsonArray(row, "indicators")?.objects()?.map { item ->
                HomeIndicator(
                    id = jsonText(item, "id"),
                    label = jsonText(item, "label"),
                    display = jsonText(item, "display"),
                    date = jsonText(item, "date"),
                )
            } ?: emptyList(),
            source = jsonText(row, "source"),
            sourceUrl = jsonText(row, "sourceUrl"),
            updatedAt = jsonText(row, "updatedAt"),
        )
    }
    val markets = jsonArray(raw, "markets")?.objects()?.map { row ->
        HomeMarket(
            symbol = jsonText(row, "symbol"),
            price = jsonText(row, "price"),
            change = jsonText(row, "change"),
            changePercent = jsonDouble(row, "changePercent") ?: 0.0,
        )
    } ?: emptyList()
    val gas = jsonObject(raw, "gas")?.let { row ->
        HomeGas(national = jsonDouble(row, "national") ?: 0.0, weekEnding = jsonText(row, "weekEnding"))
    }
    val counts = jsonObject(raw, "counts")?.let { row ->
        HomeCounts(
            cases = jsonInt(row, "cases"),
            saved = jsonInt(row, "saved"),
            unread = jsonInt(row, "unread"),
        )
    } ?: HomeCounts()
    val headlines = jsonArray(raw, "headlines")?.objects()?.map { row ->
        HomeHeadline(
            id = jsonText(row, "id"),
            title = jsonText(row, "title"),
            source = jsonText(row, "source"),
            url = jsonText(row, "url"),
            timeMs = jsonLong(row, "timeMs"),
        )
    } ?: emptyList()
    val hazards = jsonArray(raw, "hazards")?.objects()?.map { row ->
        HomeHazard(
            id = jsonText(row, "id"),
            title = jsonText(row, "title"),
            magnitude = jsonText(row, "magnitude"),
            timeMs = jsonLong(row, "timeMs"),
        )
    } ?: emptyList()
    return HomeData(
        threatLevel = jsonText(threat, "level"),
        threatNarrative = jsonText(threat, "narrative"),
        average = jsonDouble(threat, "average") ?: 0.0,
        highRisk = jsonInt(threat, "highRisk"),
        webSources = webSources,
        doomsdayClock = doom,
        economy = economy,
        markets = markets,
        gas = gas,
        counts = counts,
        headlines = headlines,
        hazards = hazards,
        updatedMs = jsonLong(raw, "updatedMs"),
        state = jsonText(raw, "state", "seed"),
    )
}

// MARK: Tools

data class ToolItem(
    val id: String = "",
    val title: String = "",
    val desc: String = "",
    val embedUrl: String = "",
    val apiDocsUrl: String = "",
    val native: String = "",
) {
    val isForensics: Boolean get() = native == "forensics"
}

data class ToolLink(val name: String = "", val url: String = "", val desc: String = "", val embed: Boolean = false)

data class ToolSection(
    val id: String = "",
    val title: String = "",
    val items: List<ToolLink> = emptyList(),
)

data class ToolsData(
    val tools: List<ToolItem> = emptyList(),
    val sections: List<ToolSection> = emptyList(),
)

fun parseToolsData(toolsRaw: JSONArray?, sectionsRaw: JSONArray?): ToolsData {
    val tools = toolsRaw?.objects()?.map { row ->
        ToolItem(
            id = jsonText(row, "id"),
            title = jsonText(row, "title"),
            desc = jsonText(row, "desc"),
            embedUrl = jsonText(row, "embedUrl"),
            apiDocsUrl = jsonText(row, "apiDocsUrl"),
            native = jsonText(row, "native"),
        )
    } ?: emptyList()
    val sections = sectionsRaw?.objects()?.map { row ->
        ToolSection(
            id = jsonText(row, "id"),
            title = jsonText(row, "title"),
            items = jsonArray(row, "items")?.objects()?.map { item ->
                ToolLink(
                    name = jsonText(item, "name"),
                    url = jsonText(item, "url"),
                    desc = jsonText(item, "desc"),
                    embed = jsonBool(item, "embed"),
                )
            } ?: emptyList(),
        )
    }?.filter { it.title.isNotBlank() && it.items.isNotEmpty() } ?: emptyList()
    return ToolsData(tools = tools, sections = sections)
}

// MARK: Handover Markdown

sealed interface HandoverBlock {
    data class Heading(val level: Int, val text: String) : HandoverBlock
    data class Paragraph(val text: String) : HandoverBlock
    data class Quote(val text: String) : HandoverBlock
    data class Code(val lines: List<String>) : HandoverBlock
    data object Rule : HandoverBlock
    data class Bullets(val items: List<HandoverListItem>) : HandoverBlock
}

data class HandoverListItem(val ordered: Boolean, val depth: Int, val text: String)

fun parseHandoverBlocks(raw: JSONArray?): List<HandoverBlock> {
    val rows = raw?.objects() ?: return emptyList()
    return rows.mapNotNull { row ->
        when (val type = jsonText(row, "type")) {
            "heading" -> HandoverBlock.Heading(jsonInt(row, "level", 1), jsonText(row, "text"))
            "paragraph" -> HandoverBlock.Paragraph(jsonText(row, "text"))
            "quote" -> HandoverBlock.Quote(jsonText(row, "text"))
            "code" -> HandoverBlock.Code(jsonArray(row, "lines")?.texts() ?: emptyList())
            "rule" -> HandoverBlock.Rule
            "list" -> HandoverBlock.Bullets(jsonArray(row, "items")?.objects()?.map { item ->
                HandoverListItem(
                    ordered = jsonBool(item, "ordered"),
                    depth = jsonInt(item, "depth").coerceIn(0, 4),
                    text = jsonText(item, "text"),
                )
            } ?: emptyList())
            else -> if (type.isBlank()) null else HandoverBlock.Paragraph(jsonText(row, "text"))
        }
    }
}

fun goodInlineText(input: String): String {
    var text = input
    text = Regex("\\[([^\\]]+)]\\(([^)]+)\\)").replace(text) { match ->
        val label = match.groupValues[1]
        val url = match.groupValues[2]
        if (url.isBlank() || url == label) label else "$label ($url)"
    }
    text = text.replace("**", "").replace("__", "").replace("`", "")
    return text
}

// MARK: Search

data class SearchSection(
    val id: String = "",
    val title: String = "",
    val subtitle: String = "",
    val path: String = "",
)

data class SearchRecord(
    val id: String = "",
    val title: String = "",
    val source: String = "",
    val summary: String = "",
    val url: String = "",
    val kind: String = "",
)

data class SearchPlace(
    val id: String = "",
    val name: String = "",
    val lat: Double = 0.0,
    val lon: Double = 0.0,
)

data class SearchData(
    val query: String = "",
    val sections: List<SearchSection> = emptyList(),
    val records: List<SearchRecord> = emptyList(),
    val places: List<SearchPlace> = emptyList(),
    val state: String = "idle",
)

fun parseSearchData(raw: JSONObject?): SearchData {
    if (raw == null) return SearchData()
    val sections = jsonArray(raw, "sections")?.objects()?.mapNotNull { row ->
        val id = jsonText(row, "id")
        val title = jsonText(row, "title")
        if (id.isBlank() || title.isBlank()) null else SearchSection(
            id = id,
            title = title,
            subtitle = jsonText(row, "subtitle"),
            path = jsonText(row, "path"),
        )
    } ?: emptyList()
    val records = jsonArray(raw, "records")?.objects()?.mapNotNull { row ->
        val id = jsonText(row, "id")
        val title = jsonText(row, "title")
        if (id.isBlank() || title.isBlank()) null else SearchRecord(
            id = id,
            title = title,
            source = jsonText(row, "source"),
            summary = jsonText(row, "summary"),
            url = jsonText(row, "url"),
            kind = jsonText(row, "kind"),
        )
    } ?: emptyList()
    val places = jsonArray(raw, "places")?.objects()?.mapNotNull { row ->
        val name = jsonText(row, "name")
        val lat = jsonDouble(row, "lat") ?: Double.NaN
        val lon = jsonDouble(row, "lon") ?: Double.NaN
        if (name.isBlank() || !lat.isFinite() || !lon.isFinite()) null else SearchPlace(
            id = jsonText(row, "id").ifBlank { name },
            name = name,
            lat = lat,
            lon = lon,
        )
    } ?: emptyList()
    return SearchData(
        query = jsonText(raw, "query"),
        sections = sections,
        records = records,
        places = places,
        state = jsonText(raw, "state").ifBlank { "idle" },
    )
}

// Placeholders the later native phases replace with typed screens.
data class MessengerData(val raw: JSONObject? = null)
data class AccountData(val raw: JSONObject? = null)

