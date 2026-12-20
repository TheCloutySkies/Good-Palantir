package org.cloutyskies.goodpalantir.native

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.getcapacitor.JSObject
import org.json.JSONArray
import org.json.JSONObject

/**
 * What the Android phone remembers about its own look and layout.
 *
 * Keys mirror GoodLayoutPrefs.swift so a layout exported by the iPhone can be
 * imported here and the same layout object can be sent back to the web shell.
 */
object GoodPrefs {
    private const val STORE = "goodpalantir.native"
    private const val TABS_KEY = "goodpalantir.native.tabs.v1"
    private const val CARDS_KEY = "goodpalantir.native.cards.v1"
    private const val HIDDEN_KEY = "goodpalantir.native.hiddenCards.v1"
    private const val THEME_KEY = "goodpalantir.native.theme.v1"
    private const val TEXT_SIZE_KEY = "goodpalantir.native.textSize.v1"
    private const val ACCENT_KEY = "goodpalantir.native.accent.v1"
    private const val SEEN_KEY = "goodpalantir.customize.seen.v1"

    const val DEFAULT_ACCENT = "#0A84FF"
    private val ALL_TABS = listOf("home", "maps", "news", "crime", "batman", "thielbot", "bulletin", "tools", "settings")
    private val OPTIONAL_TABS = listOf("maps", "news", "crime", "batman", "thielbot", "bulletin", "tools")
    private val ALL_CARDS = listOf(
        "threatSummary", "quickActions", "messages", "counts", "headlines", "earthquakes", "marketsEconomy",
    )

    var theme by mutableStateOf("dark")
        private set
    var accent by mutableStateOf(DEFAULT_ACCENT)
        private set
    var textSize by mutableStateOf("normal")
        private set
    var tabs by mutableStateOf(listOf("home", "maps", "news", "batman", "settings"))
        private set
    var cards by mutableStateOf(ALL_CARDS)
        private set
    var hiddenCards by mutableStateOf(emptySet<String>())
        private set
    var customizeSeen by mutableStateOf(false)
        private set

    private var prefs: SharedPreferences? = null
    var onLayoutChanged: (() -> Unit)? = null

    fun init(context: Context) {
        if (prefs != null) return
        val store = context.applicationContext.getSharedPreferences(STORE, Context.MODE_PRIVATE)
        prefs = store
        theme = if (store.getString(THEME_KEY, "dark") == "light") "light" else "dark"
        textSize = store.getString(TEXT_SIZE_KEY, "normal")?.takeIf { it in listOf("small", "normal", "large") } ?: "normal"
        accent = normalizeAccent(store.getString(ACCENT_KEY, DEFAULT_ACCENT))
        customizeSeen = store.getBoolean(SEEN_KEY, false)
        tabs = sanitizeTabs(parseStringList(store.getString(TABS_KEY, null)) ?: listOf("home", "maps", "news", "batman", "settings"))
        cards = sanitizeCards(parseStringList(store.getString(CARDS_KEY, null)) ?: ALL_CARDS)
        hiddenCards = sanitizeHidden(parseStringList(store.getString(HIDDEN_KEY, null))?.toSet() ?: emptySet(), cards)
    }

    fun normalizeAccent(value: String?): String {
        val text = value?.trim()?.uppercase() ?: return DEFAULT_ACCENT
        return if (Regex("^#[0-9A-F]{6}$").matches(text)) text else DEFAULT_ACCENT
    }

    private fun parseStringList(raw: String?): List<String>? {
        if (raw.isNullOrBlank()) return null
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { value -> value.isNotBlank() } }
        } catch (_: Exception) {
            null
        }
    }

    private fun sanitizeTabs(raw: List<String>): List<String> {
        val picked = mutableListOf<String>()
        for (id in raw) {
            if (id in OPTIONAL_TABS && id !in picked) {
                picked.add(id)
                if (picked.size >= 3) break
            }
        }
        return listOf("home") + picked + listOf("settings")
    }

    private fun sanitizeCards(raw: List<String>): List<String> {
        val out = mutableListOf<String>()
        for (id in raw) if (id in ALL_CARDS && id !in out) out.add(id)
        for (id in ALL_CARDS) if (id !in out) out.add(id)
        return out
    }

    private fun sanitizeHidden(raw: Set<String>, cards: List<String>): Set<String> {
        val hidden = raw.intersect(ALL_CARDS.toSet()).toMutableSet()
        if (hidden.size >= cards.size && cards.isNotEmpty()) hidden.remove(cards.first())
        return hidden
    }

    private fun save() {
        val store = prefs ?: return
        store.edit()
            .putString(TABS_KEY, JSONArray(tabs).toString())
            .putString(CARDS_KEY, JSONArray(cards).toString())
            .putString(HIDDEN_KEY, JSONArray(hiddenCards.toList()).toString())
            .putString(THEME_KEY, theme)
            .putString(TEXT_SIZE_KEY, textSize)
            .putString(ACCENT_KEY, accent)
            .putBoolean(SEEN_KEY, customizeSeen)
            .apply()
    }

    fun setTheme(next: String, notify: Boolean = true) {
        val value = if (next == "light") "light" else "dark"
        if (value == theme) return
        theme = value
        save()
        if (notify) onLayoutChanged?.invoke()
    }

    fun toggleTheme(): String {
        val next = if (theme == "dark") "light" else "dark"
        setTheme(next)
        return next
    }

    fun setTextSize(next: String, notify: Boolean = true) {
        val value = if (next in listOf("small", "normal", "large")) next else "normal"
        if (value == textSize) return
        textSize = value
        save()
        if (notify) onLayoutChanged?.invoke()
    }

    fun setAccent(next: String?, notify: Boolean = true) {
        val value = normalizeAccent(next)
        if (value == accent) return
        accent = value
        save()
        if (notify) onLayoutChanged?.invoke()
    }

    fun markCustomizeSeen(seen: Boolean) {
        customizeSeen = seen
        save()
    }

    fun exportLayout(): JSObject {
        return JSObject()
            .put("tabs", JSONArray(tabs))
            .put("cards", JSONArray(cards))
            .put("hiddenCards", JSONArray(hiddenCards.toList()))
            .put("theme", theme)
            .put("textSize", textSize)
            .put("accent", accent)
    }

    fun applyLayout(raw: JSONObject?): Boolean {
        if (raw == null) return false
        var changed = false
        raw.optJSONArray("tabs")?.let { arr ->
            val next = sanitizeTabs((0 until arr.length()).mapNotNull { arr.optString(it).takeIf { v -> v.isNotBlank() } })
            if (next != tabs) {
                tabs = next
                changed = true
            }
        }
        raw.optJSONArray("cards")?.let { arr ->
            val next = sanitizeCards((0 until arr.length()).mapNotNull { arr.optString(it).takeIf { v -> v.isNotBlank() } })
            if (next != cards) {
                cards = next
                changed = true
            }
        }
        raw.optJSONArray("hiddenCards")?.let { arr ->
            val incoming = (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotBlank() }.toSet()
            val next = sanitizeHidden(incoming, cards)
            if (next != hiddenCards) {
                hiddenCards = next
                changed = true
            }
        }
        raw.optString("theme").takeIf { it.isNotBlank() }?.let { value ->
            val next = if (value == "light") "light" else "dark"
            if (next != theme) {
                theme = next
                changed = true
            }
        }
        raw.optString("textSize").takeIf { it in listOf("small", "normal", "large") }?.let { value ->
            if (value != textSize) {
                textSize = value
                changed = true
            }
        }
        raw.optString("accent").takeIf { it.isNotBlank() }?.let { value ->
            val next = normalizeAccent(value)
            if (next != accent) {
                accent = next
                changed = true
            }
        }
        if (changed) save()
        return changed
    }

    fun tabDefinitions(): List<GoodTabDefinition> = tabs.mapNotNull { id -> GoodTabs.firstOrNull { it.id == id } }

    fun visibleCards(): List<String> = cards.filter { it !in hiddenCards }

    fun toggleOptionalTab(id: String) {
        if (id !in OPTIONAL_TABS) return
        val picked = tabs.filter { it != "home" && it != "settings" }.toMutableList()
        if (id in picked) picked.remove(id) else if (picked.size < 3) picked.add(id)
        tabs = listOf("home") + picked + listOf("settings")
        save()
        onLayoutChanged?.invoke()
    }

    fun setCardHidden(id: String, hidden: Boolean) {
        if (id !in ALL_CARDS) return
        if (hidden) {
            val visible = visibleCards()
            if (visible.size <= 1 && id in visible) return
            hiddenCards = hiddenCards + id
        } else {
            hiddenCards = hiddenCards - id
        }
        save()
        onLayoutChanged?.invoke()
    }

    fun resetCards() {
        cards = ALL_CARDS
        hiddenCards = emptySet()
        save()
        onLayoutChanged?.invoke()
    }

    fun resetTabs() {
        tabs = listOf("home", "maps", "news", "batman", "settings")
        save()
        onLayoutChanged?.invoke()
    }
}

data class GoodTabDefinition(
    val id: String,
    val title: String,
    val symbol: String,
    val path: String,
)

val GoodTabs = listOf(
    GoodTabDefinition("home", "Home", "⌂", "/dashboard"),
    GoodTabDefinition("maps", "Maps", "◎", "/maps"),
    GoodTabDefinition("news", "News", "▤", "/news"),
    GoodTabDefinition("crime", "Crime Data", "▥", "/crime"),
    GoodTabDefinition("batman", "Batman Mode", "◆", "/batman/investigate"),
    GoodTabDefinition("thielbot", "ThielBot", "✦", "/thielbot"),
    GoodTabDefinition("bulletin", "Bulletin", "▦", "/bulletin"),
    GoodTabDefinition("tools", "Tools/Resources", "⚒", "/tools"),
    GoodTabDefinition("settings", "Settings", "⚙", "/settings"),
)
