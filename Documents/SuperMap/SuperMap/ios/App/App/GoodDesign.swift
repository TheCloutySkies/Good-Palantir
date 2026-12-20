import SwiftUI
import UIKit
import Combine

// MARK: - Layout and customization

struct GoodTabDefinition: Identifiable, Hashable {
    let id: String
    let title: String
    let symbol: String
    let path: String
    let pinned: Bool
}

enum GoodTabs {
    static let all: [GoodTabDefinition] = [
        GoodTabDefinition(id: "home", title: "Home", symbol: "house.fill", path: "/dashboard", pinned: false),
        GoodTabDefinition(id: "ppn", title: "PPN", symbol: "text.bubble.fill", path: "/ppn", pinned: false),
        GoodTabDefinition(id: "alerts", title: "Alerts", symbol: "bell.badge.fill", path: "/alerts", pinned: false),
        GoodTabDefinition(id: "profile", title: "Profile", symbol: "person.crop.circle.fill", path: "/profile", pinned: false),
        GoodTabDefinition(id: "maps", title: "Maps", symbol: "map.fill", path: "/maps", pinned: false),
        GoodTabDefinition(id: "news", title: "News", symbol: "newspaper.fill", path: "/news", pinned: false),
        GoodTabDefinition(id: "crime", title: "Crime Data", symbol: "chart.line.uptrend.xyaxis", path: "/crime", pinned: false),
        GoodTabDefinition(id: "batman", title: "Batman Mode", symbol: "shield.lefthalf.filled", path: "/batman/investigate", pinned: false),
        GoodTabDefinition(id: "thielbot", title: "ThielBot", symbol: "sparkles", path: "/thielbot", pinned: false),
        GoodTabDefinition(id: "tools", title: "Tools/Resources", symbol: "wrench.and.screwdriver.fill", path: "/tools", pinned: false),
        GoodTabDefinition(id: "settings", title: "Settings", symbol: "gearshape.fill", path: "/settings", pinned: false),
    ]
    /// The four side slots a new phone starts with. The center All Screens
    /// button is not one of these: it is always fixed.
    static let defaultSideTabs = ["home", "ppn", "alerts", "profile"]
    static let defaultOrder = all.map(\.id)
    static let optional = all
    static let maxTabs = 4

    /// Old installs called PPN "bulletin"; the door is the same one.
    static func migrate(_ id: String) -> String {
        id == "bulletin" ? "ppn" : id
    }

    static func tab(_ id: String) -> GoodTabDefinition? {
        let key = migrate(id)
        return all.first { $0.id == key }
    }

    static func tab(forPath path: String) -> GoodTabDefinition? {
        let clean = path.split(separator: "?").first.map(String.init) ?? path
        if clean == "/bulletin" { return all.first { $0.id == "ppn" } }
        return all.first { $0.path == clean || (clean == "/accounts" && $0.id == "settings") }
    }
}

enum GoodDashboardCard: String, CaseIterable, Identifiable {
    case threatSummary
    case quickActions
    case messages
    case counts
    case headlines
    case earthquakes
    case marketsEconomy

    var id: String { rawValue }

    var title: String {
        switch self {
        case .threatSummary: return "ThielBot's Threat Summary"
        case .quickActions: return "Quick actions"
        case .messages: return "Messages"
        case .counts: return "Counts"
        case .headlines: return "Headlines"
        case .earthquakes: return "Earthquakes"
        case .marketsEconomy: return "Markets & Economy"
        }
    }

    var symbol: String {
        switch self {
        case .threatSummary: return "waveform.path.ecg"
        case .quickActions: return "square.grid.2x2.fill"
        case .messages: return "bubble.left.and.bubble.right.fill"
        case .counts: return "chart.bar.fill"
        case .headlines: return "newspaper.fill"
        case .earthquakes: return "waveform.path"
        case .marketsEconomy: return "chart.line.uptrend.xyaxis"
        }
    }

    var summary: String {
        switch self {
        case .threatSummary: return "The shared threat summary, the Doomsday Clock and web sources"
        case .quickActions: return "Tools/Resources, ThielBot, Batman Mode and Settings"
        case .messages: return "Shows when you have unread messages"
        case .counts: return "Cases, saved items and unread"
        case .headlines: return "The latest GPN headlines"
        case .earthquakes: return "Recent earthquakes on the live feeds"
        case .marketsEconomy: return "Stocks, gas prices and key indicators"
        }
    }
}

/// What the phone remembers about its own look and layout. Everything is on
/// this phone first; an optional account copy can carry it across devices.
final class GoodLayoutPrefs: ObservableObject {
    static let shared = GoodLayoutPrefs()

    @Published private(set) var sideTabs: [String]
    @Published private(set) var appOrder: [String]
    @Published private(set) var hiddenApps: Set<String>
    @Published private(set) var cards: [String]
    @Published private(set) var hiddenCards: Set<String>
    @Published private(set) var theme: String
    @Published private(set) var textSize: String
    @Published private(set) var accent: String
    @Published private(set) var customizeSeen: Bool
    @Published private(set) var syncToAccount: Bool

    private let defaults = UserDefaults.standard
    private let tabsKey = "goodpalantir.native.tabs.v1"
    private let sideTabsKey = "goodpalantir.native.sideTabs.v1"
    private let appOrderKey = "goodpalantir.native.appOrder.v1"
    private let hiddenAppsKey = "goodpalantir.native.hiddenApps.v1"
    private let cardsKey = "goodpalantir.native.cards.v1"
    private let hiddenKey = "goodpalantir.native.hiddenCards.v1"
    private let themeKey = "goodpalantir.native.theme.v1"
    private let textSizeKey = "goodpalantir.native.textSize.v1"
    private let accentKey = GoodAccent.key
    private let seenKey = "goodpalantir.customize.seen.v1"
    private let syncKey = "goodpalantir.native.syncCustomization.v1"

    private init() {
        let legacyTabs = defaults.stringArray(forKey: tabsKey) ?? []
        let storedSide = defaults.stringArray(forKey: sideTabsKey)
        let storedCards = defaults.stringArray(forKey: cardsKey) ?? GoodDashboardCard.allCases.map(\.rawValue)
        let storedHidden = Set(defaults.stringArray(forKey: hiddenKey) ?? [])
        let storedTheme = defaults.string(forKey: themeKey) ?? "dark"
        let storedSize = defaults.string(forKey: textSizeKey) ?? "normal"
        let storedSeen = defaults.bool(forKey: seenKey)
        let storedSync = defaults.bool(forKey: syncKey)
        let cleanCards = Self.sanitizeCards(storedCards)
        // Migration from the old `tabs` list: keep the optional tabs the visitor
        // picked, map Bulletin to PPN, and fall back to the new defaults when
        // the old list was only the pinned Home + Settings pair.
        let migratedSide: [String]
        if let storedSide {
            migratedSide = storedSide
        } else {
            let mapped = legacyTabs.map { GoodTabs.migrate($0) }
            let extras = mapped.filter { !["home", "settings"].contains($0) }
            migratedSide = extras.isEmpty ? GoodTabs.defaultSideTabs : (["home"] + extras)
        }
        let cleanSide = Self.sanitizeSideTabs(migratedSide)
        let cleanOrder = Self.sanitizeAppOrder(defaults.stringArray(forKey: appOrderKey) ?? GoodTabs.defaultOrder)
        let storedHiddenApps = Set(defaults.stringArray(forKey: hiddenAppsKey) ?? [])
        sideTabs = cleanSide
        appOrder = cleanOrder
        hiddenApps = Self.sanitizeHiddenApps(storedHiddenApps, order: cleanOrder)
        cards = cleanCards
        hiddenCards = Self.sanitizeHidden(storedHidden, cards: cleanCards)
        theme = storedTheme == "light" ? "light" : "dark"
        textSize = ["small", "normal", "large"].contains(storedSize) ? storedSize : "normal"
        accent = GoodAccent.normalize(defaults.string(forKey: accentKey))
        customizeSeen = storedSeen
        syncToAccount = storedSync
    }

    // MARK: Sanitizers

    private static func sanitizeSideTabs(_ raw: [String]) -> [String] {
        var picked: [String] = []
        for id in raw.map({ GoodTabs.migrate($0) }) where GoodTabs.tab(id) != nil && !picked.contains(id) {
            picked.append(id)
            if picked.count >= GoodTabs.maxTabs { break }
        }
        return picked.isEmpty ? GoodTabs.defaultSideTabs : picked
    }

    private static func sanitizeAppOrder(_ raw: [String]) -> [String] {
        var out: [String] = []
        for id in raw.map({ GoodTabs.migrate($0) }) where GoodTabs.tab(id) != nil && !out.contains(id) {
            out.append(id)
        }
        for id in GoodTabs.defaultOrder where !out.contains(id) {
            out.append(id)
        }
        return out
    }

    private static func sanitizeHiddenApps(_ raw: Set<String>, order: [String]) -> Set<String> {
        var hidden = Set(raw.map { GoodTabs.migrate($0) }).intersection(Set(order))
        if hidden.count >= order.count, let first = order.first { hidden.remove(first) }
        return hidden
    }

    private static func sanitizeCards(_ raw: [String]) -> [String] {
        let all = GoodDashboardCard.allCases.map(\.rawValue)
        var out: [String] = []
        for id in raw where all.contains(id) && !out.contains(id) { out.append(id) }
        for id in all where !out.contains(id) { out.append(id) }
        return out
    }

    private static func sanitizeHidden(_ raw: Set<String>, cards: [String]) -> Set<String> {
        let all = Set(GoodDashboardCard.allCases.map(\.rawValue))
        var hidden = raw.intersection(all)
        // At least one card stays on the dashboard.
        if hidden.count >= cards.count, let first = cards.first { hidden.remove(first) }
        return hidden
    }

    // MARK: Persistence

    private func save() {
        defaults.set(sideTabs, forKey: sideTabsKey)
        defaults.set(sideTabs, forKey: tabsKey)
        defaults.set(appOrder, forKey: appOrderKey)
        defaults.set(Array(hiddenApps), forKey: hiddenAppsKey)
        defaults.set(cards, forKey: cardsKey)
        defaults.set(Array(hiddenCards), forKey: hiddenKey)
        defaults.set(theme, forKey: themeKey)
        defaults.set(textSize, forKey: textSizeKey)
        defaults.set(accent, forKey: accentKey)
        defaults.set(customizeSeen, forKey: seenKey)
        defaults.set(syncToAccount, forKey: syncKey)
    }

    // MARK: Tabs and All Screens

    /// Old call sites read `tabs`; it is the side slots now.
    var tabs: [String] { sideTabs }

    var selectedOptionalTabs: [String] { sideTabs }

    var tabDefinitions: [GoodTabDefinition] {
        sideTabs.compactMap { GoodTabs.tab($0) }
    }

    /// The apps shown in the All Screens grid, in their saved order.
    var appDefinitions: [GoodTabDefinition] {
        appOrder.filter { !hiddenApps.contains($0) }.compactMap { GoodTabs.tab($0) }
    }

    var hiddenAppDefinitions: [GoodTabDefinition] {
        appOrder.filter { hiddenApps.contains($0) }.compactMap { GoodTabs.tab($0) }
    }

    func setSelectedOptionalTabs(_ raw: [String]) {
        sideTabs = Self.sanitizeSideTabs(raw)
        save()
    }

    func toggleOptionalTab(_ id: String) {
        let key = GoodTabs.migrate(id)
        guard GoodTabs.tab(key) != nil else { return }
        var picked = sideTabs
        if let index = picked.firstIndex(of: key) {
            guard picked.count > 1 else { return }
            picked.remove(at: index)
        } else if picked.count < GoodTabs.maxTabs {
            picked.append(key)
        }
        setSelectedOptionalTabs(picked)
    }

    func moveOptionalTab(from: Int, to: Int) {
        var picked = sideTabs
        guard picked.indices.contains(from), to >= 0, to <= picked.count else { return }
        let moved = picked.remove(at: from)
        picked.insert(moved, at: min(max(to, 0), picked.count))
        setSelectedOptionalTabs(picked)
    }

    func resetTabs() {
        sideTabs = GoodTabs.defaultSideTabs
        save()
    }

    func moveApp(from: Int, to: Int) {
        var order = appOrder
        guard order.indices.contains(from), to >= 0, to < order.count, from != to else { return }
        let moved = order.remove(at: from)
        order.insert(moved, at: min(max(to, 0), order.count - 1))
        appOrder = Self.sanitizeAppOrder(order)
        save()
    }

    func toggleAppHidden(_ id: String) {
        let key = GoodTabs.migrate(id)
        guard GoodTabs.tab(key) != nil else { return }
        var hidden = hiddenApps
        if hidden.contains(key) {
            hidden.remove(key)
        } else {
            let visible = appOrder.filter { !hidden.contains($0) }
            guard visible.count > 1 else { return }
            hidden.insert(key)
        }
        hiddenApps = Self.sanitizeHiddenApps(hidden, order: appOrder)
        save()
    }

    func resetApps() {
        appOrder = GoodTabs.defaultOrder
        hiddenApps = []
        save()
    }

    // MARK: Dashboard cards

    var allCards: [GoodDashboardCard] {
        cards.compactMap { GoodDashboardCard(rawValue: $0) }
    }

    var visibleCards: [GoodDashboardCard] {
        allCards.filter { !hiddenCards.contains($0.rawValue) }
    }

    var visibleCardIds: [String] {
        visibleCards.map(\.rawValue)
    }

    func moveCard(_ moving: String, before target: String) {
        guard moving != target else { return }
        var order = cards
        guard let from = order.firstIndex(of: moving), let at = order.firstIndex(of: target) else { return }
        order.remove(at: from)
        let insertion = from < at ? at : at
        order.insert(moving, at: min(max(insertion - (from < at ? 1 : 0), 0), order.count))
        cards = Self.sanitizeCards(order)
        save()
    }

    func moveCard(from: Int, to: Int) {
        var order = cards
        guard order.indices.contains(from), to >= 0, to <= order.count else { return }
        let moved = order.remove(at: from)
        order.insert(moved, at: min(max(to, 0), order.count))
        cards = Self.sanitizeCards(order)
        save()
    }

    func setCardHidden(_ id: String, hidden: Bool) {
        guard GoodDashboardCard(rawValue: id) != nil else { return }
        if hidden {
            let visible = visibleCardIds
            if visible.count <= 1 && visible.contains(id) { return }
            hiddenCards.insert(id)
        } else {
            hiddenCards.remove(id)
        }
        save()
    }

    func toggleCardVisible(_ id: String) {
        setCardHidden(id, hidden: !hiddenCards.contains(id))
    }

    func resetCards() {
        cards = GoodDashboardCard.allCases.map(\.rawValue)
        hiddenCards = []
        save()
    }

    // MARK: Theme and text size

    func setTheme(_ next: String) {
        let value = next == "light" ? "light" : "dark"
        guard value != theme else { return }
        theme = value
        save()
        GoodThemeApplier.apply(theme: value, accent: accent)
        GoodPhonePlugin.shared?.notifyLayoutChange()
    }

    func toggleTheme() -> String {
        let next = theme == "light" ? "dark" : "light"
        setTheme(next)
        return next
    }

    func setTextSize(_ next: String) {
        let value = ["small", "normal", "large"].contains(next) ? next : "normal"
        guard value != textSize else { return }
        textSize = value
        save()
        GoodPhonePlugin.shared?.notifyLayoutChange()
    }

    var dynamicTypeSize: DynamicTypeSize {
        switch textSize {
        case "small": return .medium
        case "large": return .xLarge
        default: return .large
        }
    }

    var accentColor: Color {
        GoodAccent.color(accent)
    }

    func setAccent(_ next: String) {
        let value = GoodAccent.normalize(next)
        guard value != accent else { return }
        accent = value
        save()
        GoodPhonePlugin.shared?.notifyLayoutChange()
    }

    // MARK: First run and sync

    func markCustomizeSeen() {
        guard !customizeSeen else { return }
        customizeSeen = true
        save()
    }

    func replayCustomize() {
        customizeSeen = false
        save()
    }

    func setSyncToAccount(_ on: Bool) {
        guard on != syncToAccount else { return }
        syncToAccount = on
        save()
    }

    func exportLayout() -> [String: Any] {
        [
            "sideTabs": sideTabs,
            "appOrder": appOrder,
            "hiddenApps": Array(hiddenApps),
            "tabs": sideTabs,
            "cards": cards,
            "hiddenCards": Array(hiddenCards),
            "theme": theme,
            "textSize": textSize,
            "accent": accent,
        ]
    }

    @discardableResult
    func applyLayout(_ raw: [String: Any]?) -> Bool {
        guard let raw else { return false }
        var changed = false
        let incomingSide = (raw["sideTabs"] as? [String]) ?? (raw["tabs"] as? [String])
        if let incomingSide {
            let next = Self.sanitizeSideTabs(incomingSide)
            if next != sideTabs { sideTabs = next; changed = true }
        }
        if let incomingOrder = raw["appOrder"] as? [String] {
            let next = Self.sanitizeAppOrder(incomingOrder)
            if next != appOrder { appOrder = next; changed = true }
        }
        if let incomingHiddenApps = raw["hiddenApps"] as? [String] {
            let next = Self.sanitizeHiddenApps(Set(incomingHiddenApps), order: appOrder)
            if next != hiddenApps { hiddenApps = next; changed = true }
        }
        if let incomingCards = raw["cards"] as? [String] {
            let next = Self.sanitizeCards(incomingCards)
            if next != cards { cards = next; changed = true }
        }
        if let incomingHidden = raw["hiddenCards"] as? [String] {
            let next = Self.sanitizeHidden(Set(incomingHidden), cards: cards)
            if next != hiddenCards { hiddenCards = next; changed = true }
        }
        if let incomingTheme = raw["theme"] as? String {
            let next = incomingTheme == "light" ? "light" : "dark"
            if next != theme { theme = next; save(); GoodThemeApplier.apply(theme: next, accent: accent); return true }
        }
        if let incomingSize = raw["textSize"] as? String, ["small", "normal", "large"].contains(incomingSize) {
            if let incomingAccent = raw["accent"] as? String {
            let next = GoodAccent.normalize(incomingAccent)
            if next != accent { accent = next; changed = true }
        }
        if incomingSize != textSize { textSize = incomingSize; changed = true }
        }
        if changed { save() }
        return changed
    }
}

/// Applies the phone's face to every window, so UIKit surfaces (the browser
/// sheet, the web view) follow the same light or dark choice as SwiftUI.
enum GoodThemeApplier {
    static func apply(theme: String, accent: String = GoodAccent.currentHex()) {
        let style: UIUserInterfaceStyle = theme == "light" ? .light : .dark
        let tint = GoodAccent.uiColor(accent)
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                guard let windowScene = scene as? UIWindowScene else { continue }
                for window in windowScene.windows {
                    window.overrideUserInterfaceStyle = style
                    window.tintColor = tint
                }
            }
        }
    }
}

/// The light or dark face applied to every root view, and the text size.
struct GoodThemeHost<Content: View>: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    private let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .preferredColorScheme(prefs.theme == "light" ? .light : .dark)
            .dynamicTypeSize(prefs.dynamicTypeSize)
            .tint(prefs.accentColor)
    }
}

// MARK: - Rotating waiting lines

/// The lines that fill the gap while ThielBot or the news wire catches up.
/// The same list and timing live in `src/lib/waitingLines.js` so the web and
/// the phone say the same thing.
enum GoodWaitingLines {
    static let lines: [String] = [
        "ThielBot is Thinking...",
        "Peter Thiel’s ‘soul’ is trapped and gets stubborn sometimes…",
        "Ushering in the Surveillance State...",
        "No I can’t believe how long this is taking either…",
        "Any day now…",
        "This server DID NOT kill itself…",
        "Sorry for the wait…",
    ]
    static let interval: TimeInterval = 3

    static func line(at tick: Int) -> String {
        let count = lines.count
        guard count > 0 else { return "" }
        let index = ((tick % count) + count) % count
        return lines[index]
    }
}

/// One slow-crossfading waiting line. Reduce Motion keeps a single line still
/// instead of rotating, and VoiceOver hears "Waiting" once rather than every
/// rotation.
struct GoodWaitingText: View {
    var active: Bool = true
    @State private var tick = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let timer = Timer.publish(every: GoodWaitingLines.interval, on: .main, in: .common).autoconnect()

    var body: some View {
        Text(GoodWaitingLines.line(at: reduceMotion ? 0 : tick))
            .contentTransition(.opacity)
            .animation(.easeInOut(duration: 0.45), value: tick)
            .onReceive(timer) { _ in
                guard active, !reduceMotion else { return }
                tick &+= 1
            }
            .accessibilityLabel("Waiting")
    }
}

// MARK: - Shared phone controls

/// The center mark: "GP" in front of an eye that blinks every 6–9 seconds.
/// Reduce Motion keeps the eye open.
struct GoodGpEyeMark: View {
    var size: CGFloat = 34
    var blinking: Bool = true
    @State private var closed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            GoodEyeShape()
                .stroke(GoodStyle.blue, style: StrokeStyle(lineWidth: 2.1, lineJoin: .round))
                .frame(width: size * 0.84, height: size * 0.56)
                .scaleEffect(y: closed ? 0.1 : 1)
                .overlay(
                    Circle()
                        .fill(GoodStyle.blue)
                        .frame(width: size * 0.2, height: size * 0.2)
                        .scaleEffect(y: closed ? 0.1 : 1)
                )
            Text("GP")
                .font(.system(size: size * 0.34, weight: .heavy, design: .rounded))
                .foregroundStyle(GoodStyle.ink)
        }
        .frame(width: size, height: size)
        .task(id: blinking) {
            guard blinking, !reduceMotion else { return }
            while !Task.isCancelled {
                let delay = UInt64.random(in: 6_000_000_000...9_000_000_000)
                try? await Task.sleep(nanoseconds: delay)
                if Task.isCancelled { return }
                withAnimation(.easeInOut(duration: 0.09)) { closed = true }
                try? await Task.sleep(nanoseconds: 170_000_000)
                withAnimation(.easeInOut(duration: 0.09)) { closed = false }
            }
        }
        .accessibilityHidden(true)
    }
}

struct GoodEyeShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let midY = rect.midY
        path.move(to: CGPoint(x: rect.minX, y: midY))
        path.addQuadCurve(to: CGPoint(x: rect.maxX, y: midY), control: CGPoint(x: rect.midX, y: rect.minY))
        path.addQuadCurve(to: CGPoint(x: rect.minX, y: midY), control: CGPoint(x: rect.midX, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

/// The app's own bottom bar: up to four customizable side tabs around a
/// fixed, raised center All Screens button. The grid that opens from the
/// button edits the same saved layout.
struct GoodAppTabBar: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let selectedId: String
    var onAllScreens: (() -> Void)? = nil
    let onSelect: (GoodTabDefinition) -> Void

    @State private var showAllScreens = false

    var body: some View {
        let tabs = Array(prefs.tabDefinitions.prefix(GoodTabs.maxTabs))
        let left = Array(tabs.prefix(2))
        let right = tabs.count > 2 ? Array(tabs.dropFirst(2)) : []
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(0..<2, id: \.self) { index in
                slot(left.indices.contains(index) ? left[index] : nil)
            }
            Button {
                if let onAllScreens {
                    onAllScreens()
                } else {
                    showAllScreens = true
                }
            } label: {
                VStack(spacing: 1) {
                    GoodGpEyeMark(size: 34, blinking: !showAllScreens)
                    Text("All")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(GoodStyle.dim)
                        .textCase(.uppercase)
                }
                .frame(width: 74, height: 62)
                .background(GoodStyle.panel)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(GoodStyle.line, lineWidth: 1))
                .shadow(color: Color.black.opacity(0.22), radius: 9, y: 3)
                .offset(y: -10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("All screens")
            .accessibilityHint("Opens every app and mode in a grid")
            ForEach(0..<2, id: \.self) { index in
                slot(right.indices.contains(index) ? right[index] : nil)
            }
        }
        .padding(.top, 4)
        .padding(.bottom, 2)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
        .fullScreenCover(isPresented: $showAllScreens) {
            GoodAllScreensSheet { tab in
                showAllScreens = false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    onSelect(tab)
                }
            }
            .presentationBackground(.clear)
        }
    }

    @ViewBuilder
    private func slot(_ tab: GoodTabDefinition?) -> some View {
        if let tab {
            let on = tab.id == selectedId
            Button {
                onSelect(tab)
            } label: {
                VStack(spacing: 3) {
                    Image(systemName: tab.symbol)
                        .font(.system(size: 19, weight: on ? .semibold : .regular))
                        .foregroundStyle(on ? GoodStyle.blue : GoodStyle.dim)
                    Text(tab.title)
                        .font(.system(size: 10, weight: on ? .semibold : .medium))
                        .foregroundStyle(on ? GoodStyle.blue : GoodStyle.dim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity, minHeight: 54)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tab.title)
            .accessibilityAddTraits(on ? [.isSelected] : [])
        } else {
            Color.clear.frame(maxWidth: .infinity, minHeight: 54)
        }
    }
}

struct GoodGroupCard<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) { content() }
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
    }
}

struct GoodSettingsRow: View {
    let symbol: String
    let title: String
    var detail: String = ""
    var tint: Color = GoodStyle.blue
    var destructive: Bool = false
    var showsChevron: Bool = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(destructive ? GoodStyle.red : .white)
                    .frame(width: 30, height: 30)
                    .background((destructive ? GoodStyle.red : tint).opacity(destructive ? 0.16 : 1))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                Text(title)
                    .font(.system(size: 16, weight: .regular))
                    .foregroundStyle(destructive ? GoodStyle.red : GoodStyle.ink)
                Spacer(minLength: 8)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 14))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
                if showsChevron {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim.opacity(0.8))
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct GoodSettingsDivider: View {
    var body: some View {
        Rectangle()
            .fill(GoodStyle.line)
            .frame(height: 1)
            .padding(.leading, 56)
    }
}

/// A small flat tag: 4px corners, neutral background and a thin tinted border.
struct GoodPill: View {
    let text: String
    var tint: Color = GoodStyle.blue

    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(GoodStyle.card2.opacity(0.6))
            .overlay(
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .strokeBorder(tint.opacity(0.55), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .lineLimit(1)
    }
}

struct GoodOfflineBanner: View {
    let text: String

    var body: some View {
        if !text.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "wifi.slash")
                    .font(.system(size: 12, weight: .semibold))
                Text(text)
                    .font(.system(size: 13, weight: .medium))
                Spacer(minLength: 4)
            }
            .foregroundStyle(GoodStyle.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(GoodStyle.amber.opacity(0.16))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}

struct GoodSheetHeader: View {
    let title: String
    var subtitle: String = ""
    let onDone: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onDone)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

/// The mode list behind the ellipsis. Modes only; maps switch inside Maps.
/// The All Screens grid: apps flow out of the center button into frosted
/// cards. Edit mode reorders, hides and chooses bottom-bar slots, all saved
/// in `GoodLayoutPrefs`.
struct GoodAllScreensSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let onOpen: (GoodTabDefinition) -> Void

    @State private var editing = false
    @State private var appeared = false

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
            GoodStyle.bg.opacity(0.42).ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if editing { hint }
                ScrollView {
                    LazyVGrid(columns: columns, spacing: 8) {
                        ForEach(Array(prefs.appDefinitions.enumerated()), id: \.element.id) { index, tab in
                            card(tab, index: index, hidden: false)
                                .scaleEffect(appeared ? 1 : 0.35, anchor: .bottom)
                                .offset(y: appeared ? 0 : 90)
                                .opacity(appeared ? 1 : 0)
                                .animation(.spring(response: 0.36, dampingFraction: 0.82).delay(Double(min(index, 12)) * 0.022), value: appeared)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.top, 8)
                    if editing && !prefs.hiddenAppDefinitions.isEmpty {
                        Text("Hidden apps")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(GoodStyle.dim)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                        LazyVGrid(columns: columns, spacing: 8) {
                            ForEach(Array(prefs.hiddenAppDefinitions.enumerated()), id: \.element.id) { index, tab in
                                card(tab, index: index, hidden: true)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.top, 4)
                    }
                    Spacer(minLength: 28)
                }
            }
        }
        .onAppear { appeared = true }
        .animation(.spring(response: 0.32, dampingFraction: 0.84), value: editing)
        .animation(.easeInOut(duration: 0.2), value: prefs.appOrder)
    }

    private var header: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text("GOOD PALANTIR")
                    .font(.system(size: 10, weight: .bold))
                    .tracking(1.1)
                    .foregroundStyle(GoodStyle.dim)
                Text("All screens")
                    .font(.system(size: 21, weight: .heavy))
                    .foregroundStyle(GoodStyle.ink)
            }
            Spacer(minLength: 8)
            Button {
                editing.toggle()
            } label: {
                Text(editing ? "Done" : "Edit")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(editing ? Color.white : GoodStyle.ink)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
                    .background(editing ? GoodStyle.blue : Color.clear)
                    .clipShape(Capsule())
                    .overlay(Capsule().strokeBorder(GoodStyle.line, lineWidth: editing ? 0 : 1))
            }
            .buttonStyle(.plain)
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .frame(width: 40, height: 40)
                    .background(GoodStyle.card2)
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close all screens")
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 8)
    }

    private var hint: some View {
        Text("Use the arrows to reorder. “Bar” adds an app to the bottom bar (\(prefs.sideTabs.count)/\(GoodTabs.maxTabs)); “Hide” keeps it out of this grid.")
            .font(.system(size: 12))
            .foregroundStyle(GoodStyle.dim)
            .lineSpacing(2)
            .padding(.horizontal, 18)
            .padding(.bottom, 6)
    }

    private func tint(_ tab: GoodTabDefinition) -> Color {
        if tab.id == "crime" { return GoodStyle.red }
        if tab.id == "thielbot" { return GoodStyle.violet }
        if tab.id == "alerts" { return GoodStyle.amber }
        return GoodStyle.blue
    }

    private func card(_ tab: GoodTabDefinition, index: Int, hidden: Bool) -> some View {
        let position = prefs.appOrder.firstIndex(of: tab.id) ?? index
        let onBar = prefs.sideTabs.contains(tab.id)
        return VStack(spacing: 4) {
            Button {
                guard !editing else { return }
                dismiss()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    onOpen(tab)
                }
            } label: {
                VStack(spacing: 5) {
                    Image(systemName: tab.symbol)
                        .font(.system(size: 21, weight: .semibold))
                        .foregroundStyle(tint(tab))
                        .frame(width: 44, height: 44)
                        .background(tint(tab).opacity(0.16))
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Text(tab.title)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                        .minimumScaleFactor(0.7)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, minHeight: 84)
                .padding(.vertical, 6)
                .background(.ultraThinMaterial)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(hidden ? GoodStyle.red.opacity(0.5) : GoodStyle.line, lineWidth: 1)
                )
                .opacity(hidden ? 0.6 : 1)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tab.title)

            if editing {
                HStack(spacing: 3) {
                    Button {
                        prefs.moveApp(from: position, to: max(0, position - 1))
                    } label: {
                        Image(systemName: "chevron.left").frame(width: 26, height: 28)
                    }
                    .disabled(position == 0)
                    .accessibilityLabel("Move \(tab.title) earlier")
                    Button {
                        prefs.toggleOptionalTab(tab.id)
                    } label: {
                        Text(onBar ? "Bar" : "+Bar")
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .background(onBar ? GoodStyle.blue : GoodStyle.card2)
                            .foregroundStyle(onBar ? Color.white : GoodStyle.ink)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .disabled(!onBar && prefs.sideTabs.count >= GoodTabs.maxTabs)
                    Button {
                        prefs.toggleAppHidden(tab.id)
                    } label: {
                        Text(hidden ? "Show" : "Hide")
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .background(GoodStyle.card2)
                            .foregroundStyle(GoodStyle.dim)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    Button {
                        prefs.moveApp(from: position, to: min(prefs.appOrder.count - 1, position + 1))
                    } label: {
                        Image(systemName: "chevron.right").frame(width: 26, height: 28)
                    }
                    .disabled(position >= prefs.appOrder.count - 1)
                    .accessibilityLabel("Move \(tab.title) later")
                }
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: - Text helpers

/// "Last updated 2:53 PM" today, or with the date when it was another day.
func goodLastUpdatedText(_ ms: Double?, failed: Bool = false) -> String {
    guard let ms, ms > 0 else { return failed ? "Offline" : "Loading" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    if Calendar.current.isDateInToday(date) {
        return "Last updated \(date.formatted(date: .omitted, time: .shortened))"
    }
    return "Last updated \(date.formatted(.dateTime.month(.abbreviated).day().hour().minute()))"
}

func goodCalendarText(_ ms: Double?) -> String {
    guard let ms, ms > 0 else { return "" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
}

/// A quiet card tilt in edit mode, like arranging icons on the Home Screen.
struct GoodWiggle: ViewModifier {
    let active: Bool
    @State private var tilt = false

    func body(content: Content) -> some View {
        content
            .rotationEffect(.degrees(active && tilt ? 0.7 : (active ? -0.7 : 0)))
            .animation(
                active ? .easeInOut(duration: 0.14).repeatForever(autoreverses: true) : .easeOut(duration: 0.15),
                value: tilt
            )
            .onChange(of: active) { on in
                tilt = on
            }
    }
}

extension View {
    func goodWiggle(_ active: Bool) -> some View {
        modifier(GoodWiggle(active: active))
    }
}
