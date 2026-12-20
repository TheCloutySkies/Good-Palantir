package org.cloutyskies.goodpalantir.native

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Batman Mode's native plugin. Registered now so the JS host components can
 * reach it as the Compose screen lands in the Batman phase.
 */
@CapacitorPlugin(name = "BatmanNative")
class BatmanNativePlugin : Plugin() {
    @PluginMethod fun present(call: PluginCall) { call.resolve() }
    @PluginMethod fun update(call: PluginCall) { call.resolve() }
    @PluginMethod fun dismiss(call: PluginCall) { call.resolve() }
}
