import Capacitor
import Foundation
import SwiftUI
import UIKit

/// The native screens that replace the web ones on an iPhone: the dashboard,
/// Tools/Resources, Messenger and ThielBot. Each one takes its data from the
/// web stores and sends its actions back the same way.
@objc(GoodPhonePlugin)
public class GoodPhonePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GoodPhonePlugin"
    public let jsName = "GoodPhone"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "presentHome", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateHome", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissHome", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentTools", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateTools", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissTools", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentMessenger", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateMessenger", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissMessenger", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentThielBot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissThielBot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateThielBotContext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentBrowser", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPrefs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTheme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTextSize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "applyLayout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCustomizeSeen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "settingsResult", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentHandover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissHandover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentNews", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateNews", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissNews", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentBulletin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateBulletin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissBulletin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentSearch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateSearch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissSearch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentCrime", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateCrime", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissCrime", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentMaps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateMaps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateMapsWebcams", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateMapsAircraft", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissMaps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentForensics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissForensics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "routeReady", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAccent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getOfflineState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refreshOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMyArea", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPrewarmedCrime", returnType: CAPPluginReturnPromise),
    ]

    static weak var shared: GoodPhonePlugin?

    private var hosts: [String: UIViewController] = [:]
    private var thielBotEngine: ThielBotEngine?
    private var pendingRoute: [String: Any]?
    private var routeReady = false

    override public func load() {
        GoodPhonePlugin.shared = self
        routeReady = false
    }

    /// A shortcut or intent path waits for the web shell's listener, so a cold
    /// start never drops the screen it asked for.
    func queueRoute(_ payload: [String: Any]) {
        DispatchQueue.main.async {
            self.pendingRoute = payload
            self.flushRoute()
        }
    }

    private func flushRoute() {
        guard routeReady, let payload = pendingRoute else { return }
        pendingRoute = nil
        notifyListeners("routeAction", data: payload)
    }

    @objc func routeReady(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.routeReady = true
            self.flushRoute()
            NotificationCenter.default.post(name: .goodWebReady, object: nil)
            call.resolve()
        }
    }

    /// Every layout or look change reaches the web shell too, so the page and
    /// the phone app never disagree about the accent, theme or text size.
    func notifyLayoutChange() {
        let layout = GoodLayoutPrefs.shared.exportLayout()
        DispatchQueue.main.async {
            self.notifyListeners("layoutAction", data: ["layout": layout])
        }
    }

    /// Called when the first-run setup ends, so the web view underneath follows
    /// the look and layout the visitor just picked.
    func syncCustomizationToWeb() {
        let layout = GoodLayoutPrefs.shared.exportLayout()
        GoodThemeApplier.apply(theme: GoodLayoutPrefs.shared.theme)
        notifyListeners("layoutAction", data: ["layout": layout])
    }

    private var pendingDismissals: Set<UUID> = []
    private var closing: Set<ObjectIdentifier> = []

    /// Dismiss a screen and remember that it is still going away, so the next
    /// screen waits for it instead of being presented on its empty view.
    private func beginDismiss(_ controller: UIViewController) {
        let identity = ObjectIdentifier(controller)
        closing.insert(identity)
        let token = UUID()
        pendingDismissals.insert(token)
        controller.dismiss(animated: false) { [weak self] in
            DispatchQueue.main.async {
                _ = self?.pendingDismissals.remove(token)
                self?.closing.remove(identity)
            }
        }
        // UIKit does not call the completion when nothing was on screen; the
        // token clears itself so a later screen is never held up for long.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            _ = self?.pendingDismissals.remove(token)
            self?.closing.remove(identity)
        }
    }

    /// The top screen that is really in a window. A dismissed controller can
    /// stay in `presentedViewController` for a moment after its view leaves
    /// the window, and presenting on it fails silently.
    private func topPresenter(from presenter: UIViewController) -> UIViewController {
        var base = presenter
        while let next = base.presentedViewController,
              next.viewIfLoaded?.window != nil,
              !closing.contains(ObjectIdentifier(next)) {
            base = next
        }
        return base
    }

    private var screenController: UIHostingController<AnyView>?
    private var activeScreenKey: String?
    private let overlayKeys: Set<String> = ["messenger", "thielbot"]

    private func isScreen(_ key: String) -> Bool { !overlayKeys.contains(key) }

    private func topParent(of controller: UIViewController) -> UIViewController {
        var root = controller
        while let parent = root.parent { root = parent }
        return root
    }

    /// The SwiftUI root has to be back in its window before a full screen can
    /// cover it. While any modal is up, UIKit has taken it out of the window.
    private func rootReady(from presenter: UIViewController) -> Bool {
        if presenter.presentedViewController != nil { return false }
        let root = topParent(of: presenter)
        return root.viewIfLoaded?.window != nil
    }

    private func present<Content: View>(
        _ key: String,
        root: Content,
        call: CAPPluginCall,
        attempt: Int = 0
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController else {
                call.reject("There is no window to open this screen in.")
                return
            }
            if self.isScreen(key) {
                // Every screen lives in one container. Switching from one
                // screen to another swaps the content in place, so a screen
                // is never presented on a view that has just left the window.
                if let controller = self.screenController {
                    self.activeScreenKey = key
                    controller.rootView = AnyView(GoodThemeHost { root })
                    call.resolve()
                    return
                }
                // Wait for any modal (a closing screen, Batman Mode, a sheet)
                // to go and for the SwiftUI root to be back in the window.
                if (!self.pendingDismissals.isEmpty || !self.rootReady(from: presenter)) && attempt < 80 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                        self.present(key, root: root, call: call, attempt: attempt + 1)
                    }
                    return
                }
                let controller = UIHostingController(rootView: AnyView(GoodThemeHost { root }))
                controller.modalPresentationStyle = .fullScreen
                controller.modalTransitionStyle = .crossDissolve
                self.screenController = controller
                self.activeScreenKey = key
                presenter.present(controller, animated: false)
                call.resolve()
                return
            }

            // Overlays (Messenger, ThielBot) sit on top of the current screen.
            if !self.pendingDismissals.isEmpty && attempt < 80 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                    self.present(key, root: root, call: call, attempt: attempt + 1)
                }
                return
            }
            if let old = self.hosts.removeValue(forKey: key) {
                self.beginDismiss(old)
                if attempt < 80 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                        self.present(key, root: root, call: call, attempt: attempt + 1)
                    }
                    return
                }
            }
            let base = self.topPresenter(from: presenter)
            if base.viewIfLoaded?.window == nil && attempt < 80 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                    self.present(key, root: root, call: call, attempt: attempt + 1)
                }
                return
            }
            let themed = GoodThemeHost { root }
            let controller = UIHostingController(rootView: themed)
            controller.modalPresentationStyle = .fullScreen
            controller.modalTransitionStyle = .crossDissolve
            self.hosts[key] = controller
            base.present(controller, animated: false)
            call.resolve()
        }
    }

    private func dismiss(_ key: String, call: CAPPluginCall? = nil) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { call?.resolve(); return }
            if self.isScreen(key) {
                // A screen only closes the container when it is still the one
                // on the container. A late dismiss for the screen that was
                // just replaced leaves the new screen up.
                if self.activeScreenKey == key {
                    self.activeScreenKey = nil
                    if let controller = self.screenController {
                        self.screenController = nil
                        self.beginDismiss(controller)
                    }
                }
                call?.resolve()
                return
            }
            if let controller = self.hosts.removeValue(forKey: key) {
                self.beginDismiss(controller)
            }
            call?.resolve()
        }
    }

    @objc func presentHome(_ call: CAPPluginCall) {
        let store = GoodHomeStore.shared
        let next = GoodHomeData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in
            self?.notifyListeners("homeAction", data: action)
        }
        let root = GoodHomeRoot(store: store) { [weak self] in
            self?.dismiss("home")
        }
        present("home", root: root, call: call)
    }

    @objc func updateHome(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodHomeData.parse(raw)
            DispatchQueue.main.async { GoodHomeStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissHome(_ call: CAPPluginCall) {
        dismiss("home", call: call)
    }

    @objc func presentTools(_ call: CAPPluginCall) {
        let store = GoodToolsStore.shared
        let next = GoodToolsData.parse(
            tools: call.getArray("tools"),
            sections: call.getArray("sections"),
            secureDropRaw: call.getObject("secureDrop")
        )
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in
            self?.notifyListeners("toolsAction", data: action)
        }
        let root = GoodToolsRoot(store: store) { [weak self] in
            self?.notifyListeners("toolsAction", data: ["type": "close"])
            self?.dismiss("tools")
        }
        present("tools", root: root, call: call)
    }

    @objc func updateTools(_ call: CAPPluginCall) {
        let old = GoodToolsStore.shared.data
        var next = old
        if call.getArray("tools") != nil || call.getArray("sections") != nil {
            let tools: [Any] = call.getArray("tools")?.map { $0 as Any } ?? old.tools.map { $0.raw as Any }
            let sections: [Any] = call.getArray("sections")?.map { $0 as Any } ?? old.sections.map { $0.raw as Any }
            next = GoodToolsData.parse(tools: tools, sections: sections)
        }
        if let raw = call.getObject("secureDrop") {
            next.secureDrop = GoodSecureDropData.parse(raw)
        }
        DispatchQueue.main.async { GoodToolsStore.shared.data = next }
        call.resolve()
    }

    @objc func dismissTools(_ call: CAPPluginCall) {
        dismiss("tools", call: call)
    }

    @objc func getPrewarmedCrime(_ call: CAPPluginCall) {
        let url = GoodSetupPrewarm.cacheFile
        guard let data = try? Data(contentsOf: url),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["stats"] != nil || object["states"] != nil else {
            call.resolve([:])
            return
        }
        call.resolve(["data": object])
    }

    @objc func presentMessenger(_ call: CAPPluginCall) {
        let store = GoodMessengerStore.shared
        let next = GoodMessengerData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in
            self?.notifyListeners("messengerAction", data: action)
        }
        let root = GoodMessengerRoot(store: store) { [weak self] in
            self?.notifyListeners("messengerAction", data: ["type": "close"])
            self?.dismiss("messenger")
        }
        present("messenger", root: root, call: call)
    }

    @objc func updateMessenger(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            // Every push is the whole snapshot, so a removed row goes with it.
            let next = GoodMessengerData.parse(raw)
            DispatchQueue.main.async { GoodMessengerStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func presentThielBot(_ call: CAPPluginCall) {
        let apiBase = call.getString("apiBase") ?? ThielBotServerClient.fallbackBase
        let returnPath = call.getString("returnPath") ?? ""
        UserDefaults.standard.set(apiBase, forKey: "goodpalantir.apiBase")
        let client = gpJSONObject(call.getObject("client"))
        Task { @MainActor [weak self] in
            guard let self else { return }
            let engine = ThielBotEngine(apiBase: apiBase)
            if let client { engine.updateClientContext(client) }
            self.thielBotEngine = engine
            let initialQuestion = call.getString("initialQuestion") ?? ""
            let root = ThielBotRoot(engine: engine, initialQuestion: initialQuestion) { [weak self] in
                engine.stop()
                self?.notifyListeners("thielbotAction", data: ["type": "close", "returnPath": returnPath])
                self?.thielBotEngine = nil
                self?.dismiss("thielbot")
            }
            self.present("thielbot", root: root, call: call)
        }
    }

    @objc func dismissThielBot(_ call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            self?.thielBotEngine?.stop()
            self?.thielBotEngine = nil
        }
        dismiss("thielbot", call: call)
    }

    @objc func updateThielBotContext(_ call: CAPPluginCall) {
        if let client = gpJSONObject(call.getObject("client")) {
            DispatchQueue.main.async { self.thielBotEngine?.updateClientContext(client) }
        }
        call.resolve()
    }

    @objc func presentBrowser(_ call: CAPPluginCall) {
        let raw = call.getString("url") ?? ""
        let title = call.getString("title") ?? ""
        guard let url = URL(string: raw), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            call.reject("That link is not usable.")
            return
        }
        DispatchQueue.main.async {
            _ = GoodBrowserPresenter.shared.present(url: url, title: title)
            call.resolve()
        }
    }

    @objc func getPrefs(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(GoodLayoutPrefs.shared.exportLayout())
        }
    }

    @objc func setTheme(_ call: CAPPluginCall) {
        let theme = call.getString("theme") ?? "dark"
        DispatchQueue.main.async {
            GoodLayoutPrefs.shared.setTheme(theme)
            call.resolve()
        }
    }

    @objc func setTextSize(_ call: CAPPluginCall) {
        let size = call.getString("textSize") ?? "normal"
        DispatchQueue.main.async {
            GoodLayoutPrefs.shared.setTextSize(size)
            call.resolve()
        }
    }

    @objc func applyLayout(_ call: CAPPluginCall) {
        let raw = gpJSONObject(call.getObject("layout"))
        DispatchQueue.main.async {
            _ = GoodLayoutPrefs.shared.applyLayout(raw)
            call.resolve(["layout": GoodLayoutPrefs.shared.exportLayout()])
        }
    }

    @objc func setAccent(_ call: CAPPluginCall) {
        let accent = call.getString("accent") ?? GoodAccent.defaultHex
        DispatchQueue.main.async {
            GoodLayoutPrefs.shared.setAccent(accent)
            call.resolve(["accent": GoodLayoutPrefs.shared.accent])
        }
    }

    @MainActor private func offlinePayload() -> [String: Any] {
        let store = GoodOfflineStore.shared
        var out: [String: Any] = [
            "areas": store.areas.map { area -> [String: Any] in
                [
                    "id": area.id, "name": area.name, "lat": area.lat, "lon": area.lon,
                    "radiusMiles": area.radiusMiles, "kinds": area.kinds,
                    "updatedAt": area.updatedAt * 1000, "sizeBytes": area.sizeBytes,
                    "counts": area.counts,
                ]
            },
            "alertsEnabled": store.alertsEnabled,
            "alerts": store.localAlerts.prefix(60).map { item -> [String: Any] in
                [
                    "id": item.id, "kind": item.kind, "source": item.source, "title": item.title,
                    "detail": item.detail, "link": item.link, "timeMs": item.timeMs ?? 0,
                    "lat": item.lat ?? 0, "lon": item.lon ?? 0,
                    "distanceMiles": item.distanceMiles ?? 0,
                ]
            },
            "news": store.localNews.prefix(60).map { item -> [String: Any] in
                [
                    "id": item.id, "source": item.source, "title": item.title,
                    "url": item.link, "snippet": item.detail,
                    "publishedAt": item.timeMs.map { ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: $0 / 1000)) } ?? "",
                ]
            },
            "place": store.localPlace,
            "updatedAt": (store.localUpdatedAt?.timeIntervalSince1970 ?? 0) * 1000,
            "message": store.message,
            "error": store.error,
        ]
        if let area = store.myArea {
            out["myArea"] = [
                "name": area.name, "lat": area.lat, "lon": area.lon,
                "radiusMiles": area.radiusMiles, "updatedAt": area.updatedAt * 1000,
            ]
        }
        return out
    }

    @objc func getOfflineState(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(self.offlinePayload())
        }
    }

    @objc func refreshOffline(_ call: CAPPluginCall) {
        Task { @MainActor in
            _ = await GoodOfflineStore.shared.refreshLocalAlerts(notify: false)
            await GoodOfflineStore.shared.refreshDueAreas()
            call.resolve(self.offlinePayload())
        }
    }

    @objc func setMyArea(_ call: CAPPluginCall) {
        let lat = call.getDouble("lat") ?? 0
        let lon = call.getDouble("lon") ?? 0
        let radius = call.getDouble("radiusMiles") ?? 25
        let name = call.getString("name") ?? "My area"
        Task { @MainActor in
            GoodOfflineStore.shared.setMyArea(name: name, lat: lat, lon: lon, radiusMiles: radius)
            call.resolve(self.offlinePayload())
        }
    }

    @objc func setCustomizeSeen(_ call: CAPPluginCall) {
        let seen = call.getBool("seen", true)
        DispatchQueue.main.async {
            if seen { GoodLayoutPrefs.shared.markCustomizeSeen() } else { GoodLayoutPrefs.shared.replayCustomize() }
            call.resolve()
        }
    }

    @objc func presentSettings(_ call: CAPPluginCall) {
        let store = GoodAccountStore.shared
        let next = GoodAccountData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in
            self?.notifyListeners("accountAction", data: action)
        }
        let root = GoodSettingsRoot(store: store) { [weak self] in
            self?.notifyListeners("accountAction", data: ["type": "close"])
            self?.dismiss("settings")
        }
        present("settings", root: root, call: call)
    }

    @objc func updateSettings(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodAccountData.parse(raw)
            DispatchQueue.main.async { GoodAccountStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissSettings(_ call: CAPPluginCall) {
        dismiss("settings", call: call)
    }

    @objc func presentHandover(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "HANDOVER.MD"
        let text = call.getString("text") ?? ""
        let blocks = GoodMarkdownBlock.parse(call.getArray("blocks")?.map { $0 as Any } ?? [])
        let root = GoodHandoverRoot(title: title, text: text, blocks: blocks) { [weak self] in
            self?.notifyListeners("handoverAction", data: ["type": "close"])
            self?.dismiss("handover")
        }
        present("handover", root: root, call: call)
    }

    @objc func dismissHandover(_ call: CAPPluginCall) {
        dismiss("handover", call: call)
    }

    @objc func presentNews(_ call: CAPPluginCall) {
        let store = GoodNewsStore.shared
        let next = GoodNewsData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("newsAction", data: action) }
        present("news", root: GoodNewsRoot(store: store), call: call)
    }

    @objc func updateNews(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodNewsData.parse(raw)
            DispatchQueue.main.async { GoodNewsStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissNews(_ call: CAPPluginCall) { dismiss("news", call: call) }

    @objc func presentBulletin(_ call: CAPPluginCall) {
        let store = GoodBulletinStore.shared
        let next = GoodBulletinData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("bulletinAction", data: action) }
        present("bulletin", root: GoodBulletinRoot(store: store), call: call)
    }

    @objc func updateBulletin(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodBulletinData.parse(raw)
            DispatchQueue.main.async { GoodBulletinStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissBulletin(_ call: CAPPluginCall) { dismiss("bulletin", call: call) }

    @objc func presentSearch(_ call: CAPPluginCall) {
        let store = GoodSearchStore.shared
        let next = GoodSearchData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("searchAction", data: action) }
        present("search", root: GoodSearchRoot(store: store), call: call)
    }

    @objc func updateSearch(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodSearchData.parse(raw)
            DispatchQueue.main.async { GoodSearchStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissSearch(_ call: CAPPluginCall) { dismiss("search", call: call) }

    @objc func presentCrime(_ call: CAPPluginCall) {
        let store = GoodCrimeStore.shared
        let next = GoodCrimeData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("crimeAction", data: action) }
        present("crime", root: GoodCrimeRoot(store: store), call: call)
    }

    @objc func updateCrime(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodCrimeData.parse(raw)
            DispatchQueue.main.async { GoodCrimeStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func dismissCrime(_ call: CAPPluginCall) { dismiss("crime", call: call) }

    @objc func presentMaps(_ call: CAPPluginCall) {
        let store = GoodMapsStore.shared
        let next = GoodMapsData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("mapsAction", data: action) }
        present("maps", root: GoodMapsRoot(store: store), call: call)
    }

    @objc func updateMaps(_ call: CAPPluginCall) {
        if let raw = call.getObject("data") {
            let next = GoodMapsData.parse(raw)
            DispatchQueue.main.async { GoodMapsStore.shared.data = next }
        }
        call.resolve()
    }

    @objc func updateMapsWebcams(_ call: CAPPluginCall) {
        let raw = call.getObject("data") ?? [:]
        DispatchQueue.main.async {
            GoodMapsStore.shared.applyWebcams(raw)
            call.resolve()
        }
    }

    @objc func updateMapsAircraft(_ call: CAPPluginCall) {
        let raw = call.getObject("data") ?? [:]
        DispatchQueue.main.async {
            GoodMapsStore.shared.applyAircraft(raw)
            call.resolve()
        }
    }

    @objc func dismissMaps(_ call: CAPPluginCall) { dismiss("maps", call: call) }

    @objc func presentForensics(_ call: CAPPluginCall) {
        let store = GoodForensicsStore.shared
        let next = GoodForensicsData.parse(call.getObject("data"))
        DispatchQueue.main.async { store.data = next }
        store.onAction = { [weak self] action in self?.notifyListeners("forensicsAction", data: action) }
        let root = GoodForensicsRoot(store: store) { [weak self] in
            self?.notifyListeners("forensicsAction", data: ["type": "close"])
            self?.dismiss("forensics")
        }
        present("forensics", root: root, call: call)
    }

    @objc func dismissForensics(_ call: CAPPluginCall) { dismiss("forensics", call: call) }

    @objc func settingsResult(_ call: CAPPluginCall) {
        let ok = call.getBool("ok", false)
        let error = call.getString("error") ?? ""
        let message = call.getString("message") ?? ""
        DispatchQueue.main.async {
            GoodAccountStore.shared.applyResult(ok: ok, error: error, message: message)
        }
        call.resolve()
    }
}

func gpString(_ value: Any?) -> String {
    if let text = value as? String { return text }
    if let number = value as? NSNumber { return number.stringValue }
    return ""
}

func gpDouble(_ value: Any?) -> Double? {
    if let number = value as? NSNumber { return number.doubleValue }
    if let double = value as? Double { return double }
    if let int = value as? Int { return Double(int) }
    if let text = value as? String { return Double(text) }
    return nil
}

func gpBool(_ value: Any?) -> Bool {
    if let bool = value as? Bool { return bool }
    if let number = value as? NSNumber { return number.boolValue }
    return false
}

func gpJSONObject(_ value: Any?) -> [String: Any]? {
    guard let value else { return nil }
    if let dict = value as? [String: Any] { return dict }
    // Capacitor 9 hands arrays and objects over as `[String: JSValue]` /
    // `[JSValue]`. A value-typed cast to `[String: Any]` fails invariance, so
    // the boxed dictionary is unwrapped key by key.
    if let dict = value as? [String: JSValue] {
        var out: [String: Any] = [:]
        for (key, item) in dict { out[key] = item }
        return out
    }
    if let dict = value as? NSDictionary {
        var out: [String: Any] = [:]
        for (key, item) in dict {
            if let name = key as? String { out[name] = item }
        }
        return out
    }
    guard JSONSerialization.isValidJSONObject(value) else { return nil }
    guard let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

/// Every element of a bridge array as a plain dictionary, whether it arrived
/// as `[String: Any]`, `[String: JSValue]` or `NSDictionary`.
func gpDictionaryArray(_ raw: [Any]?) -> [[String: Any]] {
    guard let raw else { return [] }
    return raw.compactMap { item in
        if let dict = item as? [String: Any] { return dict }
        if let dict = item as? [String: JSValue] {
            var out: [String: Any] = [:]
            for (key, value) in dict { out[key] = value }
            return out
        }
        return gpJSONObject(item)
    }
}

func gpDateText(_ ms: Double?) -> String {
    guard let ms, ms > 0 else { return "" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    let minutes = Int(Date().timeIntervalSince(date) / 60)
    if minutes < 1 { return "now" }
    if minutes < 60 { return "\(minutes)m" }
    if minutes < 1440 { return "\(minutes / 60)h" }
    return date.formatted(.dateTime.month(.abbreviated).day())
}

struct GoodHeadline: Identifiable, Equatable {
    let id: String
    let title: String
    let source: String
    let url: String
    let timeMs: Double?

    static func parse(_ raw: [Any]) -> [GoodHeadline] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            return GoodHeadline(
                id: gpString(dict["id"]).isEmpty ? "headline-\(index)" : gpString(dict["id"]),
                title: title,
                source: gpString(dict["source"]),
                url: gpString(dict["url"]),
                timeMs: gpDouble(dict["timeMs"])
            )
        }
    }
}

struct GoodHazard: Identifiable, Equatable {
    let id: String
    let title: String
    let magnitude: String
    let timeMs: Double?

    static func parse(_ raw: [Any]) -> [GoodHazard] {
        (raw as? [[String: Any]] ?? []).prefix(8).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"])
            guard !title.isEmpty else { return nil }
            let mag = gpDouble(dict["magnitude"])
            return GoodHazard(
                id: gpString(dict["id"]).isEmpty ? "hazard-\(index)" : gpString(dict["id"]),
                title: title,
                magnitude: mag.map { String(format: "M %.1f", $0) } ?? "",
                timeMs: gpDouble(dict["timeMs"])
            )
        }
    }
}

struct GoodWebSource: Identifiable, Equatable {
    let id: String
    let title: String
    let source: String
    let url: String
    let snippet: String

    static func parse(_ raw: [Any]) -> [GoodWebSource] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            return GoodWebSource(
                id: gpString(dict["id"]).isEmpty ? "web-\(index)" : gpString(dict["id"]),
                title: title,
                source: gpString(dict["source"]),
                url: gpString(dict["url"]),
                snippet: gpString(dict["snippet"])
            )
        }
    }
}

struct GoodDoomsdayClock: Equatable {
    let secondsToMidnight: Int
    let setDateText: String
    let setDate: String
    let nextAnnouncementText: String
    let source: String
    let sourceUrl: String

    static func parse(_ raw: [String: Any]?) -> GoodDoomsdayClock? {
        guard let raw, let seconds = gpDouble(raw["secondsToMidnight"]), seconds > 0 else { return nil }
        return GoodDoomsdayClock(
            secondsToMidnight: Int(seconds),
            setDateText: gpString(raw["setDateText"]),
            setDate: gpString(raw["setDate"]),
            nextAnnouncementText: gpString(raw["nextAnnouncementText"]),
            source: gpString(raw["source"]).isEmpty ? "Bulletin of the Atomic Scientists" : gpString(raw["source"]),
            sourceUrl: gpString(raw["sourceUrl"]).isEmpty ? "https://thebulletin.org/doomsday-clock/" : gpString(raw["sourceUrl"])
        )
    }
}

struct GoodEconomyIndicator: Identifiable, Equatable {
    let id: String
    let label: String
    let display: String
    let date: String

    static func parse(_ raw: [Any]) -> [GoodEconomyIndicator] {
        (raw as? [[String: Any]] ?? []).compactMap { dict in
            let label = gpString(dict["label"]).isEmpty ? gpString(dict["id"]) : gpString(dict["label"])
            let display = gpString(dict["display"])
            guard !label.isEmpty, !display.isEmpty else { return nil }
            return GoodEconomyIndicator(
                id: gpString(dict["id"]).isEmpty ? label : gpString(dict["id"]),
                label: label,
                display: display,
                date: gpString(dict["date"])
            )
        }
    }
}

struct GoodEconomy: Equatable {
    let indicators: [GoodEconomyIndicator]
    let source: String
    let sourceUrl: String
    let updatedAt: String

    static func parse(_ raw: [String: Any]?) -> GoodEconomy? {
        guard let raw, gpBool(raw["ok"]) else { return nil }
        let rows = GoodEconomyIndicator.parse(raw["indicators"] as? [Any] ?? [])
        guard !rows.isEmpty else { return nil }
        return GoodEconomy(
            indicators: rows,
            source: gpString(raw["source"]).isEmpty ? "FRED" : gpString(raw["source"]),
            sourceUrl: gpString(raw["sourceUrl"]).isEmpty ? "https://fred.stlouisfed.org/" : gpString(raw["sourceUrl"]),
            updatedAt: gpString(raw["updatedAt"])
        )
    }
}

struct GoodMarketQuote: Identifiable, Equatable {
    let id: String
    let symbol: String
    let price: String
    let change: String
    let positive: Bool

    static func parse(_ raw: [Any]) -> [GoodMarketQuote] {
        (raw as? [[String: Any]] ?? []).prefix(5).compactMap { dict in
            let symbol = gpString(dict["symbol"])
            let price = gpString(dict["price"])
            guard !symbol.isEmpty, !price.isEmpty else { return nil }
            let change = gpString(dict["change"])
            let value = gpDouble(dict["changePercent"]) ?? 0
            return GoodMarketQuote(
                id: symbol,
                symbol: symbol,
                price: price,
                change: change,
                positive: value >= 0
            )
        }
    }
}

struct GoodGasSummary: Equatable {
    let national: String
    let weekEnding: String

    static func parse(_ raw: [String: Any]?) -> GoodGasSummary? {
        guard let raw, let national = gpDouble(raw["national"]), national > 0 else { return nil }
        return GoodGasSummary(
            national: String(format: "$%.2f", national),
            weekEnding: gpString(raw["weekEnding"])
        )
    }
}

struct GoodThreatHighlight: Identifiable, Equatable {
    let id: String
    let title: String
    let summary: String
    let source: String
    let url: String
    let riskScore: Double
    let place: String
    let why: String

    static func parse(_ raw: [Any]?) -> [GoodThreatHighlight] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"])
            guard !title.isEmpty else { return nil }
            return GoodThreatHighlight(
                id: gpString(dict["id"]).isEmpty ? "highlight-\(index)" : gpString(dict["id"]),
                title: title,
                summary: gpString(dict["summary"]),
                source: gpString(dict["source"]),
                url: gpString(dict["url"]).isEmpty ? gpString(dict["link"]) : gpString(dict["url"]),
                riskScore: gpDouble(dict["risk_score"]) ?? 0,
                place: gpString(dict["place"]),
                why: gpString(dict["why"])
            )
        }
    }
}

struct GoodHomeData: Equatable {
    let threatLevel: String
    let threatNarrative: String
    let threatMeta: String
    let threatHighlights: [GoodThreatHighlight]
    let threatMethod: String
    let webSources: [GoodWebSource]
    let doomsdayClock: GoodDoomsdayClock?
    let economy: GoodEconomy?
    let markets: [GoodMarketQuote]
    let gas: GoodGasSummary?
    let headlines: [GoodHeadline]
    let hazards: [GoodHazard]
    let cases: Int
    let saved: Int
    let unread: Int
    let updatedMs: Double?
    let state: String

    static let empty = GoodHomeData(
        threatLevel: "",
        threatNarrative: "",
        threatMeta: "",
        threatHighlights: [],
        threatMethod: "",
        webSources: [],
        doomsdayClock: nil,
        economy: nil,
        markets: [],
        gas: nil,
        headlines: [],
        hazards: [],
        cases: 0,
        saved: 0,
        unread: 0,
        updatedMs: nil,
        state: "seed"
    )

    static func parse(_ raw: [String: Any]?) -> GoodHomeData {
        guard let raw else { return .empty }
        let threat = raw["threat"] as? [String: Any] ?? [:]
        let counts = raw["counts"] as? [String: Any] ?? [:]
        let average = gpDouble(threat["average"])
        let highRisk = gpDouble(threat["highRisk"])
        let parts = [
            average.map { String(format: "%.1f/5 average", $0) },
            highRisk.map { "\(Int($0)) high risk" },
        ].compactMap { $0 }
        return GoodHomeData(
            threatLevel: gpString(threat["level"]),
            threatNarrative: gpString(threat["narrative"]),
            threatMeta: parts.joined(separator: " · "),
            threatHighlights: GoodThreatHighlight.parse(threat["highlights"] as? [Any] ?? []),
            threatMethod: gpString(threat["method"]),
            webSources: GoodWebSource.parse(threat["webSources"] as? [Any] ?? []),
            doomsdayClock: GoodDoomsdayClock.parse(raw["doomsdayClock"] as? [String: Any]),
            economy: GoodEconomy.parse(raw["economy"] as? [String: Any]),
            markets: GoodMarketQuote.parse(raw["markets"] as? [Any] ?? []),
            gas: GoodGasSummary.parse(raw["gas"] as? [String: Any]),
            headlines: GoodHeadline.parse(raw["headlines"] as? [Any] ?? []),
            hazards: GoodHazard.parse(raw["hazards"] as? [Any] ?? []),
            cases: Int(gpDouble(counts["cases"]) ?? 0),
            saved: Int(gpDouble(counts["saved"]) ?? 0),
            unread: Int(gpDouble(counts["unread"]) ?? 0),
            updatedMs: gpDouble(raw["updatedMs"]),
            state: gpString(raw["state"])
        )
    }
}

final class GoodHomeStore: ObservableObject {
    static let shared = GoodHomeStore()
    @Published var data: GoodHomeData = .empty
    var onAction: (([String: Any]) -> Void)?
    func send(_ action: [String: Any]) { onAction?(action) }
}

struct GoodTool: Identifiable {
    let id: String
    let title: String
    let desc: String
    let embedUrl: String
    let apiDocsUrl: String
    let isForensics: Bool
    let raw: [String: Any]

    var payload: [String: Any] {
        [
            "id": id,
            "title": title,
            "desc": desc,
            "embedUrl": embedUrl,
            "apiDocsUrl": apiDocsUrl,
            "native": isForensics ? "forensics" : NSNull(),
        ]
    }
}

struct GoodLink: Identifiable, Equatable {
    let id: String
    let name: String
    let url: String
    let desc: String
    let embed: Bool
}

struct GoodSection: Identifiable {
    let id: String
    let title: String
    let links: [GoodLink]
    let raw: [String: Any]

    var payload: [String: Any] {
        [
            "id": id,
            "title": title,
            "items": links.map { ["name": $0.name, "url": $0.url, "desc": $0.desc, "embed": $0.embed] },
        ]
    }
}

struct GoodSecureDropData: Equatable {
    var signedIn = false
    var canUpload = false
    var message = ""
    var link = ""
    var error = ""
    var busy = false

    static func parse(_ raw: [String: Any]?) -> GoodSecureDropData {
        guard let raw else { return GoodSecureDropData() }
        return GoodSecureDropData(
            signedIn: gpBool(raw["signedIn"]),
            canUpload: raw["canUpload"] == nil ? gpBool(raw["signedIn"]) : gpBool(raw["canUpload"]),
            message: gpString(raw["message"]),
            link: gpString(raw["link"]),
            error: gpString(raw["error"]),
            busy: gpBool(raw["busy"])
        )
    }
}

struct GoodToolsData {
    let tools: [GoodTool]
    let sections: [GoodSection]
    var secureDrop = GoodSecureDropData()

    static let empty = GoodToolsData(tools: [], sections: [])

    static func parse(tools toolRaw: [Any]?, sections sectionRaw: [Any]?, secureDropRaw: [String: Any]? = nil) -> GoodToolsData {
        let tools = gpDictionaryArray(toolRaw).enumerated().compactMap { index, dict -> GoodTool? in
            let title = gpString(dict["title"])
            guard !title.isEmpty else { return nil }
            let id = gpString(dict["id"]).isEmpty ? "tool-\(index)" : gpString(dict["id"])
            return GoodTool(
                id: id,
                title: title,
                desc: gpString(dict["desc"]),
                embedUrl: gpString(dict["embedUrl"]),
                apiDocsUrl: gpString(dict["apiDocsUrl"]),
                isForensics: gpString(dict["native"]) == "forensics",
                raw: dict
            )
        }
        let sections = gpDictionaryArray(sectionRaw).enumerated().compactMap { index, dict -> GoodSection? in
            let title = gpString(dict["title"])
            let items = gpDictionaryArray(dict["items"] as? [Any]).enumerated().map { itemIndex, item in
                GoodLink(
                    id: "\(index)-\(itemIndex)",
                    name: gpString(item["name"]),
                    url: gpString(item["url"]),
                    desc: gpString(item["desc"]),
                    embed: gpBool(item["embed"])
                )
            }
            guard !title.isEmpty, !items.isEmpty else { return nil }
            let id = gpString(dict["id"]).isEmpty ? "section-\(index)" : gpString(dict["id"])
            return GoodSection(id: id, title: title, links: items, raw: dict)
        }
        var data = GoodToolsData(tools: tools, sections: sections)
        data.secureDrop = GoodSecureDropData.parse(secureDropRaw)
        return data
    }
}

final class GoodToolsStore: ObservableObject {
    static let shared = GoodToolsStore()
    @Published var data: GoodToolsData = .empty
    var onAction: (([String: Any]) -> Void)?
    func send(_ action: [String: Any]) { onAction?(action) }
}

struct GoodPerson: Identifiable, Equatable {
    let id: String
    let displayName: String
    let emoji: String
    let handle: String
    var presence: String = "offline"
    var tagline: String = ""
    var bio: String = ""
    var photoURL: String = ""

    var payload: [String: Any] {
        ["uid": id, "displayName": displayName, "emoji": emoji, "handle": handle, "photoURL": photoURL]
    }

    static func parse(_ dict: [String: Any]) -> GoodPerson? {
        let uid = gpString(dict["uid"]).isEmpty ? gpString(dict["id"]) : gpString(dict["uid"])
        guard !uid.isEmpty else { return nil }
        let handle = gpString(dict["handle"])
        let rawName = gpString(dict["displayName"])
        let name = rawName.isEmpty || rawName.lowercased() == "anonymous" ? (handle.isEmpty ? "Member" : handle) : rawName
        return GoodPerson(
            id: uid,
            displayName: name,
            emoji: gpString(dict["emoji"]).isEmpty ? "◈" : gpString(dict["emoji"]),
            handle: handle,
            presence: gpString(dict["presence"]).isEmpty ? "offline" : gpString(dict["presence"]),
            tagline: gpString(dict["bulletinTagline"]).isEmpty ? gpString(dict["tagline"]) : gpString(dict["bulletinTagline"]),
            bio: gpString(dict["bio"]),
            photoURL: gpString(dict["photoURL"])
        )
    }
}

struct GoodConversation: Identifiable, Equatable {
    let id: String
    let name: String
    let emoji: String
    let handle: String
    let presence: String
    let tagline: String
    let lastBody: String
    let updatedMs: Double?
    let unread: Int
    let kind: String
    let description: String
    let publicRoom: Bool
    let memberCount: Int
    let request: Bool
    let members: [GoodPerson]
    let lastSender: String
    let readAtMs: [String: Double]
    let createdBy: String
    let joined: Bool
    let archived: Bool
    let disappearMs: Double

    var isGroup: Bool { kind == "group" }
    var isRoom: Bool { kind == "room" }
    var isDirect: Bool { kind == "dm" }

    static func parse(_ raw: [Any], myUid: String) -> [GoodConversation] {
        (raw as? [[String: Any]] ?? []).compactMap { dict in
            let id = gpString(dict["id"])
            guard !id.isEmpty else { return nil }
            let kindRaw = gpString(dict["kind"])
            let memberRows = (dict["members"] as? [String: Any] ?? [:])
            let memberUids = (dict["memberUids"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
            let others: [GoodPerson] = (memberRows.keys.sorted()).compactMap { uid in
                guard uid != myUid else { return nil }
                let row = memberRows[uid] as? [String: Any] ?? [:]
                // Pass unwrapped strings: an Any? inside [String: Any] fails the
                // string cast and turned every member into Anonymous.
                let person = GoodPerson.parse([
                    "uid": uid,
                    "displayName": gpString(row["displayName"]),
                    "emoji": gpString(row["emoji"]),
                    "handle": gpString(row["handle"]),
                    "presence": gpString(row["presence"]),
                    "bulletinTagline": gpString(row["bulletinTagline"]),
                    "bio": gpString(row["bio"]),
                    "photoURL": gpString(row["photoURL"]),
                ])
                return person
            }
            let firstOther = others.first
            let name = gpString(dict["name"])
            let dmHandleFallback = firstOther?.handle ?? ""
            let dmName = firstOther?.displayName ?? (dmHandleFallback.isEmpty ? "Member" : dmHandleFallback)
            let kind = kindRaw.isEmpty ? "dm" : kindRaw
            let requestMap = dict["requests"] as? [String: Any] ?? [:]
            let readMap = dict["readAtMs"] as? [String: Any] ?? [:]
            var readAt: [String: Double] = [:]
            for (uid, value) in readMap {
                if let ms = gpDouble(value) { readAt[uid] = ms }
            }
            let requests = gpBool(requestMap[myUid])
            let publicRoom = gpBool(dict["public"]) || gpString(dict["visibility"]) == "public"
            let title = kind == "dm" ? dmName : (name.isEmpty ? "Chat" : name)
            return GoodConversation(
                id: id,
                name: title,
                emoji: kind == "dm" ? (firstOther?.emoji ?? "◈") : (gpString(dict["emoji"]).isEmpty ? (kind == "room" ? "🌐" : "👥") : gpString(dict["emoji"])),
                handle: kind == "dm" ? (firstOther?.handle ?? "") : "",
                presence: gpString(dict["presence"]).isEmpty ? "offline" : gpString(dict["presence"]),
                tagline: kind == "dm" ? (firstOther?.tagline ?? "") : "",
                lastBody: gpString(dict["lastBody"]),
                updatedMs: gpDouble(dict["updatedAtMs"]),
                unread: {
                    if let map = dict["unread"] as? [String: Any] { return Int(gpDouble(map[myUid]) ?? 0) }
                    return Int(gpDouble(dict["unread"]) ?? 0)
                }(),
                kind: kind,
                description: gpString(dict["description"]),
                publicRoom: publicRoom,
                memberCount: max(memberUids.count, others.count + 1),
                request: requests,
                members: others,
                lastSender: gpString(dict["lastSender"]),
                readAtMs: readAt,
                createdBy: gpString(dict["createdBy"]),
                joined: gpBool(dict["joined"]) || (!gpBool(dict["public"]) && gpString(dict["visibility"]) != "public"),
                archived: gpBool(dict["archived"]),
                disappearMs: gpDouble(dict["disappearMs"]) ?? 0
            )
        }
    }
}

struct GoodReaction: Identifiable, Equatable {
    let emoji: String
    let count: Int
    let mine: Bool
    var id: String { emoji }
}

struct GoodMessage: Identifiable, Equatable {
    let id: String
    let conversationId: String
    let body: String
    let mine: Bool
    let createdMs: Double?
    let mediaUrl: String?
    let mediaPath: String?
    let itemTitle: String
    let senderId: String
    let senderName: String
    let senderEmoji: String
    let mediaKind: String
    let mediaName: String
    let mediaDurationMs: Double?
    let mediaSize: Double?
    let reactions: [GoodReaction]

    var hasMedia: Bool { mediaKind == "image" || mediaKind == "file" || mediaKind == "voice" }

    static func parse(_ raw: [Any], myUid: String) -> [GoodMessage] {
        (raw as? [[String: Any]] ?? []).compactMap { dict in
            let id = gpString(dict["id"])
            guard !id.isEmpty else { return nil }
            let media = dict["media"] as? [String: Any] ?? [:]
            let fromUid = gpString(dict["fromUid"])
            let reactionMap = dict["reactions"] as? [String: Any] ?? [:]
            var reactions: [GoodReaction] = []
            for (emoji, value) in reactionMap {
                let uids = (value as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
                if uids.isEmpty { continue }
                reactions.append(GoodReaction(emoji: emoji, count: uids.count, mine: uids.contains(myUid)))
            }
            reactions.sort { $0.emoji < $1.emoji }
            return GoodMessage(
                id: id,
                conversationId: gpString(dict["conversationId"]),
                body: gpString(dict["body"]),
                mine: gpBool(dict["mine"]) || (gpString(dict["fromUid"]) == myUid),
                createdMs: gpDouble(dict["createdAtMs"]) ?? gpDouble(dict["createdMs"]),
                mediaUrl: gpString(media["url"]).isEmpty ? nil : gpString(media["url"]),
                mediaPath: gpString(media["path"]).isEmpty ? nil : gpString(media["path"]),
                itemTitle: gpString((dict["item"] as? [String: Any])?["title"]),
                senderId: fromUid,
                senderName: gpString(dict["senderName"]).isEmpty ? "Anonymous" : gpString(dict["senderName"]),
                senderEmoji: gpString(dict["senderEmoji"]).isEmpty ? "◈" : gpString(dict["senderEmoji"]),
                mediaKind: gpString(media["kind"]).isEmpty ? (gpString(media["url"]).isEmpty ? "" : "image") : gpString(media["kind"]),
                mediaName: gpString(media["name"]),
                mediaDurationMs: gpDouble(media["durationMs"]),
                mediaSize: gpDouble(media["size"]),
                reactions: reactions
            )
        }
    }
}

struct GoodUploadBudget: Equatable {
    var canUpload: Bool = true
    var paused: Bool = false
    var ownerOverride: Bool = false
    var message: String = ""

    static func parse(_ raw: [String: Any]?) -> GoodUploadBudget {
        guard let raw else { return GoodUploadBudget() }
        return GoodUploadBudget(
            canUpload: raw["canUpload"] == nil ? true : gpBool(raw["canUpload"]),
            paused: gpBool(raw["paused"]),
            ownerOverride: gpBool(raw["ownerOverride"]),
            message: gpString(raw["message"])
        )
    }
}

struct GoodMessengerData: Equatable {
    var meName: String = "You"
    var meEmoji: String = "◈"
    var meHandle: String = ""
    var meUid: String = ""
    var conversations: [GoodConversation] = []
    var messages: [GoodMessage] = []
    var people: [GoodPerson] = []
    var rooms: [GoodConversation] = []
    var activeId: String? = nil
    var error: String = ""
    var searching: Bool = false
    var typing: [String] = []
    var budget = GoodUploadBudget()

    static func parse(_ raw: [String: Any]?) -> GoodMessengerData {
        guard let raw else { return GoodMessengerData() }
        let me = raw["me"] as? [String: Any] ?? [:]
        let active = gpString(raw["activeId"])
        let myUid = gpString(me["uid"])
        let typingRows = (raw["typing"] as? [[String: Any]] ?? []).compactMap { row -> String? in
            let name = gpString(row["name"]).isEmpty ? "Someone" : gpString(row["name"])
            return name
        }
        let convos = GoodConversation.parse(raw["conversations"] as? [Any] ?? [], myUid: myUid)
        return GoodMessengerData(
            meName: gpString(me["displayName"]).isEmpty ? "You" : gpString(me["displayName"]),
            meEmoji: gpString(me["emoji"]).isEmpty ? "◈" : gpString(me["emoji"]),
            meHandle: gpString(me["handle"]),
            meUid: myUid,
            conversations: convos,
            messages: GoodMessage.parse(raw["messages"] as? [Any] ?? [], myUid: myUid),
            people: (raw["people"] as? [[String: Any]] ?? []).compactMap(GoodPerson.parse),
            rooms: GoodConversation.parse(raw["rooms"] as? [Any] ?? [], myUid: myUid),
            activeId: active.isEmpty ? nil : active,
            error: gpString(raw["error"]),
            searching: gpBool(raw["searching"]),
            typing: typingRows,
            budget: GoodUploadBudget.parse(raw["budget"] as? [String: Any])
        )
    }
}

final class GoodMessengerStore: ObservableObject {
    static let shared = GoodMessengerStore()
    @Published var data = GoodMessengerData()

    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }

}
