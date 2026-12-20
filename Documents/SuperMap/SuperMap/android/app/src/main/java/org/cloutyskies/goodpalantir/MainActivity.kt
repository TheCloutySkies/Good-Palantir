package org.cloutyskies.goodpalantir

import android.os.Bundle
import androidx.core.view.WindowCompat
import com.getcapacitor.BridgeActivity
import org.cloutyskies.goodpalantir.native.BatmanNativePlugin
import org.cloutyskies.goodpalantir.native.GoodPhonePlugin
import org.cloutyskies.goodpalantir.native.NativeScreenHost

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(GoodPhonePlugin::class.java)
        registerPlugin(BatmanNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        NativeScreenHost.attach(this)
    }

    override fun onDestroy() {
        NativeScreenHost.detach(this)
        super.onDestroy()
    }
}
