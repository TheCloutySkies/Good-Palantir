package org.cloutyskies.goodpalantir.native

import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.zIndex

data class NativeScreenEntry(
    val key: String,
    val overlay: Boolean,
    val onBack: (() -> Unit)?,
    val content: @Composable () -> Unit,
)

/**
 * Hosts the native Compose screens above the Capacitor WebView.
 *
 * One full-screen base screen can be open at a time, with overlay screens
 * (Messenger, ThielBot) stacked above it. The WebView stays alive underneath
 * as the React store and network runtime, exactly as the iPhone keeps its
 * WKWebView behind GoodPhone's SwiftUI screens.
 */
object NativeScreenHost {
    private val entries = mutableStateListOf<NativeScreenEntry>()
    private var composeView: ComposeView? = null
    private var activity: ComponentActivity? = null
    private var mainHandler: android.os.Handler? = null

    fun attach(activity: ComponentActivity) {
        if (this.activity !== null && this.activity !== activity) {
            this.activity?.let { detach(it) }
        }
        this.activity = activity
        if (mainHandler == null) mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
        if (composeView != null) return
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val view = ComposeView(activity).apply {
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
        }
        view.setContent { NativeHostRoot() }
        root.addView(
            view,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        view.visibility = if (entries.isEmpty()) View.GONE else View.VISIBLE
        composeView = view
    }

    fun detach(activity: ComponentActivity) {
        if (this.activity !== activity) return
        composeView?.let { view -> (view.parent as? ViewGroup)?.removeView(view) }
        composeView = null
        this.activity = null
    }

    fun present(
        key: String,
        overlay: Boolean = false,
        onBack: (() -> Unit)? = null,
        content: @Composable () -> Unit,
    ) {
        runOnUi {
            val entry = NativeScreenEntry(key, overlay, onBack, content)
            if (overlay) {
                val index = entries.indexOfFirst { it.key == key }
                if (index >= 0) entries[index] = entry else entries.add(entry)
            } else {
                val overlays = entries.filter { it.overlay }
                entries.clear()
                entries.add(entry)
                entries.addAll(overlays)
            }
            composeView?.visibility = View.VISIBLE
        }
    }

    fun dismiss(key: String) {
        runOnUi {
            val index = entries.indexOfFirst { it.key == key }
            if (index >= 0) entries.removeAt(index)
            if (entries.isEmpty()) composeView?.visibility = View.GONE
        }
    }

    fun isPresented(key: String? = null): Boolean =
        if (key == null) entries.isNotEmpty() else entries.any { it.key == key }

    fun currentBaseKey(): String? = entries.firstOrNull { !it.overlay }?.key

    fun currentTopKey(): String? = entries.lastOrNull()?.key

    fun entriesSnapshot(): List<NativeScreenEntry> = entries.toList()

    fun minimize() {
        runOnUi { activity?.moveTaskToBack(true) }
    }

    fun runOnUi(block: () -> Unit) {
        val handler = mainHandler
        if (handler == null || android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            block()
            if (composeView == null && activity != null) attach(activity!!)
        } else {
            handler.post {
                block()
                if (composeView == null && activity != null) attach(activity!!)
            }
        }
    }
}

@Composable
private fun NativeHostRoot() {
    GoodTheme {
        Box(Modifier.fillMaxSize().background(GoodStyle.bg)) {
            NativeScreenHostRender()
        }
    }
}

@Composable
private fun NativeScreenHostRender() {
    val list = NativeScreenHost.entriesSnapshot()
    list.forEachIndexed { index, entry ->
        key(entry.key) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .zIndex(index.toFloat()),
            ) {
                entry.content()
            }
        }
    }
    val top = list.lastOrNull()
    BackHandler(enabled = list.isNotEmpty()) {
        top?.onBack?.invoke()
    }
}
