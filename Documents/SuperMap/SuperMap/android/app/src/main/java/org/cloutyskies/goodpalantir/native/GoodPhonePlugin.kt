package org.cloutyskies.goodpalantir.native

import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray
import org.json.JSONObject

/**
 * Sends native screen actions back to the matching React host component.
 *
 * The JS side registers `GoodPhone.addListener("<screen>Action", ...)`; the
 * event name and action shape match GoodPhonePlugin.swift exactly.
 */
object GoodPhoneEvents {
    private val main = Handler(Looper.getMainLooper())
    private var phone: GoodPhonePlugin? = null

    fun bind(plugin: GoodPhonePlugin) {
        phone = plugin
    }

    fun send(event: String, action: JSONObject) {
        val plugin = phone ?: return
        try {
            val data = JSObject.fromJSONObject(action)
            main.post { plugin.sendToWeb(event, data) }
        } catch (_: Exception) {
            // A malformed action is not worth crashing the screen for.
        }
    }

    fun phoneAction(event: String, action: JSONObject) = send(event, action)
}

@CapacitorPlugin(name = "GoodPhone")
class GoodPhonePlugin : Plugin() {
    override fun load() {
        GoodPrefs.init(getContext())
        GoodPhoneEvents.bind(this)
        GoodPrefs.onLayoutChanged = {
            NativeScreenHost.runOnUi {
                sendToWeb("layoutAction", JSObject().put("layout", GoodPrefs.exportLayout()))
            }
        }
    }

    fun sendToWeb(event: String, data: JSObject) {
        notifyListeners(event, data)
    }

    private fun closeTools() {
        GoodPhoneEvents.send("toolsAction", JSONObject().put("type", "close"))
        NativeScreenHost.dismiss("tools")
    }

    private fun closeHandover() {
        GoodPhoneEvents.send("handoverAction", JSONObject().put("type", "close"))
        NativeScreenHost.dismiss("handover")
    }

    private fun closeSearch() {
        GoodPhoneEvents.send("searchAction", JSONObject().put("type", "close"))
        NativeScreenHost.dismiss("search")
    }

    @PluginMethod
    fun presentHome(call: PluginCall) {
        val raw = call.getObject("data") as? JSONObject
        NativeScreenHost.runOnUi {
            HomeStore.data = parseHomeData(raw)
            NativeScreenHost.present(
                key = "home",
                overlay = false,
                onBack = { NativeScreenHost.minimize() },
            ) {
                HomeScreen { action -> GoodPhoneEvents.send("homeAction", action) }
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun updateHome(call: PluginCall) {
        val raw = call.getObject("data") as? JSONObject
        if (raw != null) {
            NativeScreenHost.runOnUi { HomeStore.data = parseHomeData(raw) }
        }
        call.resolve()
    }

    @PluginMethod
    fun dismissHome(call: PluginCall) {
        NativeScreenHost.dismiss("home")
        call.resolve()
    }

    @PluginMethod
    fun presentTools(call: PluginCall) {
        val tools = call.getArray("tools") as? JSONArray
        val sections = call.getArray("sections") as? JSONArray
        NativeScreenHost.runOnUi {
            ToolsStore.data = parseToolsData(tools, sections)
            NativeScreenHost.present(
                key = "tools",
                overlay = false,
                onBack = { closeTools() },
            ) {
                ToolsScreen(
                    onAction = { action -> GoodPhoneEvents.send("toolsAction", action) },
                    onClose = { closeTools() },
                )
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun updateTools(call: PluginCall) {
        val tools = call.getArray("tools") as? JSONArray
        val sections = call.getArray("sections") as? JSONArray
        if (tools != null || sections != null) {
            NativeScreenHost.runOnUi {
                val old = ToolsStore.data
                ToolsStore.data = if (tools != null && sections != null) {
                    parseToolsData(tools, sections)
                } else {
                    // Rare partial update: keep the side that was not sent.
                    val mergedTools = tools ?: JSONArray()
                    val mergedSections = sections ?: JSONArray()
                    if (tools != null) parseToolsData(mergedTools, JSONArray()).copy(sections = old.sections)
                    else parseToolsData(JSONArray(), mergedSections).copy(tools = old.tools)
                }
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun dismissTools(call: PluginCall) {
        NativeScreenHost.dismiss("tools")
        call.resolve()
    }

    @PluginMethod
    fun presentHandover(call: PluginCall) {
        val title = call.getString("title") ?: "HANDOVER.MD"
        val text = call.getString("text") ?: ""
        val blocks = call.getArray("blocks") as? JSONArray
        NativeScreenHost.runOnUi {
            HandoverStore.title = title
            HandoverStore.text = text
            HandoverStore.blocks = parseHandoverBlocks(blocks)
            NativeScreenHost.present(
                key = "handover",
                overlay = false,
                onBack = { closeHandover() },
            ) {
                HandoverScreen(onClose = { closeHandover() })
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun dismissHandover(call: PluginCall) {
        NativeScreenHost.dismiss("handover")
        call.resolve()
    }

    @PluginMethod
    fun presentBrowser(call: PluginCall) {
        val url = call.getString("url") ?: ""
        if (url.startsWith("http://") || url.startsWith("https://")) {
            NativeScreenHost.runOnUi {
                openExternal(getContext(), url)
                call.resolve()
            }
        } else {
            call.reject("That link is not usable.")
        }
    }

    @PluginMethod
    fun getPrefs(call: PluginCall) {
        call.resolve(GoodPrefs.exportLayout())
    }

    @PluginMethod
    fun setTheme(call: PluginCall) {
        val theme = call.getString("theme") ?: "dark"
        NativeScreenHost.runOnUi {
            GoodPrefs.setTheme(theme)
            call.resolve()
        }
    }

    @PluginMethod
    fun setTextSize(call: PluginCall) {
        val size = call.getString("textSize") ?: "normal"
        NativeScreenHost.runOnUi {
            GoodPrefs.setTextSize(size)
            call.resolve()
        }
    }

    @PluginMethod
    fun applyLayout(call: PluginCall) {
        val raw = call.getObject("layout") as? JSONObject
        NativeScreenHost.runOnUi {
            GoodPrefs.applyLayout(raw)
            call.resolve(JSObject().put("layout", GoodPrefs.exportLayout()))
        }
    }

    @PluginMethod
    fun setAccent(call: PluginCall) {
        val accent = call.getString("accent")
        NativeScreenHost.runOnUi {
            GoodPrefs.setAccent(accent)
            call.resolve(JSObject().put("accent", GoodPrefs.accent))
        }
    }

    @PluginMethod
    fun setCustomizeSeen(call: PluginCall) {
        val seen = call.getBoolean("seen") ?: true
        NativeScreenHost.runOnUi {
            GoodPrefs.markCustomizeSeen(seen)
            call.resolve()
        }
    }

    @PluginMethod
    fun routeReady(call: PluginCall) {
        call.resolve()
    }

    @PluginMethod
    fun presentSearch(call: PluginCall) {
        val raw = call.getObject("data") as? JSONObject
        NativeScreenHost.runOnUi {
            applySearch(raw)
            NativeScreenHost.present(
                key = "search",
                overlay = false,
                onBack = { closeSearch() },
            ) {
                SearchScreen(
                    onAction = { action -> GoodPhoneEvents.send("searchAction", action) },
                    onClose = { closeSearch() },
                )
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun updateSearch(call: PluginCall) {
        val raw = call.getObject("data") as? JSONObject
        if (raw != null) NativeScreenHost.runOnUi { applySearch(raw) }
        call.resolve()
    }

    private fun applySearch(raw: JSONObject?) {
        val parsed = parseSearchData(raw)
        SearchStore.query = parsed.query
        SearchStore.sections = parsed.sections
        SearchStore.records = parsed.records
        SearchStore.places = parsed.places
        SearchStore.state = parsed.state
    }

    @PluginMethod
    fun dismissSearch(call: PluginCall) {
        NativeScreenHost.dismiss("search")
        call.resolve()
    }

    // The remaining methods are registered now so JS host components written
    // for the later phases can call them safely while their Compose screens
    // are still on the web fallback.
    @PluginMethod fun presentThielBot(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissThielBot(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateThielBotContext(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentSettings(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateSettings(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissSettings(call: PluginCall) { call.resolve() }
    @PluginMethod fun settingsResult(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentNews(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateNews(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissNews(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentBulletin(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateBulletin(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissBulletin(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentCrime(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateCrime(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissCrime(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentMaps(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateMaps(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissMaps(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentForensics(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissForensics(call: PluginCall) { call.resolve() }
    @PluginMethod fun presentMessenger(call: PluginCall) { call.resolve() }
    @PluginMethod fun updateMessenger(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismissMessenger(call: PluginCall) { call.resolve() }
    @PluginMethod fun getOfflineState(call: PluginCall) {
        call.resolve(JSObject().put("areas", JSONArray()).put("alertsEnabled", false))
    }
    @PluginMethod fun refreshOffline(call: PluginCall) {
        call.resolve(JSObject().put("areas", JSONArray()).put("alertsEnabled", false))
    }
    @PluginMethod fun setMyArea(call: PluginCall) {
        call.resolve(JSObject().put("areas", JSONArray()).put("alertsEnabled", false))
    }
}
