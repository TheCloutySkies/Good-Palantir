import SwiftUI
import UIKit
import UniformTypeIdentifiers
import Combine
import AVFoundation
import PhotosUI

// MARK: - The shared look
//
// Every native screen sits on the same dark desk: one charcoal ground, one
// raised card, one blue accent. The blue and the block mark are the Windows XP
// nod; the spacing, type and controls are the phone's own.

/// Resize and compress a photo before it goes over the bridge to Storage.
func goodUploadImageData(_ data: Data, maxEdge: CGFloat = 1600, targetBytes: Int = 600 * 1024, square: Bool = false) -> Data? {
    guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
    let source = image
    var width: CGFloat
    var height: CGFloat
    if square {
        width = maxEdge
        height = maxEdge
    } else {
        let maxDim = max(source.size.width, source.size.height)
        let scale = min(1, maxEdge / maxDim)
        width = max(1, (source.size.width * scale).rounded())
        height = max(1, (source.size.height * scale).rounded())
    }
    var quality: CGFloat = 0.8
    var output: Data?
    for _ in 0..<8 {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
        let resized = renderer.image { _ in
            if square {
                let fill = max(width / source.size.width, height / source.size.height)
                let drawW = source.size.width * fill
                let drawH = source.size.height * fill
                source.draw(in: CGRect(x: (width - drawW) / 2, y: (height - drawH) / 2, width: drawW, height: drawH))
            } else {
                source.draw(in: CGRect(x: 0, y: 0, width: width, height: height))
            }
        }
        output = resized.jpegData(compressionQuality: quality)
        if let out = output, out.count <= targetBytes { return out }
        if quality > 0.4 {
            quality = max(0.4, quality - 0.1)
        } else {
            width = max(64, (width * 0.84).rounded())
            height = max(64, (height * 0.84).rounded())
            quality = 0.68
        }
    }
    return output
}

extension Color {
    init(gpHex value: UInt32) {
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255,
            opacity: 1
        )
    }
}

extension UIColor {
    convenience init(gpHex value: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: alpha
        )
    }
}

/// A colour that follows the phone's light or dark face. The palette is stated
/// twice: charcoal on dark, soft grey on light, Apple system blue in both.
func gpAdaptive(dark: UInt32, light: UInt32) -> Color {
    Color(uiColor: UIColor { trait in
        UIColor(gpHex: trait.userInterfaceStyle == .dark ? dark : light)
    })
}

enum GoodStyle {
    static let bg = gpAdaptive(dark: 0x0D1013, light: 0xF2F2F7)
    static let panel = gpAdaptive(dark: 0x14181C, light: 0xFFFFFF)
    static let card = gpAdaptive(dark: 0x1A1F24, light: 0xFFFFFF)
    static let card2 = gpAdaptive(dark: 0x242B32, light: 0xF2F2F7)
    static let line = gpAdaptive(dark: 0x2E363E, light: 0xD1D1D6)
    static let ink = gpAdaptive(dark: 0xEDF1F5, light: 0x1C1C1E)
    static let dim = gpAdaptive(dark: 0x9AA4AE, light: 0x6C6C70)
    /// The accent follows the visitor's choice; Apple blue until one is picked.
    static let blue = Color(uiColor: UIColor { _ in GoodAccent.uiColor(GoodAccent.currentHex()) })
    static let blueDeep = Color(uiColor: UIColor { _ in GoodAccent.deepUIColor(GoodAccent.currentHex()) })
    static let accentSoft = Color(uiColor: UIColor { _ in GoodAccent.uiColor(GoodAccent.currentHex()).withAlphaComponent(0.16) })
    static let green = gpAdaptive(dark: 0x32D74B, light: 0x34C759)
    static let red = gpAdaptive(dark: 0xFF453A, light: 0xFF3B30)
    static let amber = gpAdaptive(dark: 0xFF9F0A, light: 0xFF9500)
    static let violet = gpAdaptive(dark: 0xA78BFA, light: 0x7C5CFF)
}

enum GoodLinks {
    static func open(_ raw: String) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: text),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else { return }
        if !GoodBrowserPresenter.shared.present(url: url) {
            UIApplication.shared.open(url)
        }
    }
}

func goodPresenceLabel(_ value: String) -> String {
    switch value.lowercased() {
    case "online": return "Online"
    case "away": return "Away"
    case "busy": return "Busy"
    case "incognito": return "Appear offline"
    default: return "Offline"
    }
}

func goodPresenceColor(_ value: String) -> Color {
    switch value.lowercased() {
    case "online": return GoodStyle.green
    case "away": return GoodStyle.amber
    case "busy": return GoodStyle.red
    case "incognito": return GoodStyle.dim
    default: return Color(gpHex: 0x69737D)
    }
}

func goodThreatColor(_ level: String) -> Color {
    let lower = level.lowercased()
    if lower.contains("critical") || lower.contains("severe") || lower.contains("high") || lower.contains("red") {
        return GoodStyle.red
    }
    if lower.contains("elevated") || lower.contains("guarded") || lower.contains("orange") || lower.contains("amber") {
        return GoodStyle.amber
    }
    if lower.contains("low") || lower.contains("green") {
        return GoodStyle.green
    }
    return GoodStyle.blue
}

private func goodQuakeMag(_ hazard: GoodHazard) -> String {
    hazard.magnitude
}

extension Notification.Name {
    /// The web shell has loaded and its listener is ready.
    static let goodWebReady = Notification.Name("goodpalantir.webReady")
}

// MARK: - Accent and loading

/// The accent colour the visitor picked. Apple blue is the default; a hex value
/// from the shared controls or the colour picker is kept on this iPhone.
enum GoodAccent {
    static let key = "goodpalantir.native.accent.v1"
    static let defaultHex = "#0A84FF"
    static let presets: [(name: String, hex: String)] = [
        ("Blue", "#0A84FF"),
        ("Violet", "#A78BFA"),
        ("Green", "#32D74B"),
        ("Orange", "#FF9F0A"),
        ("Pink", "#FF375F"),
        ("Graphite", "#8E8E93"),
    ]

    static func normalize(_ raw: String?) -> String {
        let text = String(raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard text.count == 7, text.hasPrefix("#"), text.dropFirst().allSatisfy({ $0.isHexDigit }) else {
            return defaultHex
        }
        return text
    }

    static func currentHex() -> String {
        normalize(UserDefaults.standard.string(forKey: key))
    }

    static func rgb(_ raw: String) -> (r: CGFloat, g: CGFloat, b: CGFloat) {
        let text = normalize(raw)
        let value = UInt32(text.dropFirst(), radix: 16) ?? 0x0A84FF
        return (
            CGFloat((value >> 16) & 0xFF) / 255,
            CGFloat((value >> 8) & 0xFF) / 255,
            CGFloat(value & 0xFF) / 255
        )
    }

    static func color(_ raw: String) -> Color {
        let c = rgb(raw)
        return Color(.sRGB, red: Double(c.r), green: Double(c.g), blue: Double(c.b), opacity: 1)
    }

    static func uiColor(_ raw: String) -> UIColor {
        let c = rgb(raw)
        return UIColor(red: c.r, green: c.g, blue: c.b, alpha: 1)
    }

    static func deepUIColor(_ raw: String) -> UIColor {
        let c = rgb(raw)
        return UIColor(red: c.r * 0.78, green: c.g * 0.78, blue: c.b * 0.78, alpha: 1)
    }

    static func hex(_ color: Color) -> String {
        let ui = UIColor(color)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard ui.getRed(&r, green: &g, blue: &b, alpha: &a) else { return defaultHex }
        return String(format: "#%02X%02X%02X", Int(round(r * 255)), Int(round(g * 255)), Int(round(b * 255)))
    }
}

/// The XP-style loading bar with the GP mark: a small window of lit blocks
/// marches left to right until the thing it waits for arrives.
struct GoodLoadingBar: View {
    var text: String = "Loading"
    var compact: Bool = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase = 0
    private let segments = 9
    private let timer = Timer.publish(every: 0.11, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            if !compact {
                HStack(spacing: 8) {
                    GoodMark(height: 22)
                    Text(text)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                }
            }
            GeometryReader { proxy in
                let gap: CGFloat = 3
                let width = max(6, (proxy.size.width - gap * CGFloat(segments - 1)) / CGFloat(segments))
                HStack(spacing: gap) {
                    ForEach(0..<segments, id: \.self) { index in
                        RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                            .fill(isOn(index) ? GoodStyle.blue : GoodStyle.card2)
                            .frame(width: width, height: 11)
                            .overlay(
                                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                                    .strokeBorder(GoodStyle.line, lineWidth: 0.5)
                            )
                    }
                }
            }
            .frame(height: 11)
        }
        .onReceive(timer) { _ in
            guard !reduceMotion else { return }
            phase = (phase + 1) % (segments + 3)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }

    private func isOn(_ index: Int) -> Bool {
        if reduceMotion { return index < segments / 2 + 1 }
        let head = phase % (segments + 3)
        return index <= head && index > head - 3
    }
}

/// The accent swatches, shared by the setup look page, Home customize and Settings.
struct GoodAccentPicker: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(GoodAccent.presets, id: \.hex) { preset in
                    Button {
                        prefs.setAccent(preset.hex)
                    } label: {
                        Circle()
                            .fill(GoodAccent.color(preset.hex))
                            .frame(width: 32, height: 32)
                            .padding(3)
                            .overlay(
                                Circle().strokeBorder(
                                    prefs.accent == preset.hex ? GoodStyle.ink : GoodStyle.line,
                                    lineWidth: prefs.accent == preset.hex ? 2 : 1
                                )
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(preset.name) accent")
                    .accessibilityAddTraits(prefs.accent == preset.hex ? [.isSelected] : [])
                }
                ColorPicker("Custom accent", selection: Binding(
                    get: { GoodAccent.color(prefs.accent) },
                    set: { next in prefs.setAccent(GoodAccent.hex(next)) }
                ), supportsOpacity: false)
                .labelsHidden()
                .frame(width: 38, height: 38)
                .accessibilityLabel("Custom accent color")
            }
        }
    }
}

// MARK: - Shared pieces

struct GoodMark: View {
    var height: CGFloat = 26

    var body: some View {
        Image("GPMark")
            .resizable()
            .scaledToFit()
            .frame(width: height, height: height)
            .accessibilityHidden(true)
    }
}

struct GoodBarButton: View {
    let symbol: String
    let label: String
    var badge: Int = 0
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                Image(systemName: symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .frame(width: 40, height: 38)
                    .background(GoodStyle.panel)
                    .overlay(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                if badge > 0 {
                    Text(badge > 9 ? "9+" : "\(badge)")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 4)
                        .frame(minWidth: 17, minHeight: 16)
                        .background(GoodStyle.red)
                        .overlay(
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .strokeBorder(GoodStyle.panel, lineWidth: 1.5)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                        .offset(x: 4, y: -2)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

struct GoodDoneButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(GoodStyle.blue)
                .padding(.horizontal, 8)
                .frame(minHeight: 40)
        }
        .buttonStyle(.plain)
    }
}

struct GoodCard<Content: View>: View {
    var padding: CGFloat = 16
    var radius: CGFloat = 20
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(padding)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
    }
}

struct GoodPrimaryButton: View {
    let title: String
    var symbol: String? = nil
    var tint: Color = GoodStyle.blue
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                }
                Text(title).font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(tint.opacity(0.12))
            .overlay(
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .strokeBorder(tint, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

struct GoodSecondaryButton: View {
    let title: String
    var symbol: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                }
                Text(title).font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(GoodStyle.ink)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(GoodStyle.card2.opacity(0.65))
            .overlay(
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

struct GoodSectionTitle: View {
    let title: String
    var trailing: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Spacer(minLength: 8)
            if let trailing, let action {
                Button(action: action) {
                    Text(trailing)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

struct GoodShortcut: View {
    let title: String
    let subtitle: String
    let symbol: String
    let tint: Color
    var logo: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                if let logo {
                    Image(logo)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 42, height: 42)
                        .accessibilityHidden(true)
                } else {
                    Image(systemName: symbol)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(tint)
                        .frame(width: 38, height: 38)
                        .background(tint.opacity(0.16))
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 118, alignment: .topLeading)
            .padding(14)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

struct GoodEmptyLine: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 14))
            .foregroundStyle(GoodStyle.dim)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 6)
    }
}

// MARK: - Home

struct GoodHomeRoot: View {
    @ObservedObject var store: GoodHomeStore
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let onClose: () -> Void

    @State private var showFullThreat = false
    @State private var showAllScreens = false
    @State private var showCardPicker = false
    @State private var showTabPicker = false
    @State private var showLookPicker = false
    @State private var editing = false
    @State private var draggedCard: String?

    private var data: GoodHomeData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                if editing { editBar }
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(prefs.visibleCards) { card in
                            GoodEditableCard(card: card, prefs: prefs, editing: editing, dragged: $draggedCard) {
                                cardView(card)
                            }
                        }
                        footer
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 36)
                }
                .refreshable { store.send(["type": "refresh"]) }
                GoodAppTabBar(selectedId: "home") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
            .overlay(alignment: .bottomTrailing) { pencilButton }
        }
        .sensoryFeedback(.selection, trigger: prefs.cards)
        .sensoryFeedback(.selection, trigger: editing)
        .sheet(isPresented: $showAllScreens) {
            GoodAllScreensSheet { tab in
                store.send(["type": "go", "path": tab.path])
            }
        }
        .sheet(isPresented: $showCardPicker) {
            pickerSheet(title: "Dashboard cards", subtitle: "Show, hide and reorder", onDone: { showCardPicker = false }) {
                GoodCardPickerView(prefs: prefs)
            }
        }
        .sheet(isPresented: $showTabPicker) {
            pickerSheet(title: "Bottom tabs", subtitle: "The center All Screens button stays fixed", onDone: { showTabPicker = false }) {
                GoodTabPickerView(prefs: prefs)
            }
        }
        .sheet(isPresented: $showLookPicker) {
            pickerSheet(title: "Your look", subtitle: "Accent, light or dark, and text size", onDone: { showLookPicker = false }) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Accent colour")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        GoodAccentPicker()
                        Text("Light or dark")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        HStack(spacing: 8) {
                            ForEach([("dark", "Dark"), ("light", "Light")], id: \.0) { value, label in
                                Button {
                                    prefs.setTheme(value)
                                } label: {
                                    Text(label)
                                        .font(.system(size: 15, weight: prefs.theme == value ? .semibold : .regular))
                                        .foregroundStyle(prefs.theme == value ? GoodStyle.blue : GoodStyle.ink)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(prefs.theme == value ? GoodStyle.blue.opacity(0.08) : GoodStyle.card2)
                                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(prefs.theme == value ? GoodStyle.blue : GoodStyle.line, lineWidth: 1))
                                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(prefs.theme == value ? [.isSelected] : [])
                            }
                        }
                        Text("Text size")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        HStack(spacing: 8) {
                            ForEach([("small", "Small"), ("normal", "Normal"), ("large", "Large")], id: \.0) { value, label in
                                Button {
                                    prefs.setTextSize(value)
                                } label: {
                                    Text(label)
                                        .font(.system(size: 15, weight: prefs.textSize == value ? .semibold : .regular))
                                        .foregroundStyle(prefs.textSize == value ? GoodStyle.blue : GoodStyle.ink)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(prefs.textSize == value ? GoodStyle.blue.opacity(0.08) : GoodStyle.card2)
                                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(prefs.textSize == value ? GoodStyle.blue : GoodStyle.line, lineWidth: 1))
                                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(prefs.textSize == value ? [.isSelected] : [])
                            }
                        }
                    }
                    .padding(16)
                }
            }
        }
    }

    private var lastUpdatedText: String {
        if data.state == "failed" {
            if data.updatedMs != nil { return "Offline · " + goodLastUpdatedText(data.updatedMs) }
            return "Offline"
        }
        if data.state == "waking" && data.updatedMs == nil { return "Waking the wire" }
        return goodLastUpdatedText(data.updatedMs)
    }

    private var topBar: some View {
        HStack(spacing: 8) {
            GoodMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("Good Palantir")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                Text(lastUpdatedText)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 4)
            GoodBarButton(symbol: "magnifyingglass", label: "Search") {
                store.send(["type": "search"])
            }
            GoodBarButton(
                symbol: "bubble.left.and.bubble.right.fill",
                label: data.unread > 0 ? "Messages, \(data.unread) unread" : "Messages",
                badge: data.unread
            ) {
                store.send(["type": "messages"])
            }
            GoodBarButton(
                symbol: prefs.theme == "dark" ? "sun.max.fill" : "moon.fill",
                label: prefs.theme == "dark" ? "Switch to light mode" : "Switch to dark mode"
            ) {
                let next = prefs.toggleTheme()
                store.send(["type": "theme", "theme": next])
            }
            GoodBarButton(symbol: "square.grid.2x2.fill", label: "All screens") {
                showAllScreens = true
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var editBar: some View {
        HStack(spacing: 8) {
            editChip("Tabs", symbol: "rectangle.bottomthird.inset.filled") { showTabPicker = true }
            editChip("Cards", symbol: "square.grid.2x2") { showCardPicker = true }
            editChip("Look", symbol: "paintpalette.fill") { showLookPicker = true }
            editChip("Reset", symbol: "arrow.counterclockwise") {
                prefs.resetCards()
                prefs.resetTabs()
            }
            Spacer(minLength: 4)
            Text("Drag cards to reorder")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
                .lineLimit(1)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(GoodStyle.panel)
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private func editChip(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                Text(title).font(.system(size: 13, weight: .semibold))
            }
            .foregroundStyle(GoodStyle.ink)
            .padding(.horizontal, 10)
            .frame(minHeight: 34)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var pencilButton: some View {
        Button {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
                editing.toggle()
                if !editing { draggedCard = nil }
            }
        } label: {
            Image(systemName: editing ? "checkmark" : "pencil")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 50, height: 50)
                .background(
                    LinearGradient(
                        colors: editing ? [GoodStyle.green, GoodStyle.green.opacity(0.82)] : [GoodStyle.blue, GoodStyle.blueDeep],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .clipShape(Circle())
                .shadow(color: .black.opacity(0.28), radius: 10, x: 0, y: 5)
        }
        .buttonStyle(.plain)
        .padding(.trailing, 16)
        .padding(.bottom, 76)
        .accessibilityLabel(editing ? "Done editing dashboard" : "Edit dashboard")
    }

    @ViewBuilder
    private func cardView(_ card: GoodDashboardCard) -> some View {
        switch card {
        case .threatSummary: threatSummaryCard
        case .quickActions: quickActions
        case .messages: if data.unread > 0 { messagesCard }
        case .counts: countsRow
        case .headlines: headlinesCard
        case .earthquakes: earthquakesCard
        case .marketsEconomy: marketsEconomyCard
        }
    }

    private var threatSummaryCard: some View {
        let level = data.threatLevel.trimmingCharacters(in: .whitespacesAndNewlines)
        let narrative = data.threatNarrative.trimmingCharacters(in: .whitespacesAndNewlines)
        let tint = goodThreatColor(level)
        let doom = data.doomsdayClock
        return GoodCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(tint)
                        .frame(width: 9, height: 9)
                        .shadow(color: tint.opacity(0.65), radius: 5)
                    Text("THIELBOT'S THREAT SUMMARY")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.9)
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 4)
                    if let doom {
                        GoodPill(text: "\(doom.secondsToMidnight)s to midnight", tint: GoodStyle.amber)
                    }
                }
                if level.isEmpty {
                    GoodWaitingText()
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                        .minimumScaleFactor(0.7)
                        .lineLimit(2)
                } else {
                    Text(level)
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                        .minimumScaleFactor(0.7)
                        .lineLimit(2)
                }
                if !narrative.isEmpty {
                    Text(narrative)
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.ink.opacity(0.9))
                        .lineSpacing(3)
                        .lineLimit(showFullThreat ? nil : 5)
                    if narrative.count > 220 {
                        Button {
                            withAnimation(.easeOut(duration: 0.2)) { showFullThreat.toggle() }
                        } label: {
                            Text(showFullThreat ? "Show less" : "Show more")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(minHeight: 26)
                        }
                        .buttonStyle(.plain)
                    }
                } else if level.isEmpty {
                    Text("Good Palantir reads earthquakes, storms, wildfires, airspace and advisories. Refresh when the wire is quiet.")
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(3)
                }
                if !data.threatMeta.isEmpty || !data.threatMethod.isEmpty {
                    Text([
                        data.threatMeta,
                        data.threatMethod == "digest" ? "Deterministic digest" : (data.threatMethod == "model" ? "Model summary" : ""),
                    ].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
                if !data.threatHighlights.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("TOP DEVELOPMENTS")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(0.8)
                            .foregroundStyle(GoodStyle.dim)
                        ForEach(data.threatHighlights.prefix(5)) { highlight in
                            Button {
                                if !highlight.url.isEmpty { GoodLinks.open(highlight.url) }
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    HStack(alignment: .top, spacing: 8) {
                                        Text(highlight.title)
                                            .font(.system(size: 14, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .multilineTextAlignment(.leading)
                                        Spacer(minLength: 4)
                                        if highlight.riskScore >= 4 {
                                            Text("RISK \(Int(highlight.riskScore))/5")
                                                .font(.system(size: 9, weight: .heavy))
                                                .tracking(0.4)
                                                .foregroundStyle(GoodStyle.red)
                                                .padding(.horizontal, 5)
                                                .padding(.vertical, 3)
                                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(GoodStyle.red.opacity(0.55), lineWidth: 1))
                                        }
                                    }
                                    if !highlight.summary.isEmpty {
                                        Text(highlight.summary)
                                            .font(.system(size: 13))
                                            .foregroundStyle(GoodStyle.ink.opacity(0.85))
                                            .lineSpacing(2)
                                            .lineLimit(3)
                                            .multilineTextAlignment(.leading)
                                    }
                                    if !highlight.why.isEmpty || !highlight.source.isEmpty {
                                        Text(highlight.why.isEmpty ? highlight.source : highlight.why)
                                            .font(.system(size: 11, weight: .medium))
                                            .foregroundStyle(GoodStyle.dim)
                                            .lineLimit(2)
                                            .multilineTextAlignment(.leading)
                                    }
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                            .disabled(highlight.url.isEmpty)
                        }
                    }
                }
                if let doom {
                    Button {
                        GoodLinks.open(doom.sourceUrl)
                    } label: {
                        HStack(alignment: .top, spacing: 9) {
                            Image(systemName: "clock.fill")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.amber)
                                .padding(.top, 2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Doomsday Clock: \(doom.secondsToMidnight) seconds to midnight")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                Text([
                                    doom.setDateText.isEmpty ? "" : "Set \(doom.setDateText)",
                                    doom.nextAnnouncementText.isEmpty ? "" : "Next \(doom.nextAnnouncementText)",
                                    doom.source,
                                ].filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                    .multilineTextAlignment(.leading)
                            }
                            Spacer(minLength: 4)
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                                .padding(.top, 3)
                        }
                        .padding(10)
                        .background(GoodStyle.amber.opacity(0.10))
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
                if !data.webSources.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(data.webSources.prefix(5)) { source in
                                Button {
                                    GoodLinks.open(source.url)
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: "globe").font(.system(size: 10, weight: .semibold))
                                        Text(source.source.isEmpty ? source.title : source.source)
                                            .font(.system(size: 11, weight: .semibold))
                                            .lineLimit(1)
                                    }
                                    .foregroundStyle(GoodStyle.ink)
                                    .padding(.horizontal, 9)
                                    .frame(minHeight: 30)
                                    .background(GoodStyle.card2)
                                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                GoodPrimaryButton(title: "Ask ThielBot", symbol: "sparkles") {
                    store.send(["type": "thielbot"])
                }
                HStack(spacing: 10) {
                    GoodSecondaryButton(title: "Refresh", symbol: "arrow.clockwise") {
                        store.send(["type": "refresh"])
                    }
                    GoodSecondaryButton(title: "GPN news", symbol: "newspaper.fill") {
                        store.send(["type": "go", "path": "/news"])
                    }
                }
                .padding(.top, 1)
            }
        }
    }

    private var quickActions: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Quick actions")
            LazyVGrid(
                columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)],
                spacing: 10
            ) {
                GoodShortcut(
                    title: "Tools/Resources",
                    subtitle: "Tools and links",
                    symbol: "wrench.and.screwdriver.fill",
                    tint: GoodStyle.blue
                ) {
                    store.send(["type": "tools"])
                }
                GoodShortcut(
                    title: "ThielBot",
                    subtitle: "Ask the records",
                    symbol: "sparkles",
                    tint: GoodStyle.violet,
                    logo: "ThielBotLogo"
                ) {
                    store.send(["type": "thielbot"])
                }
                GoodShortcut(
                    title: "Batman Mode",
                    subtitle: data.cases == 1 ? "1 case" : "\(data.cases) cases",
                    symbol: "shield.lefthalf.filled",
                    tint: GoodStyle.green
                ) {
                    store.send(["type": "go", "path": "/batman/investigate"])
                }
                GoodShortcut(
                    title: "Settings",
                    subtitle: "Account and privacy",
                    symbol: "gearshape.fill",
                    tint: GoodStyle.amber
                ) {
                    store.send(["type": "go", "path": "/settings"])
                }
            }
        }
    }

    private var messagesCard: some View {
        GoodCard(padding: 14) {
            HStack(spacing: 12) {
                Image(systemName: "bubble.left.and.bubble.right.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 42, height: 42)
                    .background(GoodStyle.blue.opacity(0.15))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Messages")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                    Text(data.unread == 1 ? "1 unread message" : "\(data.unread) unread messages")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 6)
                Button {
                    store.send(["type": "messages"])
                } label: {
                    Text("Open")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 38)
                        .background(GoodStyle.blue.opacity(0.06))
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.blue, lineWidth: 1))
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var countsRow: some View {
        HStack(spacing: 10) {
            GoodCountPill(value: "\(data.cases)", label: "Cases", tint: GoodStyle.green) {
                store.send(["type": "go", "path": "/batman/investigate"])
            }
            GoodCountPill(value: "\(data.saved)", label: "Saved", tint: GoodStyle.amber) {
                store.send(["type": "go", "path": "/settings"])
            }
            GoodCountPill(value: "\(data.unread)", label: "Unread", tint: GoodStyle.blue) {
                store.send(["type": "messages"])
            }
        }
    }

    private var headlinesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Headlines", trailing: "All of GPN") {
                store.send(["type": "go", "path": "/news"])
            }
            GoodCard(padding: 0) {
                if data.headlines.isEmpty {
                    GoodEmptyLine(text: "No headlines yet.")
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                } else {
                    VStack(spacing: 0) {
                        ForEach(data.headlines) { row in
                            Button {
                                GoodLinks.open(row.url)
                            } label: {
                                HStack(alignment: .top, spacing: 10) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(row.title)
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .multilineTextAlignment(.leading)
                                            .lineLimit(3)
                                        HStack(spacing: 5) {
                                            Text(row.source.isEmpty ? "GPN" : row.source)
                                                .font(.system(size: 12, weight: .medium))
                                                .foregroundStyle(GoodStyle.blue)
                                            if let ms = row.timeMs, ms > 0 {
                                                Text("· \(gpDateText(ms)) ago")
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(GoodStyle.dim)
                                            }
                                        }
                                    }
                                    Spacer(minLength: 6)
                                    Image(systemName: "arrow.up.right")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(GoodStyle.dim)
                                        .padding(.top, 3)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 13)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if row.id != data.headlines.last?.id {
                                Rectangle()
                                    .fill(GoodStyle.line)
                                    .frame(height: 1)
                                    .padding(.leading, 16)
                            }
                        }
                    }
                }
            }
        }
    }

    private var earthquakesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Earthquakes")
            GoodCard {
                VStack(alignment: .leading, spacing: 10) {
                    Text(data.hazards.isEmpty
                        ? "Nothing on the wire right now."
                        : "Recent earthquakes on the live feeds.")
                        .font(.system(size: 14))
                        .foregroundStyle(GoodStyle.dim)
                    if !data.hazards.isEmpty {
                        ForEach(data.hazards) { hazard in
                            HStack(spacing: 10) {
                                Text(hazard.magnitude.isEmpty ? "M —" : hazard.magnitude)
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(GoodStyle.amber)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(GoodStyle.amber.opacity(0.10))
                                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.amber.opacity(0.6), lineWidth: 1))
                                Text(hazard.title)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(2)
                                Spacer(minLength: 6)
                                if let ms = hazard.timeMs, ms > 0 {
                                    Text(gpDateText(ms))
                                        .font(.system(size: 11))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private var marketsEconomyCard: some View {
        let indicators = data.economy?.indicators ?? []
        let markets = data.markets
        let gas = data.gas
        return VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Markets & Economy")
            GoodCard {
                VStack(alignment: .leading, spacing: 12) {
                    if markets.isEmpty && gas == nil && indicators.isEmpty {
                        Text("Economic data is not available right now.")
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    if !markets.isEmpty {
                        VStack(spacing: 7) {
                            ForEach(markets) { quote in
                                HStack(spacing: 8) {
                                    Text(quote.symbol)
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(GoodStyle.ink)
                                    Spacer(minLength: 4)
                                    Text(quote.price)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .monospacedDigit()
                                    if !quote.change.isEmpty {
                                        Text(quote.change)
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(quote.positive ? GoodStyle.green : GoodStyle.red)
                                            .monospacedDigit()
                                    }
                                }
                            }
                        }
                    }
                    if let gas {
                        HStack(spacing: 8) {
                            Image(systemName: "fuelpump.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(GoodStyle.amber)
                            Text("US gasoline average")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                            Spacer(minLength: 4)
                            Text(gas.national)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            if !gas.weekEnding.isEmpty {
                                Text(gas.weekEnding)
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(1)
                            }
                        }
                    }
                    if !indicators.isEmpty {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                            ForEach(indicators) { row in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.label)
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.75)
                                    Text(row.display)
                                        .font(.system(size: 19, weight: .bold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .monospacedDigit()
                                    if !row.date.isEmpty {
                                        Text(row.date)
                                            .font(.system(size: 10))
                                            .foregroundStyle(GoodStyle.dim)
                                            .lineLimit(1)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(10)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }
                    }
                    if let economy = data.economy, !economy.source.isEmpty {
                        Button {
                            GoodLinks.open(economy.sourceUrl)
                        } label: {
                            Text(economy.source)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(GoodStyle.blue)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var footer: some View {
        VStack(spacing: 7) {
            HStack(spacing: 6) {
                GoodMark(height: 16)
                Text("Good Palantir")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 6)
        }
    }

    private func pickerSheet<Content: View>(
        title: String,
        subtitle: String,
        onDone: @escaping () -> Void,
        @ViewBuilder content: () -> Content
    ) -> some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodSheetHeader(title: title, subtitle: subtitle, onDone: onDone)
                content()
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}

private struct GoodAvatars {
    // Kept only for the old reference; new views use GoodAvatar directly.
}

private struct GoodEditableCard<Content: View>: View {
    let card: GoodDashboardCard
    @ObservedObject var prefs: GoodLayoutPrefs
    let editing: Bool
    @Binding var dragged: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        Group {
            if editing {
                content()
                    .goodWiggle(true)
                    .overlay(alignment: .topTrailing) {
                        Button {
                            prefs.setCardHidden(card.rawValue, hidden: true)
                        } label: {
                            Image(systemName: "minus.circle.fill")
                                .font(.system(size: 23, weight: .semibold))
                                .foregroundStyle(GoodStyle.red, .white)
                                .shadow(color: .black.opacity(0.25), radius: 3, x: 0, y: 1)
                        }
                        .buttonStyle(.plain)
                        .padding(8)
                        .accessibilityLabel("Hide \(card.title)")
                    }
                    .overlay(alignment: .bottomTrailing) {
                        Image(systemName: "line.3.horizontal")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(8)
                            .background(GoodStyle.card.opacity(0.9))
                            .clipShape(Circle())
                            .padding(8)
                            .accessibilityHidden(true)
                    }
                    .onDrag {
                        dragged = card.rawValue
                        return NSItemProvider(object: card.rawValue as NSString)
                    }
                    .onDrop(
                        of: [UTType.text],
                        delegate: GoodCardDropDelegate(target: card, prefs: prefs, dragged: $dragged)
                    )
            } else {
                content()
            }
        }
    }
}

private struct GoodCardDropDelegate: DropDelegate {
    let target: GoodDashboardCard
    let prefs: GoodLayoutPrefs
    @Binding var dragged: String?

    func dropEntered(info: DropInfo) {
        guard let moving = dragged, moving != target.rawValue else { return }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
            prefs.moveCard(moving, before: target.rawValue)
        }
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        dragged = nil
        return true
    }
}

struct GoodCountPill: View {
    let value: String
    let label: String
    let tint: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Text(value)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(tint)
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .textCase(.uppercase)
                    .tracking(0.5)
            }
            .frame(maxWidth: .infinity, minHeight: 70)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

struct GoodTabBar: View {
    let selected: Int
    let onSelect: (Int) -> Void

    private let items: [(symbol: String, label: String)] = [
        ("house.fill", "Home"),
        ("map.fill", "Maps"),
        ("newspaper.fill", "News"),
        ("shield.lefthalf.filled", "Batman"),
        ("person.crop.circle.fill", "Account"),
    ]

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                Button {
                    onSelect(index)
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: item.symbol)
                            .font(.system(size: 19, weight: index == selected ? .semibold : .regular))
                            .foregroundStyle(index == selected ? GoodStyle.blue : GoodStyle.dim)
                        Text(item.label)
                            .font(.system(size: 10, weight: index == selected ? .semibold : .medium))
                            .foregroundStyle(index == selected ? GoodStyle.blue : GoodStyle.dim)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.label)
                .accessibilityAddTraits(index == selected ? [.isSelected] : [])
            }
        }
        .padding(.top, 6)
        .padding(.bottom, 2)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

// MARK: - Tools and Resources

struct GoodToolsRoot: View {
    @ObservedObject var store: GoodToolsStore
    let onClose: () -> Void

    @State private var query = ""
    @State private var expanded: Set<String> = []
    @AppStorage("goodpalantir.tools.favorites.v1") private var favoritesRaw = ""
    @State private var category = 0
    @State private var showDropPicker = false
    @State private var dropData: Data?
    @State private var dropName = ""
    @State private var dropSize = 0
    @State private var dropExpiry = 1
    @State private var dropLocalError = ""
    @State private var copied = false

    private let categories = ["All", "Favorites", "Tracking", "Maps", "Media", "Search", "Other"]
    private let dropExpiries = [60 * 60 * 1000, 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000]

    private var data: GoodToolsData { store.data }

    private var favorites: Set<String> {
        Set(favoritesRaw.split(separator: ",").map(String.init))
    }

    private func toggleFavorite(_ id: String) {
        var next = favorites
        if next.contains(id) { next.remove(id) } else { next.insert(id) }
        favoritesRaw = next.sorted().joined(separator: ",")
    }

    private func categoryOf(_ tool: GoodTool) -> String {
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") || id.contains("flight") || id.contains("radio") || id.contains("ship") || id.contains("marine") || id.contains("antenna") || id.contains("gps") || id.contains("satellite") {
            return "Tracking"
        }
        if id.contains("map") || id.contains("nuke") || id.contains("missile") || id.contains("rail") || id.contains("geofind") || id.contains("earth") {
            return "Maps"
        }
        if id.contains("forensics") || id.contains("video") || id.contains("youtube") || id.contains("photo") || id.contains("image") || id.contains("media") {
            return "Media"
        }
        if id.contains("search") || id.contains("dork") {
            return "Search"
        }
        return "Other"
    }

    private var visibleTools: [GoodTool] {
        tools.filter { tool in
            switch category {
            case 1: return favorites.contains(tool.id)
            case 2: return categoryOf(tool) == "Tracking"
            case 3: return categoryOf(tool) == "Maps"
            case 4: return categoryOf(tool) == "Media"
            case 5: return categoryOf(tool) == "Search"
            case 6: return categoryOf(tool) == "Other"
            default: return true
            }
        }
    }

    private var needle: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private var tools: [GoodTool] {
        guard !needle.isEmpty else { return data.tools }
        return data.tools.filter { "\($0.title) \($0.desc)".lowercased().contains(needle) }
    }

    private var sections: [GoodSection] {
        guard !needle.isEmpty else { return data.sections }
        return data.sections.compactMap { section in
            if section.title.lowercased().contains(needle) { return section }
            let links = section.links.filter { "\($0.name) \($0.desc)".lowercased().contains(needle) }
            if links.isEmpty { return nil }
            return GoodSection(id: section.id, title: section.title, links: links, raw: section.raw)
        }
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                searchField
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 4)
                GoodSegmentedBar(items: categories, selection: $category)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        secureDropSection
                        toolsSection
                        resourcesSection
                        Text("Tools open on their own site or in this app. Links open in Safari.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 4)
                            .padding(.top, 2)
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 28)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .fileImporter(isPresented: $showDropPicker, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
            dropLocalError = ""
            guard case .success(let urls) = result, let url = urls.first else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let picked = try? Data(contentsOf: url) else {
                dropLocalError = "That file could not be read."
                return
            }
            if picked.isEmpty {
                dropLocalError = "That file is empty."
                return
            }
            if picked.count > 5 * 1024 * 1024 {
                dropLocalError = "Keep secure drops at 5 MB or less."
                return
            }
            dropData = picked
            dropName = url.lastPathComponent
            dropSize = picked.count
        }
        .onChange(of: data.secureDrop.link) { next in
            if !next.isEmpty {
                dropData = nil
                dropName = ""
                dropSize = 0
                copied = false
            }
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            GoodMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("Tools/Resources")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("\(data.tools.count) tools · \(data.sections.count) link groups")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onClose)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            TextField("Search tools and links", text: $query)
                .textFieldStyle(.plain)
                .foregroundStyle(GoodStyle.ink)
                .tint(GoodStyle.blue)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.dim)
                        .frame(width: 34, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .frame(minHeight: 46)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(GoodStyle.line, lineWidth: 1)
        )
    }


    private var secureDropSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Secure Drop", trailing: nil)
            GoodCard {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Encrypt a file on this phone, upload only the ciphertext and share a link. The key stays in the link fragment and never reaches the server. Files up to 5 MB; drops expire automatically.")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(2)
                    if !data.secureDrop.signedIn {
                        Text("Sign in to create a secure drop. Opening a drop link works without an account.")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(GoodStyle.amber)
                    } else {
                        if !data.secureDrop.canUpload && !data.secureDrop.message.isEmpty {
                            Text(data.secureDrop.message)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.amber)
                                .lineSpacing(2)
                        }
                        Picker("Expires after", selection: $dropExpiry) {
                            Text("1 hour").tag(0)
                            Text("24 hours").tag(1)
                            Text("7 days").tag(2)
                        }
                        .pickerStyle(.segmented)
                        GoodSecondaryButton(title: "Choose file", symbol: "folder") {
                            dropLocalError = ""
                            showDropPicker = true
                        }
                        if !dropName.isEmpty {
                            Text("\(dropName) · \(max(1, dropSize / 1024)) KB")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(2)
                        }
                        if dropData != nil {
                            GoodPrimaryButton(title: data.secureDrop.busy ? "Encrypting…" : "Create encrypted drop", symbol: "lock.doc.fill") {
                                createDrop()
                            }
                            .disabled(data.secureDrop.busy || !data.secureDrop.canUpload)
                            .opacity(data.secureDrop.busy || !data.secureDrop.canUpload ? 0.55 : 1)
                        }
                        if !dropLocalError.isEmpty {
                            Text(dropLocalError)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.red)
                        }
                        if !data.secureDrop.error.isEmpty {
                            Text(data.secureDrop.error)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.red)
                        }
                        if data.secureDrop.busy {
                            GoodLoadingBar(text: "Encrypting secure drop", compact: true)
                        }
                        if !data.secureDrop.link.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Share this link (the key stays in the fragment):")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                                Text(data.secureDrop.link)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.ink)
                                    .textSelection(.enabled)
                                HStack(spacing: 8) {
                                    GoodSecondaryButton(title: copied ? "Copied" : "Copy link", symbol: "doc.on.doc") {
                                        UIPasteboard.general.string = data.secureDrop.link
                                        copied = true
                                    }
                                    GoodSecondaryButton(title: "Open link", symbol: "arrow.up.right.square") {
                                        GoodLinks.open(data.secureDrop.link)
                                    }
                                }
                                GoodSecondaryButton(title: "Make another", symbol: "arrow.counterclockwise") {
                                    store.send(["type": "secureDropClear"])
                                }
                                Text("Keep the link private: anyone who has it can decrypt the file until it expires.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineSpacing(2)
                            }
                        }
                    }
                }
                .padding(14)
            }
        }
    }

    private func createDrop() {
        guard let picked = dropData else {
            dropLocalError = "Pick a file to encrypt."
            return
        }
        guard data.secureDrop.canUpload else {
            dropLocalError = data.secureDrop.message.isEmpty ? "Uploads are paused." : data.secureDrop.message
            return
        }
        dropLocalError = ""
        let index = max(0, min(dropExpiries.count - 1, dropExpiry))
        store.send([
            "type": "secureDrop",
            "name": dropName.isEmpty ? "Secure drop.bin" : dropName,
            "mime": "application/octet-stream",
            "dataBase64": picked.base64EncodedString(),
            "expiresInMs": dropExpiries[index],
        ])
    }

    private var toolsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: category == 1 ? "Favorites" : "Tools", trailing: needle.isEmpty && category == 0 ? nil : "\(visibleTools.count) shown")
            if visibleTools.isEmpty {
                GoodCard { GoodEmptyLine(text: category == 1 ? "No favorites yet. Tap the star on a tool to keep it here." : "No tools match that search.") }
            } else {
                ForEach(visibleTools) { tool in
                    HStack(spacing: 2) {
                        Button {
                            open(tool)
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: toolSymbol(tool))
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(toolTint(tool))
                                    .frame(width: 42, height: 42)
                                    .background(toolTint(tool).opacity(0.15))
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(tool.title)
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .lineLimit(1)
                                    Text(tool.desc)
                                        .font(.system(size: 13))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 4)
                                Image(systemName: tool.isForensics ? "chevron.right" : "arrow.up.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.leading, 14)
                            .padding(.vertical, 14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Button {
                            toggleFavorite(tool.id)
                        } label: {
                            Image(systemName: favorites.contains(tool.id) ? "star.fill" : "star")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(favorites.contains(tool.id) ? GoodStyle.amber : GoodStyle.dim)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(favorites.contains(tool.id) ? "Remove \(tool.title) from favorites" : "Add \(tool.title) to favorites")
                        .padding(.trailing, 6)
                    }
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                }
            }
        }
    }

    private var resourcesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Resources", trailing: needle.isEmpty ? nil : "\(sections.count) groups")
            if sections.isEmpty {
                GoodCard { GoodEmptyLine(text: "No links match that search.") }
            } else {
                ForEach(sections) { section in
                    VStack(spacing: 0) {
                        Button {
                            toggle(section.id)
                        } label: {
                            HStack(spacing: 8) {
                                Text(section.title.replacingOccurrences(
                                    of: "^[^A-Za-z0-9]+",
                                    with: "",
                                    options: .regularExpression
                                ))
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                                Spacer(minLength: 6)
                                Text("\(section.links.count)")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                                Image(systemName: isOpen(section.id) ? "chevron.up" : "chevron.down")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if isOpen(section.id) {
                            Rectangle().fill(GoodStyle.line).frame(height: 1)
                            ForEach(section.links) { link in
                                Button {
                                    GoodLinks.open(link.url)
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(link.name)
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(GoodStyle.ink)
                                                .multilineTextAlignment(.leading)
                                            if !link.desc.isEmpty {
                                                Text(link.desc)
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(GoodStyle.dim)
                                                    .lineLimit(2)
                                                    .multilineTextAlignment(.leading)
                                            }
                                        }
                                        Spacer(minLength: 6)
                                        Image(systemName: "arrow.up.right")
                                            .font(.system(size: 11, weight: .semibold))
                                            .foregroundStyle(GoodStyle.dim)
                                            .padding(.top, 2)
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 11)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                if link.id != section.links.last?.id {
                                    Rectangle()
                                        .fill(GoodStyle.line)
                                        .frame(height: 1)
                                        .padding(.leading, 16)
                                }
                            }
                        }
                    }
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                }
            }
        }
    }

    private func isOpen(_ id: String) -> Bool {
        !needle.isEmpty || expanded.contains(id)
    }

    private func toggle(_ id: String) {
        if expanded.contains(id) {
            expanded.remove(id)
        } else {
            expanded.insert(id)
        }
    }

    private func open(_ tool: GoodTool) {
        if tool.isForensics {
            store.send(["type": "forensics"])
            return
        }
        let target = tool.embedUrl.isEmpty ? tool.apiDocsUrl : tool.embedUrl
        GoodLinks.open(target)
    }

    private func toolSymbol(_ tool: GoodTool) -> String {
        if tool.isForensics { return "waveform.and.magnifyingglass" }
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") || id.contains("flight") { return "airplane" }
        if id.contains("map") { return "map.fill" }
        if id.contains("nuke") || id.contains("missile") { return "bolt.fill" }
        if id.contains("search") || id.contains("dork") { return "magnifyingglass" }
        if id.contains("radio") || id.contains("sonde") { return "antenna.radiowaves.left.and.right" }
        if id.contains("weather") || id.contains("ventusky") { return "cloud.sun.fill" }
        if id.contains("video") || id.contains("youtube") { return "play.rectangle.fill" }
        if id.contains("land") || id.contains("native") { return "globe.americas.fill" }
        return "safari.fill"
    }

    private func toolTint(_ tool: GoodTool) -> Color {
        if tool.isForensics { return GoodStyle.green }
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") { return GoodStyle.blue }
        if id.contains("nuke") || id.contains("missile") { return GoodStyle.red }
        if id.contains("map") { return GoodStyle.amber }
        return GoodStyle.violet
    }
}

// MARK: - ThielBot

struct GoodCitation: Identifiable, Equatable {
    let id: String
    let title: String
    let url: String
    let source: String
}

struct GoodChatTurn: Identifiable, Equatable {
    let id: String
    let mine: Bool
    let text: String
    let cites: [GoodCitation]
}

final class GoodThielBotStore: ObservableObject {
    let apiBase: String
    @Published var turns: [GoodChatTurn] = []
    @Published var pending = false

    init(apiBase: String) {
        let trimmed = apiBase.trimmingCharacters(in: .whitespacesAndNewlines)
        self.apiBase = trimmed.isEmpty ? "https://supermap-api.onrender.com" : trimmed
    }

    @MainActor
    func ask(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !pending else { return }
        turns.append(GoodChatTurn(id: UUID().uuidString, mine: true, text: question, cites: []))
        pending = true
        let base = apiBase.hasSuffix("/") ? String(apiBase.dropLast()) : apiBase
        guard let url = URL(string: base + "/api/desk/ask") else {
            pending = false
            turns.append(GoodChatTurn(id: UUID().uuidString, mine: false, text: "The desk address is not valid.", cites: []))
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 25
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["question": question, "k": 10])

        Task { [weak self] in
            var answer = ""
            var cites: [GoodCitation] = []
            var failed = false
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
                answer = gpString(json["answer"]).trimmingCharacters(in: .whitespacesAndNewlines)
                if status < 200 || status >= 300 || answer.isEmpty {
                    failed = true
                } else {
                    let rows = Array((json["cited"] as? [[String: Any]] ?? []).prefix(8))
                    cites = rows.enumerated().map { index, row in
                        GoodCitation(
                            id: "cite-\(index)-\(gpString(row["id"]))",
                            title: gpString(row["title"]).isEmpty ? "Record" : gpString(row["title"]),
                            url: gpString(row["url"]),
                            source: gpString(row["source"])
                        )
                    }
                }
            } catch {
                failed = true
            }
            await MainActor.run {
                guard let self else { return }
                self.pending = false
                if failed {
                    self.turns.append(GoodChatTurn(
                        id: UUID().uuidString,
                        mine: false,
                        text: "The desk did not answer. Try again in a moment.",
                        cites: []
                    ))
                } else {
                    self.turns.append(GoodChatTurn(
                        id: UUID().uuidString,
                        mine: false,
                        text: answer,
                        cites: cites
                    ))
                }
            }
        }
    }
}

struct GoodThielBotRoot: View {
    @ObservedObject var store: GoodThielBotStore
    let onClose: () -> Void

    @State private var draft = ""
    @FocusState private var focused: Bool

    private let starters = [
        "What changed in Ukraine this week?",
        "Which sources reported the latest strikes?",
        "Where is the highest risk place in the records?",
    ]

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 20) {
                            if store.turns.isEmpty { emptyState }
                            ForEach(store.turns) { turn in
                                GoodTurnView(turn: turn)
                            }
                            if store.pending { thinkingRow }
                            Color.clear.frame(height: 1).id("thielbot-bottom")
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 18)
                        .padding(.bottom, 20)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: store.turns.count) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                    .onChange(of: store.pending) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                }
                composer
            }
        }
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !store.pending
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            Image(systemName: "sparkle")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 34, height: 34)
                .background(
                    LinearGradient(
                        colors: [GoodStyle.violet, Color(gpHex: 0x4E36C9)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text("ThielBot")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Answers from published records")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onClose)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                Text("What do you want to know?")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Ask about a place, a person, a source or a theater. Every answer cites the published records it was read from.")
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
            }
            VStack(spacing: 8) {
                ForEach(starters, id: \.self) { starter in
                    Button {
                        send(starter)
                    } label: {
                        HStack(spacing: 8) {
                            Text(starter)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 6)
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 13)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(GoodStyle.line, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.top, 8)
    }

    private var thinkingRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "sparkle")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(GoodStyle.blue)
                .frame(width: 28, height: 28)
                .background(GoodStyle.card2)
                .clipShape(Circle())
            HStack(spacing: 8) {
                GoodLoadingBar(text: "Loading")
                    .controlSize(.small)
                    .tint(GoodStyle.dim)
                Text("Reading the records")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.top, 4)
        }
    }

    private var composer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Ask about published records", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .foregroundStyle(GoodStyle.ink)
                    .tint(GoodStyle.blue)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit { send(draft) }
                    .padding(.vertical, 10)
                Button {
                    send(draft)
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(canSend ? GoodStyle.blue : GoodStyle.card2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .padding(.vertical, 4)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
            .padding(.horizontal, 12)
            .padding(.top, 8)
            .padding(.bottom, 8)
        }
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
    }

    private func send(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !store.pending else { return }
        draft = ""
        store.ask(question)
    }
}

private struct GoodTurnView: View {
    let turn: GoodChatTurn

    var body: some View {
        if turn.mine {
            HStack {
                Spacer(minLength: 48)
                Text(turn.text)
                    .font(.system(size: 16))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 15)
                    .padding(.vertical, 11)
                    .background(
                        LinearGradient(
                            colors: [GoodStyle.blue, GoodStyle.blueDeep],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .clipShape(UnevenRoundedRectangle(
                        cornerRadii: RectangleCornerRadii(
                            topLeading: 20,
                            bottomLeading: 20,
                            bottomTrailing: 6,
                            topTrailing: 20
                        ),
                        style: .continuous
                    ))
            }
        } else {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "sparkle")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 28, height: 28)
                    .background(GoodStyle.card2)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 10) {
                    Text(turn.text)
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.ink)
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !turn.cites.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("READ FROM")
                                .font(.system(size: 10, weight: .heavy))
                                .tracking(1)
                                .foregroundStyle(GoodStyle.dim)
                            ForEach(turn.cites) { cite in
                                GoodCitationButton(cite: cite)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct GoodCitationButton: View {
    let cite: GoodCitation

    var body: some View {
        Button {
            GoodLinks.open(cite.url)
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "link")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                VStack(alignment: .leading, spacing: 1) {
                    Text(cite.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(1)
                    if !cite.source.isEmpty {
                        Text(cite.source)
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .disabled(cite.url.isEmpty)
    }
}

// MARK: - Messenger

struct GoodAvatar: View {
    let emoji: String
    var size: CGFloat = 48
    var presence: String = ""
    var photoURL: String = ""

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                if !photoURL.isEmpty, let url = URL(string: photoURL) {
                    AsyncImage(url: url) { phase in
                        switch phase {
                        case .success(let image):
                            image.resizable().scaledToFill()
                        default:
                            emojiFace
                        }
                    }
                } else {
                    emojiFace
                }
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
            .overlay(Circle().strokeBorder(GoodStyle.line, lineWidth: 1))
            if !presence.isEmpty {
                Circle()
                    .fill(goodPresenceColor(presence))
                    .frame(width: size * 0.27, height: size * 0.27)
                    .overlay(Circle().strokeBorder(GoodStyle.bg, lineWidth: 2))
            }
        }
    }

    private var emojiFace: some View {
        Text(emoji.isEmpty ? "◈" : emoji)
            .font(.system(size: size * 0.48))
            .frame(width: size, height: size)
            .background(
                LinearGradient(
                    colors: [GoodStyle.card2, GoodStyle.card],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
    }
}

/// Turn URLs in a message (x.com posts included) into tappable links.
func goodLinkedMessageText(_ raw: String) -> AttributedString {
    let text = raw
    var output = AttributedString(text)
    guard let regex = try? NSRegularExpression(pattern: #"https?://[^\s<>\"]+|(?:www\.)?(?:x\.com|twitter\.com)/[^\s<>\"]+"#, options: [.caseInsensitive]) else {
        return output
    }
    let ns = text as NSString
    let matches = regex.matches(in: text, options: [], range: NSRange(location: 0, length: ns.length))
    for match in matches {
        guard match.range.location != NSNotFound,
              let swiftRange = Range(match.range, in: text),
              let attrRange = Range(swiftRange, in: output) else { continue }
        var token = String(text[swiftRange])
        token = token.trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?)\"'"))
        var href = token
        if !href.lowercased().hasPrefix("http://") && !href.lowercased().hasPrefix("https://") {
            href = "https://" + href
        }
        if let url = URL(string: href) {
            output[attrRange].link = url
            output[attrRange].underlineStyle = Text.LineStyle(pattern: .solid)
        }
    }
    return output
}

private func goodThreadStamp(_ ms: Double) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    if Calendar.current.isDateInToday(date) {
        return date.formatted(date: .omitted, time: .shortened)
    }
    return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
}

struct GoodMessengerRoot: View {
    @ObservedObject var store: GoodMessengerStore
    let onClose: () -> Void

    @State private var query = ""
    @State private var chatSearch = ""
    @State private var showChatSearch = false
    @State private var draft = ""
    @FocusState private var composerFocused: Bool
    @State private var tab = 0
    @State private var showGroupSheet = false
    @State private var showRoomSheet = false
    @State private var showSettings = false
    @State private var profile: GoodProfileTarget?
    @State private var photoPick: PhotosPickerItem?
    @State private var showFileImporter = false
    @State private var recorder = GoodVoiceRecorder()
    @State private var recording = false
    @State private var recordSeconds = 0.0
    @State private var sendingMedia = false
    @State private var mediaError = ""
    @State private var showNewMenu = false
    @AppStorage("goodpalantir.messenger.readReceipts") private var readReceipts = true
    @AppStorage("goodpalantir.messenger.typing") private var typingOn = true
    @AppStorage("goodpalantir.messenger.mediaGallery") private var mediaAuto = true
    @State private var lastTypingSent = Date.distantPast
    private let recordTimer = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()

    private var data: GoodMessengerData { store.data }

    private var active: GoodConversation? {
        guard let id = data.activeId, !id.isEmpty else { return nil }
        return data.conversations.first { $0.id == id } ?? data.rooms.first { $0.id == id }
    }

    private var requests: [GoodConversation] {
        data.conversations.filter(\.request)
    }

    private var chats: [GoodConversation] {
        data.conversations.filter { !$0.request && !$0.archived && !($0.isRoom && !$0.joined && !$0.publicRoom) }
            .filter { row in
                // A public room is listed under Rooms until joined; once joined it stays in Chats.
                !(row.isRoom && !row.joined)
            }
    }

    private var archivedChats: [GoodConversation] {
        data.conversations.filter { !$0.request && $0.archived }
    }

    private var rooms: [GoodConversation] {
        var seen = Set<String>()
        var out: [GoodConversation] = []
        for row in data.rooms + data.conversations.filter({ $0.isRoom }) {
            if seen.contains(row.id) { continue }
            seen.insert(row.id)
            out.append(row)
        }
        return out
    }

    private var rendered: [GoodMessage] {
        let needle = chatSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let rows = data.messages
        guard !needle.isEmpty else { return rows }
        return rows.filter {
            "\($0.body) \($0.senderName) \($0.mediaName) \($0.itemTitle)".lowercased().contains(needle)
        }
    }

    private var filteredChats: [GoodConversation] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return chats }
        return chats.filter { "\($0.name) \($0.handle) \($0.lastBody) \($0.tagline)".lowercased().contains(needle) }
    }

    private var filteredRequests: [GoodConversation] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return requests }
        return requests.filter { "\($0.name) \($0.lastBody)".lowercased().contains(needle) }
    }

    private var filteredArchived: [GoodConversation] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return archivedChats }
        return archivedChats.filter { "\($0.name) \($0.handle) \($0.lastBody)".lowercased().contains(needle) }
    }

    private var filteredRooms: [GoodConversation] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return rooms }
        return rooms.filter { "\($0.name) \($0.description) \($0.lastBody)".lowercased().contains(needle) }
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if let active {
                    thread(active)
                } else {
                    list
                }
            }
        }
        .onChange(of: data.activeId) { next in
            draft = ""
            chatSearch = ""
            showChatSearch = false
            if next != nil {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    composerFocused = true
                }
            } else {
                composerFocused = false
            }
        }
        .sheet(isPresented: $showGroupSheet) {
            GoodNewGroupSheet(store: store) { showGroupSheet = false }
                .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .sheet(isPresented: $showRoomSheet) {
            GoodNewRoomSheet(store: store) { showRoomSheet = false }
                .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .sheet(isPresented: $showSettings) {
            GoodMessageSettingsSheet(store: store, conversation: active, readReceipts: $readReceipts, typingOn: $typingOn, mediaAuto: $mediaAuto)
                .presentationDetents([.medium, .large])
                .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .sheet(item: $profile) { target in
            GoodProfileSheet(
                target: target,
                myName: data.meName,
                myEmoji: data.meEmoji,
                messages: data.messages,
                onMessage: {
                    profile = nil
                    if target.person != nil && (active == nil || active?.id != target.conversationId) {
                        store.send(["type": "openPerson", "person": target.person?.payload ?? [:]])
                    }
                },
                onOpenProfile: { person in
                    store.send(["type": "openProfile", "person": person.payload])
                },
                onClose: { profile = nil }
            )
            .presentedColorScheme()
        }
        .onChange(of: photoPick) { item in
            guard let item else { return }
            sendPhoto(item)
            photoPick = nil
        }
        .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
            if case .success(let urls) = result, let url = urls.first {
                sendFile(url)
            }
        }
        .onReceive(recordTimer) { _ in
            guard recording else { return }
            if recorder.elapsed >= 30 {
                recordSeconds = 30
                toggleRecording()
            } else {
                recordSeconds = recorder.elapsed
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 10) {
            if let active {
                Button {
                    store.send(["type": "back"])
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 40, height: 40)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Chats")
                Button {
                    openProfile(for: active)
                } label: {
                    GoodAvatar(emoji: active.emoji, size: 38, presence: active.isDirect ? active.presence : "", photoURL: active.members.first?.photoURL ?? "")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Open \(active.name)'s profile")
                Button {
                    openProfile(for: active)
                } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(active.name)
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        Text(activeSubtitle(active))
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)
                GoodBarButton(symbol: showChatSearch ? "xmark.circle.fill" : "magnifyingglass", label: showChatSearch ? "Close chat search" : "Search this chat") {
                    showChatSearch.toggle()
                    if !showChatSearch { chatSearch = "" }
                }
                GoodBarButton(symbol: "gearshape.fill", label: "Message settings") { showSettings = true }
                GoodBarButton(symbol: "xmark", label: "Close Messenger") { onClose() }
            } else {
                GoodMark()
                VStack(alignment: .leading, spacing: 1) {
                    Text("Messages")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Text("Good Palantir Messenger")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 6)
                Menu {
                    Button {
                        store.send(["type": "clearPeople"])
                        showGroupSheet = true
                    } label: {
                        Label("New group chat", systemImage: "person.2.fill")
                    }
                    Button {
                        store.send(["type": "clearPeople"])
                        showRoomSheet = true
                    } label: {
                        Label("New public room", systemImage: "globe")
                    }
                    Button {
                        store.send(["type": "clearPeople"])
                    } label: {
                        Label("Find people", systemImage: "magnifyingglass")
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 40, height: 40)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
                .accessibilityLabel("New chat, group or room")
                GoodBarButton(symbol: "gearshape.fill", label: "Message settings") { showSettings = true }
                GoodBarButton(symbol: "xmark", label: "Close Messenger") { onClose() }
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private func activeSubtitle(_ row: GoodConversation) -> String {
        if !data.typing.isEmpty {
            return data.typing.count == 1 ? "\(data.typing[0]) is typing…" : "\(data.typing.count) people are typing…"
        }
        if row.isRoom { return "Public room · \(row.memberCount) member\(row.memberCount == 1 ? "" : "s")" }
        if row.isGroup { return "Group · \(row.memberCount) member\(row.memberCount == 1 ? "" : "s")" }
        return "\(goodPresenceLabel(row.presence)) · @\(row.handle)"
    }

    // MARK: List

    private var list: some View {
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 8)
            GoodSegmentedBar(items: ["Chats", "Requests\(requests.isEmpty ? "" : " (\(requests.count))")", "Rooms"], selection: $tab)
                .padding(.horizontal, 14)
                .padding(.bottom, 8)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if data.searching {
                        HStack(spacing: 8) {
                            GoodLoadingBar(text: "Looking for people")
                                .frame(maxWidth: 220)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    }
                    if !data.people.isEmpty {
                        Text("PEOPLE")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(1)
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 16)
                            .padding(.top, 8)
                            .padding(.bottom, 4)
                        ForEach(data.people) { person in
                            Button {
                                store.send(["type": "openPerson", "person": person.payload])
                            } label: {
                                HStack(spacing: 12) {
                                    GoodAvatar(emoji: person.emoji, size: 44, presence: person.presence, photoURL: person.photoURL)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(person.displayName)
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .lineLimit(1)
                                        if !person.handle.isEmpty {
                                            Text("@\(person.handle)")
                                                .font(.system(size: 12))
                                                .foregroundStyle(GoodStyle.dim)
                                                .lineLimit(1)
                                        }
                                    }
                                    Spacer(minLength: 6)
                                    Image(systemName: "message.fill")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(GoodStyle.blue)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if tab == 0 {
                        if filteredChats.isEmpty && filteredArchived.isEmpty && !data.searching && data.people.isEmpty {
                            emptyList
                        }
                        ForEach(filteredChats) { row in
                            conversationRow(row, isRoomRow: false)
                        }
                        if !filteredArchived.isEmpty {
                            Text("ARCHIVED")
                                .font(.system(size: 10, weight: .heavy))
                                .tracking(1)
                                .foregroundStyle(GoodStyle.dim)
                                .padding(.horizontal, 16)
                                .padding(.top, 18)
                                .padding(.bottom, 4)
                            ForEach(filteredArchived) { row in
                                archivedRow(row)
                            }
                        }
                    } else if tab == 1 {
                        if filteredRequests.isEmpty {
                            emptyState(symbol: "envelope.badge", title: "No message requests", detail: "Messages from people outside your pals wait here until you accept them.")
                        }
                        ForEach(filteredRequests) { row in
                            requestRow(row)
                        }
                    } else {
                        if filteredRooms.isEmpty {
                            emptyState(symbol: "globe", title: "No public rooms yet", detail: "Open the plus button to make the first public room. Everyone can read it; signing in lets you post.")
                        }
                        ForEach(filteredRooms) { room in
                            roomRow(room)
                        }
                    }
                    if !filteredChats.isEmpty || !filteredRooms.isEmpty {
                        Text(tab == 1 ? "Accepting a request moves it into Chats." : "Chats are kept in your account. Tap a chat to read it.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 16)
                            .padding(.top, 14)
                    }
                }
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                DispatchQueue.main.async { store.send(["type": "clearPeople"]) }
                return
            }
            try? await Task.sleep(nanoseconds: 280_000_000)
            if Task.isCancelled { return }
            DispatchQueue.main.async { store.send(["type": "searchPeople", "query": text]) }
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            TextField("Search people, chats and rooms", text: $query)
                .textFieldStyle(.plain)
                .foregroundStyle(GoodStyle.ink)
                .tint(GoodStyle.blue)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.dim)
                        .frame(width: 34, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .frame(minHeight: 44)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
    }

    private func conversationRow(_ row: GoodConversation, isRoomRow: Bool) -> some View {
        Button {
            store.send(["type": "select", "conversationId": row.id])
        } label: {
            HStack(spacing: 12) {
                GoodAvatar(emoji: row.emoji, size: 52, presence: row.isDirect ? row.presence : "", photoURL: row.members.first?.photoURL ?? "")
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 5) {
                        Text(row.name)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        if row.isGroup {
                            Text("GROUP")
                                .font(.system(size: 9, weight: .heavy))
                                .tracking(0.5)
                                .foregroundStyle(GoodStyle.dim)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(GoodStyle.line, lineWidth: 1))
                        } else if row.isRoom {
                            Text(row.joined ? "ROOM" : "PUBLIC")
                                .font(.system(size: 9, weight: .heavy))
                                .tracking(0.5)
                                .foregroundStyle(GoodStyle.dim)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(GoodStyle.line, lineWidth: 1))
                        }
                        if let ms = row.updatedMs, ms > 0 {
                            Text(gpDateText(ms))
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        Spacer(minLength: 4)
                        if row.unread > 0 {
                            Text("\(row.unread)")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 6)
                                .frame(minHeight: 18)
                                .background(GoodStyle.blue)
                                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        }
                    }
                    Text([row.lastSender.isEmpty ? "" : "\(row.lastSender): ", row.lastBody.isEmpty ? (row.description.isEmpty ? row.handle : row.description) : row.lastBody].joined())
                        .font(.system(size: 14, weight: row.unread > 0 ? .medium : .regular))
                        .foregroundStyle(row.unread > 0 ? GoodStyle.ink : GoodStyle.dim)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func archivedRow(_ row: GoodConversation) -> some View {
        HStack(spacing: 8) {
            Button {
                store.send(["type": "select", "conversationId": row.id])
            } label: {
                HStack(spacing: 12) {
                    GoodAvatar(emoji: row.emoji, size: 44, presence: row.isDirect ? row.presence : "", photoURL: row.members.first?.photoURL ?? "")
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        Text(row.lastBody.isEmpty ? "Archived chat" : row.lastBody)
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Button {
                store.send(["type": "archiveChat", "conversationId": row.id, "archive": false])
            } label: {
                Text("Unarchive")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .padding(.horizontal, 9)
                    .frame(minHeight: 32)
                    .background(GoodStyle.card2)
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1).padding(.leading, 16)
        }
    }

    private func requestRow(_ row: GoodConversation) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                store.send(["type": "select", "conversationId": row.id])
            } label: {
                HStack(spacing: 12) {
                    GoodAvatar(emoji: row.emoji, size: 46)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        Text(row.lastBody.isEmpty ? "Wants to message you" : row.lastBody)
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 4)
                }
            }
            .buttonStyle(.plain)
            HStack(spacing: 8) {
                GoodPrimaryButton(title: "Accept", symbol: "checkmark") {
                    store.send(["type": "acceptRequest", "conversationId": row.id])
                }
                GoodSecondaryButton(title: "Decline", symbol: "xmark") {
                    store.send(["type": "declineRequest", "conversationId": row.id])
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1).padding(.leading, 16)
        }
    }

    private func roomRow(_ room: GoodConversation) -> some View {
        HStack(alignment: .top, spacing: 12) {
            GoodAvatar(emoji: room.emoji, size: 48)
            Button {
                if room.joined {
                    store.send(["type": "select", "conversationId": room.id])
                } else {
                    store.send(["type": "joinRoom", "conversationId": room.id])
                }
            } label: {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 5) {
                        Text(room.name)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text(room.joined ? "Joined" : "Join")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(room.joined ? GoodStyle.green : GoodStyle.blue)
                    }
                    Text(room.description.isEmpty ? "Public room · anyone can read, signed-in accounts can post" : room.description)
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        Image(systemName: "person.2.fill").font(.system(size: 10))
                        Text("\(room.memberCount) member\(room.memberCount == 1 ? "" : "s")")
                            .font(.system(size: 11, weight: .medium))
                        if !room.lastBody.isEmpty {
                            Text("· \(room.lastBody)")
                                .font(.system(size: 11))
                                .lineLimit(1)
                        }
                    }
                    .foregroundStyle(GoodStyle.dim)
                }
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1).padding(.leading, 16)
        }
    }

    private var emptyList: some View {
        emptyState(symbol: "bubble.left.and.bubble.right", title: "No messages yet", detail: "Search for someone by name or handle, then start a chat. Your conversations show up here.")
    }

    private func emptyState(symbol: String, title: String, detail: String) -> some View {
        VStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.system(size: 30, weight: .light))
                .foregroundStyle(GoodStyle.blue)
                .frame(width: 74, height: 74)
                .background(GoodStyle.card)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(GoodStyle.line, lineWidth: 1))
            Text(title)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text(detail)
                .font(.system(size: 14))
                .foregroundStyle(GoodStyle.dim)
                .multilineTextAlignment(.center)
                .lineSpacing(3)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 32)
        .padding(.top, 48)
    }

    // MARK: Thread

    private func thread(_ active: GoodConversation) -> some View {
        VStack(spacing: 0) {
            if showChatSearch {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                    TextField("Search this chat", text: $chatSearch)
                        .textFieldStyle(.plain)
                        .foregroundStyle(GoodStyle.ink)
                        .tint(GoodStyle.blue)
                        .autocorrectionDisabled()
                    if !chatSearch.isEmpty {
                        Button("Clear") { chatSearch = "" }
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(GoodStyle.card2)
            }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 6) {
                        if rendered.isEmpty {
                            Text(chatSearch.isEmpty
                                ? (active.isRoom ? "This is the start of the public room. Say hello." : "This is the start of the conversation. Say hello.")
                                : "No messages in this chat match that search.")
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 30)
                        }
                        ForEach(rendered) { message in
                            GoodBubbleRow(
                                message: message,
                                conversation: active,
                                myUid: data.meUid,
                                showStamp: showStamp(for: message),
                                readReceipts: readReceipts,
                                onReact: { emoji in
                                    store.send(["type": "react", "messageId": message.id, "emoji": emoji])
                                },
                                onProfile: {
                                    openProfile(for: message, in: active)
                                }
                            )
                            .id(message.id)
                        }
                        if !data.typing.isEmpty {
                            HStack(spacing: 8) {
                                GoodLoadingBar(text: data.typing.count == 1 ? "\(data.typing[0]) is typing…" : "\(data.typing.count) people are typing…", compact: true)
                                    .frame(maxWidth: 200)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 4)
                            .padding(.top, 4)
                        }
                        Color.clear.frame(height: 1).id("thread-bottom")
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 14)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: rendered.count) { _ in
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo("thread-bottom", anchor: .bottom)
                    }
                }
                .onAppear {
                    proxy.scrollTo("thread-bottom", anchor: .bottom)
                }
            }
            if !data.error.isEmpty || !mediaError.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.amber)
                    Text(data.error.isEmpty ? mediaError : data.error)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(GoodStyle.amber.opacity(0.12))
                .overlay(alignment: .top) {
                    Rectangle().fill(GoodStyle.line).frame(height: 1)
                }
            }
            if sendingMedia || recording {
                HStack(spacing: 8) {
                    GoodLoadingBar(text: recording ? String(format: "Recording voice note · %.1fs", recordSeconds) : "Sending attachment…", compact: true)
                        .frame(maxWidth: 240)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(GoodStyle.panel)
            }
            if data.budget.paused && !data.budget.message.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: data.budget.canUpload ? "clock.badge.exclamationmark.fill" : "lock.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.amber)
                    Text(data.budget.message)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(3)
                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(GoodStyle.amber.opacity(0.12))
                .overlay(alignment: .top) { Rectangle().fill(GoodStyle.line).frame(height: 1) }
            }
            composer
        }
    }

    private func showStamp(for message: GoodMessage) -> Bool {
        guard let now = message.createdMs, now > 0 else { return false }
        guard let index = rendered.firstIndex(of: message) else { return false }
        if index == 0 { return true }
        let before = rendered[index - 1].createdMs ?? 0
        return abs(now - before) > 6 * 60 * 1000
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var composer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
            HStack(spacing: 7) {
                PhotosPicker(selection: $photoPick, matching: .images, preferredItemEncoding: .automatic) {
                    Image(systemName: "photo")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .frame(width: 38, height: 38)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
                .disabled(!data.budget.canUpload)
                .opacity(data.budget.canUpload ? 1 : 0.45)
                .accessibilityLabel("Send a photo")
                Button {
                    showFileImporter = true
                } label: {
                    Image(systemName: "paperclip")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .frame(width: 38, height: 38)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(!data.budget.canUpload)
                .opacity(data.budget.canUpload ? 1 : 0.45)
                .accessibilityLabel("Send a file")
                Button {
                    toggleRecording()
                } label: {
                    Image(systemName: recording ? "stop.fill" : "mic.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(recording ? GoodStyle.red : GoodStyle.ink)
                        .frame(width: 38, height: 38)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(recording ? GoodStyle.red : GoodStyle.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(!data.budget.canUpload && !recording)
                .opacity(data.budget.canUpload || recording ? 1 : 0.45)
                .accessibilityLabel(recording ? "Stop and send voice note" : "Record a voice note")
                TextField((active?.isRoom ?? false) ? "Message the room" : "Message", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .foregroundStyle(GoodStyle.ink)
                    .tint(GoodStyle.blue)
                    .focused($composerFocused)
                    .submitLabel(.send)
                    .onSubmit { sendDraft() }
                    .onChange(of: draft) { _ in noteTyping() }
                    .padding(.vertical, 9)
                Button {
                    sendDraft()
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(canSend ? GoodStyle.blue : GoodStyle.dim)
                        .frame(width: 38, height: 38)
                        .background(canSend ? GoodStyle.blue.opacity(0.08) : GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(canSend ? GoodStyle.blue : GoodStyle.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
        }
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
    }

    private func sendDraft() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        store.send(["type": "send", "text": text])
    }

    private func noteTyping() {
        guard typingOn, active != nil else { return }
        guard Date().timeIntervalSince(lastTypingSent) > 3.5 else { return }
        lastTypingSent = Date()
        store.send(["type": "typing"])
    }

    private func openProfile(for conversation: GoodConversation) {
        if conversation.isDirect {
            let person = conversation.members.first ?? GoodPerson(id: "unknown", displayName: conversation.name, emoji: conversation.emoji, handle: conversation.handle, presence: conversation.presence, tagline: conversation.tagline)
            profile = GoodProfileTarget(person: person, personId: person.id, name: conversation.name, emoji: conversation.emoji, handle: conversation.handle, presence: conversation.presence, tagline: conversation.tagline, bio: person.bio, conversationId: conversation.id, isGroup: false)
        } else {
            profile = GoodProfileTarget(
                person: nil,
                personId: "",
                name: conversation.name,
                emoji: conversation.emoji,
                handle: "",
                presence: "",
                tagline: conversation.description,
                bio: "",
                conversationId: conversation.id,
                isGroup: !conversation.isRoom,
                members: conversation.members
            )
        }
    }

    private func openProfile(for message: GoodMessage, in conversation: GoodConversation) {
        if message.mine { return }
        let member = conversation.members.first { $0.id == message.senderId }
        let person = member ?? GoodPerson(id: message.senderId, displayName: message.senderName, emoji: message.senderEmoji, handle: "")
        profile = GoodProfileTarget(
            person: person,
            personId: person.id,
            name: person.displayName,
            emoji: person.emoji,
            handle: person.handle,
            presence: person.presence,
            tagline: person.tagline,
            bio: person.bio,
            conversationId: conversation.id,
            isGroup: false
        )
    }

    // MARK: Media

    private func sendMedia(kind: String, data: Data, name: String, mime: String, durationMs: Double = 0) {
        guard active != nil else { return }
        mediaError = ""
        guard store.data.budget.canUpload else {
            mediaError = store.data.budget.message.isEmpty ? "Uploads are paused." : store.data.budget.message
            return
        }
        let limit = kind == "image" ? 1_200_000 : (kind == "voice" ? 512_000 : 2_097_152)
        if data.count > limit {
            mediaError = kind == "image" ? "Keep chat photos under 1.2 MB." : (kind == "voice" ? "Keep voice notes under 30 seconds and 512 KB." : "Keep attachments under 2 MB.")
            return
        }
        sendingMedia = true
        store.send([
            "type": "sendMedia",
            "kind": kind,
            "name": name,
            "mime": mime,
            "durationMs": durationMs,
            "dataBase64": data.base64EncodedString(),
        ])
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
            sendingMedia = false
        }
    }

    private func sendPhoto(_ item: PhotosPickerItem) {
        mediaError = ""
        guard data.budget.canUpload else {
            mediaError = data.budget.message.isEmpty ? "Uploads are paused." : data.budget.message
            return
        }
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                await MainActor.run { mediaError = "That photo could not be read." }
                return
            }
            guard let jpeg = goodUploadImageData(data, maxEdge: 1600, targetBytes: 600 * 1024) else {
                await MainActor.run { mediaError = "That photo could not be prepared." }
                return
            }
            await MainActor.run {
                sendMedia(kind: "image", data: jpeg, name: "Photo.jpg", mime: "image/jpeg")
            }
        }
    }

    private func sendFile(_ url: URL) {
        mediaError = ""
        guard data.budget.canUpload else {
            mediaError = data.budget.message.isEmpty ? "Uploads are paused." : data.budget.message
            return
        }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else {
            mediaError = "That file could not be read."
            return
        }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        sendMedia(kind: "file", data: data, name: url.lastPathComponent, mime: mime)
    }

    private func toggleRecording() {
        mediaError = ""
        if recording {
            recording = false
            if let result = recorder.stop() {
                sendMedia(kind: "voice", data: result.data, name: "Voice note.m4a", mime: "audio/mp4", durationMs: result.durationMs)
            } else {
                mediaError = "The voice note could not be saved. Allow the microphone for Good Palantir in Settings."
            }
            return
        }
        if !data.budget.canUpload {
            mediaError = data.budget.message.isEmpty ? "Uploads are paused." : data.budget.message
            return
        }
        if recorder.start() {
            recording = true
            recordSeconds = 0
        } else {
            mediaError = "Allow the microphone to record a voice note."
        }
    }
}

// MARK: - Messenger pieces

/// Where the profile page opens from: a person, or a group/room's member list.
struct GoodProfileTarget: Identifiable {
    let id = UUID()
    let person: GoodPerson?
    let personId: String
    let name: String
    let emoji: String
    let handle: String
    let presence: String
    let tagline: String
    let bio: String
    let conversationId: String
    let isGroup: Bool
    var members: [GoodPerson] = []
}

struct GoodProfileSheet: View {
    let target: GoodProfileTarget
    let myName: String
    let myEmoji: String
    let messages: [GoodMessage]
    let onMessage: () -> Void
    let onOpenProfile: (GoodPerson) -> Void
    let onClose: () -> Void
    @State private var lightbox: String?

    private var media: [GoodMessage] {
        messages.filter { $0.mediaKind == "image" && !($0.mediaUrl ?? "").isEmpty }
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 8) {
                        GoodMark()
                        Text(target.person == nil ? (target.isGroup ? "Group details" : "Room details") : "Profile")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer(minLength: 6)
                        GoodBarButton(symbol: "xmark", label: "Close profile") { onClose() }
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 14) {
                            GoodAvatar(emoji: target.emoji, size: 74, presence: target.presence, photoURL: target.person?.photoURL ?? "")
                            VStack(alignment: .leading, spacing: 3) {
                                Text(target.name)
                                    .font(.system(size: 24, weight: .bold))
                                    .foregroundStyle(GoodStyle.ink)
                                if !target.handle.isEmpty {
                                    Text("@\(target.handle)")
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                                if !target.presence.isEmpty {
                                    HStack(spacing: 5) {
                                        Circle().fill(goodPresenceColor(target.presence)).frame(width: 7, height: 7)
                                        Text(goodPresenceLabel(target.presence))
                                            .font(.system(size: 12, weight: .medium))
                                            .foregroundStyle(GoodStyle.dim)
                                    }
                                }
                            }
                            Spacer(minLength: 4)
                        }
                        if !target.tagline.isEmpty {
                            Text(target.tagline)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .lineSpacing(3)
                        }
                        if !target.bio.isEmpty {
                            Text(target.bio)
                                .font(.system(size: 14))
                                .foregroundStyle(GoodStyle.ink)
                                .lineSpacing(3)
                        }
                        if target.isGroup {
                            Text("MEMBERS · \(target.members.count + 1)")
                                .font(.system(size: 11, weight: .heavy))
                                .tracking(0.8)
                                .foregroundStyle(GoodStyle.dim)
                            ForEach(target.members) { member in
                                Button {
                                    onOpenProfile(member)
                                } label: {
                                    HStack(spacing: 10) {
                                        GoodAvatar(emoji: member.emoji, size: 38, presence: member.presence, photoURL: member.photoURL)
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(member.displayName)
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(GoodStyle.ink)
                                                .lineLimit(1)
                                            if !member.handle.isEmpty {
                                                Text("@\(member.handle)")
                                                    .font(.system(size: 11))
                                                    .foregroundStyle(GoodStyle.dim)
                                                    .lineLimit(1)
                                            }
                                        }
                                        Spacer(minLength: 4)
                                        Image(systemName: "chevron.right")
                                            .font(.system(size: 11, weight: .semibold))
                                            .foregroundStyle(GoodStyle.dim)
                                    }
                                    .padding(.vertical, 4)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        HStack(spacing: 8) {
                            if let person = target.person {
                                GoodPrimaryButton(title: "Message", symbol: "message.fill") { onMessage() }
                                GoodSecondaryButton(title: "Open profile", symbol: "person.crop.circle") { onOpenProfile(person) }
                            } else {
                                GoodSecondaryButton(title: "Close", symbol: "xmark") { onClose() }
                            }
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    if target.conversationId == "dm" || !target.isGroup {
                        Text("Media in this chat")
                            .font(.system(size: 11, weight: .heavy))
                            .tracking(0.8)
                            .foregroundStyle(GoodStyle.dim)
                        if media.isEmpty {
                            GoodEmptyLine(text: "No photos have been shared in this chat yet.")
                        } else {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                                ForEach(media) { message in
                                    Button {
                                        lightbox = message.mediaUrl
                                    } label: {
                                        AsyncImage(url: URL(string: message.mediaUrl ?? "")) { phase in
                                            switch phase {
                                            case .success(let image): image.resizable().scaledToFill()
                                            default: GoodStyle.card2
                                            }
                                        }
                                        .frame(height: 92)
                                        .frame(maxWidth: .infinity)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
                .padding(16)
                .padding(.bottom, 28)
            }
        }
        .sheet(isPresented: Binding(get: { lightbox != nil }, set: { if !$0 { lightbox = nil } })) {
            ZStack {
                Color.black.ignoresSafeArea()
                if let raw = lightbox, let url = URL(string: raw) {
                    AsyncImage(url: url) { image in
                        image.resizable().scaledToFit()
                    } placeholder: {
                        GoodLoadingBar(text: "Loading photo", compact: true).frame(maxWidth: 160)
                    }
                }
                VStack {
                    HStack {
                        Spacer()
                        GoodDoneButton(title: "Done") { lightbox = nil }
                    }
                    Spacer()
                }
                .padding(12)
            }
            .preferredColorScheme(.dark)
        }
    }
}

private extension View {
    func presentedColorScheme() -> some View {
        preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }
}

private struct GoodBubbleRow: View {
    let message: GoodMessage
    let conversation: GoodConversation
    let myUid: String
    let showStamp: Bool
    let readReceipts: Bool
    let onReact: (String) -> Void
    let onProfile: () -> Void
    @State private var playing = false

    private let quickReactions = ["👍", "❤️", "😂", "😮", "😢"]
    private var showSender: Bool { !message.mine && !conversation.isDirect }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if showStamp, let ms = message.createdMs, ms > 0 {
                Text(goodThreadStamp(ms))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.top, 6)
            }
            HStack(alignment: .top, spacing: 8) {
                if message.mine { Spacer(minLength: 48) }
                if showSender {
                    Button { onProfile() } label: {
                        GoodAvatar(emoji: message.senderEmoji, size: 28, photoURL: conversation.members.first { $0.id == message.senderId }?.photoURL ?? "")
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open \(message.senderName)'s profile")
                }
                VStack(alignment: message.mine ? .trailing : .leading, spacing: 4) {
                    if showSender {
                        Button { onProfile() } label: {
                            Text(message.senderName)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                        }
                        .buttonStyle(.plain)
                    }
                    if message.hasMedia {
                        mediaView
                    }
                    if !message.itemTitle.isEmpty {
                        HStack(spacing: 6) {
                            Image(systemName: "doc.text")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(message.itemTitle)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(2)
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 8)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    if !message.body.isEmpty {
                        Text(goodLinkedMessageText(message.body))
                            .font(.system(size: 16))
                            .foregroundStyle(message.mine ? .white : GoodStyle.ink)
                            .tint(message.mine ? .white : GoodStyle.blue)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(
                                message.mine
                                    ? AnyShapeStyle(LinearGradient(colors: [GoodStyle.blue, GoodStyle.blueDeep], startPoint: .top, endPoint: .bottom))
                                    : AnyShapeStyle(GoodStyle.card2)
                            )
                            .clipShape(UnevenRoundedRectangle(
                                cornerRadii: RectangleCornerRadii(
                                    topLeading: 19,
                                    bottomLeading: message.mine ? 19 : 6,
                                    bottomTrailing: message.mine ? 6 : 19,
                                    topTrailing: 19
                                ),
                                style: .continuous
                            ))
                    }
                    if !message.reactions.isEmpty {
                        HStack(spacing: 5) {
                            ForEach(message.reactions) { reaction in
                                Button {
                                    onReact(reaction.emoji)
                                } label: {
                                    HStack(spacing: 3) {
                                        Text(reaction.emoji).font(.system(size: 13))
                                        if reaction.count > 1 {
                                            Text("\(reaction.count)")
                                                .font(.system(size: 11, weight: .bold))
                                                .foregroundStyle(reaction.mine ? GoodStyle.blue : GoodStyle.dim)
                                        }
                                    }
                                    .padding(.horizontal, 7)
                                    .frame(minHeight: 26)
                                    .background(reaction.mine ? GoodStyle.blue.opacity(0.08) : GoodStyle.card)
                                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(reaction.mine ? GoodStyle.blue : GoodStyle.line, lineWidth: 1))
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("\(reaction.emoji) \(reaction.count)")
                            }
                        }
                    }
                    if message.mine && readReceipts && !conversation.isRoom && !conversation.isGroup {
                        Text(readLabel)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
                if !message.mine { Spacer(minLength: 48) }
            }
            .contextMenu {
                ForEach(quickReactions, id: \.self) { emoji in
                    Button {
                        onReact(emoji)
                    } label: {
                        Text("React \(emoji)")
                    }
                }
            }
        }
        .environment(\.openURL, OpenURLAction { url in
            if url.scheme == "http" || url.scheme == "https" {
                GoodLinks.open(url.absoluteString)
                return .handled
            }
            return .systemAction
        })
    }

    private var readLabel: String {
        guard let created = message.createdMs else { return "Sent" }
        let otherReads = conversation.readAtMs.filter { $0.key != myUid }.values
        return otherReads.contains(where: { $0 >= created }) ? "Read" : "Sent"
    }

    @ViewBuilder
    private var mediaView: some View {
        if message.mediaKind == "image", let raw = message.mediaUrl, let url = URL(string: raw) {
            AsyncImage(url: url) { phase in
                switch phase {
                case .success(let image): image.resizable().scaledToFill()
                default:
                    ZStack {
                        GoodStyle.card2
                        GoodLoadingBar(text: "Loading photo", compact: true).frame(maxWidth: 120)
                    }
                }
            }
            .frame(maxWidth: 220, maxHeight: 190)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        } else if message.mediaKind == "voice" {
            HStack(spacing: 8) {
                Image(systemName: "waveform")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(message.mine ? .white : GoodStyle.blue)
                Text(voiceLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(message.mine ? .white : GoodStyle.ink)
                Spacer(minLength: 4)
                Image(systemName: "play.circle.fill")
                    .font(.system(size: 20))
                    .foregroundStyle(message.mine ? .white : GoodStyle.blue)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: 220)
            .background(message.mine ? AnyShapeStyle(GoodStyle.blue) : AnyShapeStyle(GoodStyle.card2))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .onTapGesture {
                if let raw = message.mediaUrl, let url = URL(string: raw) {
                    GoodLinks.open(raw)
                    _ = url
                }
            }
            .accessibilityLabel("Voice note \(voiceLabel)")
        } else if let raw = message.mediaUrl {
            Button {
                GoodLinks.open(raw)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "doc.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(message.mediaName.isEmpty ? "Attachment" : message.mediaName)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        if let size = message.mediaSize, size > 0 {
                            Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                    }
                    Spacer(minLength: 4)
                    Image(systemName: "arrow.down.circle")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                }
                .padding(10)
                .frame(maxWidth: 240)
                .background(GoodStyle.card)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
            }
            .buttonStyle(.plain)
        }
    }

    private var voiceLabel: String {
        let seconds = max(0, Int((message.mediaDurationMs ?? 0) / 1000))
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

/// Voice note recorder: writes an M4A to the temporary folder and hands back
/// its data and length when stopped.
final class GoodVoiceRecorder: NSObject, AVAudioRecorderDelegate {
    private var recorder: AVAudioRecorder?
    private var url: URL?
    private var startedAt: Date?

    var elapsed: Double {
        guard let startedAt else { return 0 }
        return max(0, Date().timeIntervalSince(startedAt))
    }

    func start() -> Bool {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)
        } catch {
            return false
        }
        let target = FileManager.default.temporaryDirectory.appendingPathComponent("good-voice-\(UUID().uuidString).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 22050,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        do {
            let next = try AVAudioRecorder(url: target, settings: settings)
            next.delegate = self
            next.prepareToRecord()
            guard next.record() else { return false }
            recorder = next
            url = target
            startedAt = Date()
            return true
        } catch {
            return false
        }
    }

    func stop() -> (data: Data, durationMs: Double)? {
        guard let recorder, let url else { return nil }
        let seconds = elapsed
        recorder.stop()
        self.recorder = nil
        self.url = nil
        startedAt = nil
        let data = (try? Data(contentsOf: url)) ?? Data()
        try? FileManager.default.removeItem(at: url)
        guard !data.isEmpty else { return nil }
        return (data, seconds * 1000)
    }
}

struct GoodNewGroupSheet: View {
    @ObservedObject var store: GoodMessengerStore
    let onClose: () -> Void
    @State private var name = ""
    @State private var emoji = "👥"
    @State private var query = ""
    @State private var picked: [String: GoodPerson] = [:]

    private var canCreate: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !picked.isEmpty
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    GoodMark()
                    Text("New group chat")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Spacer(minLength: 6)
                    GoodDoneButton(title: "Cancel", action: onClose)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 8) {
                            TextField("Emoji", text: $emoji)
                                .textFieldStyle(.plain)
                                .multilineTextAlignment(.center)
                                .font(.system(size: 22))
                                .frame(width: 50, height: 46)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            TextField("Group name", text: $name)
                                .goodFieldChrome()
                        }
                        Text("People (\(picked.count) picked)")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        HStack(spacing: 8) {
                            Image(systemName: "magnifyingglass")
                                .foregroundStyle(GoodStyle.dim)
                            TextField("Search people by name or handle", text: $query)
                                .textFieldStyle(.plain)
                                .foregroundStyle(GoodStyle.ink)
                                .tint(GoodStyle.blue)
                                .autocorrectionDisabled()
                        }
                        .padding(.horizontal, 12)
                        .frame(minHeight: 42)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        if store.data.searching {
                            GoodLoadingBar(text: "Looking for people", compact: true)
                                .frame(maxWidth: 220)
                        }
                        ForEach(store.data.people) { person in
                            let on = picked[person.id] != nil
                            Button {
                                if on { picked.removeValue(forKey: person.id) } else { picked[person.id] = person }
                            } label: {
                                HStack(spacing: 10) {
                                    GoodAvatar(emoji: person.emoji, size: 38, presence: person.presence)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(person.displayName)
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                        if !person.handle.isEmpty {
                                            Text("@\(person.handle)")
                                                .font(.system(size: 12))
                                                .foregroundStyle(GoodStyle.dim)
                                        }
                                    }
                                    Spacer(minLength: 4)
                                    Image(systemName: on ? "checkmark.circle.fill" : "circle")
                                        .font(.system(size: 20))
                                        .foregroundStyle(on ? GoodStyle.blue : GoodStyle.dim)
                                }
                                .padding(.vertical, 6)
                            }
                            .buttonStyle(.plain)
                        }
                        GoodPrimaryButton(title: "Create group", symbol: "person.2.fill") {
                            let members = picked.values.map { $0.payload }
                            store.send([
                                "type": "createGroup",
                                "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
                                "emoji": emoji.isEmpty ? "👥" : emoji,
                                "members": members,
                            ])
                            onClose()
                        }
                        .disabled(!canCreate)
                        .opacity(canCreate ? 1 : 0.55)
                    }
                    .padding(16)
                }
            }
        }
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                DispatchQueue.main.async { store.send(["type": "clearPeople"]) }
                return
            }
            try? await Task.sleep(nanoseconds: 260_000_000)
            if Task.isCancelled { return }
            DispatchQueue.main.async { store.send(["type": "searchPeople", "query": text]) }
        }
        .onDisappear {
            store.send(["type": "clearPeople"])
        }
    }
}

struct GoodNewRoomSheet: View {
    @ObservedObject var store: GoodMessengerStore
    let onClose: () -> Void
    @State private var name = ""
    @State private var description = ""
    @State private var emoji = "🌐"

    private var canCreate: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    GoodMark()
                    Text("New public room")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Spacer(minLength: 6)
                    GoodDoneButton(title: "Cancel", action: onClose)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Anyone can read a public room. Signing in lets people post in it.")
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                        HStack(spacing: 8) {
                            TextField("Emoji", text: $emoji)
                                .textFieldStyle(.plain)
                                .multilineTextAlignment(.center)
                                .font(.system(size: 22))
                                .frame(width: 50, height: 46)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            TextField("Room name", text: $name)
                                .goodFieldChrome()
                        }
                        TextField("What is this room about", text: $description, axis: .vertical)
                            .lineLimit(2...4)
                            .goodFieldChrome()
                        GoodPrimaryButton(title: "Create public room", symbol: "globe") {
                            store.send([
                                "type": "createRoom",
                                "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
                                "description": description.trimmingCharacters(in: .whitespacesAndNewlines),
                                "emoji": emoji.isEmpty ? "🌐" : emoji,
                            ])
                            onClose()
                        }
                        .disabled(!canCreate)
                        .opacity(canCreate ? 1 : 0.55)
                    }
                    .padding(16)
                }
            }
        }
    }
}

struct GoodMessageSettingsSheet: View {
    @ObservedObject var store: GoodMessengerStore
    let conversation: GoodConversation?
    @Binding var readReceipts: Bool
    @Binding var typingOn: Bool
    @Binding var mediaAuto: Bool
    @State private var confirmDelete = false
    @Environment(\.dismiss) private var dismiss

    private let timers: [(label: String, ms: Double)] = [
        ("Off", 0),
        ("30 seconds", 30_000),
        ("45 seconds", 45_000),
        ("1 minute", 60_000),
        ("10 minutes", 600_000),
        ("30 minutes", 1_800_000),
        ("1 hour", 3_600_000),
        ("12 hours", 43_200_000),
        ("24 hours", 86_400_000),
        ("3 days", 259_200_000),
        ("7 days", 604_800_000),
        ("30 days", 2_592_000_000),
    ]

    private var currentMs: Double { conversation?.disappearMs ?? 0 }

    private var currentTimerLabel: String {
        timers.first { $0.ms == currentMs }?.label ?? "Off"
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Message settings")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    if let conversation {
                        chatSection(conversation)
                        Rectangle().fill(GoodStyle.line).frame(height: 1)
                    }
                    Text("MESSAGE SETTINGS")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.9)
                        .foregroundStyle(GoodStyle.dim)
                    settingToggle(title: "Read receipts", detail: "Show Read under your messages once the other person has opened the chat.", isOn: $readReceipts)
                    settingToggle(title: "Typing indicators", detail: "Let the other people in the chat see when you are typing.", isOn: $typingOn)
                    settingToggle(title: "Load photos in chats", detail: "Photos and voice notes stay in the chat. Turn off to open them only when tapped.", isOn: $mediaAuto)
                    Text("Photos, files and voice notes are kept for the chat like any message; disappearing timers still apply. These settings are kept on this iPhone.")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(2)
                    GoodPrimaryButton(title: "Done", symbol: "checkmark") { dismiss() }
                }
                .padding(16)
                .padding(.bottom, 20)
            }
        }
        .alert("Delete this chat?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) {
                if let conversation {
                    store.send(["type": "deleteChat", "conversationId": conversation.id])
                }
                dismiss()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It disappears from your messages. The other people in the chat keep their copy.")
        }
    }

    @ViewBuilder
    private func chatSection(_ conversation: GoodConversation) -> some View {
        Text("THIS CHAT")
            .font(.system(size: 10, weight: .heavy))
            .tracking(0.9)
            .foregroundStyle(GoodStyle.dim)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("Disappearing messages")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                Spacer(minLength: 6)
                Menu {
                    ForEach(timers, id: \.ms) { timer in
                        Button(timer.label) {
                            store.send(["type": "setTimer", "conversationId": conversation.id, "ms": timer.ms])
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Text(currentTimerLabel)
                            .font(.system(size: 13, weight: .semibold))
                        Image(systemName: "chevron.down")
                            .font(.system(size: 10, weight: .semibold))
                    }
                    .foregroundStyle(GoodStyle.ink)
                    .padding(.horizontal, 10)
                    .frame(minHeight: 34)
                    .background(GoodStyle.card2)
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
            }
            Text(currentMs > 0
                ? "New messages disappear for everyone in this chat after \(currentTimerLabel.lowercased())."
                : "New messages stay in this chat until one of you deletes them.")
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
                .lineSpacing(2)
        }
        GoodSecondaryButton(
            title: conversation.archived ? "Unarchive chat" : "Archive chat",
            symbol: conversation.archived ? "tray.and.arrow.up" : "archivebox"
        ) {
            store.send(["type": "archiveChat", "conversationId": conversation.id, "archive": !conversation.archived])
            dismiss()
        }
        Button {
            confirmDelete = true
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "trash")
                    .font(.system(size: 13, weight: .semibold))
                Text("Delete chat")
                    .font(.system(size: 14, weight: .semibold))
            }
            .foregroundStyle(GoodStyle.red)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.red.opacity(0.55), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func settingToggle(title: String, detail: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
            }
        }
        .tint(GoodStyle.blue)
    }
}

// MARK: - Shared bars for the rebuilt screens

/// Flat underline tabs: no filled capsule, a 2px accent line marks the choice.
struct GoodSegmentedBar: View {
    let items: [String]
    @Binding var selection: Int

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 20) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, title in
                    Button {
                        selection = index
                    } label: {
                        VStack(spacing: 0) {
                            Text(title)
                                .font(.system(size: 14, weight: selection == index ? .semibold : .regular))
                                .foregroundStyle(selection == index ? GoodStyle.blue : GoodStyle.dim)
                                .lineLimit(1)
                                .padding(.vertical, 10)
                            Rectangle()
                                .fill(selection == index ? GoodStyle.blue : Color.clear)
                                .frame(height: 2)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == index ? [.isSelected] : [])
                }
            }
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line.opacity(0.55)).frame(height: 1)
        }
    }
}

struct GoodTopBar<Trailing: View>: View {
    let title: String
    var subtitle: String = ""
    var onBack: (() -> Void)? = nil
    var onDone: (() -> Void)? = nil
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 8) {
            if let onBack {
                Button(action: onBack) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 38, height: 38)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            } else {
                GoodMark()
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            trailing()
            if let onDone {
                GoodDoneButton(title: "Done", action: onDone)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

extension GoodTopBar where Trailing == EmptyView {
    init(title: String, subtitle: String = "", onBack: (() -> Void)? = nil, onDone: (() -> Void)? = nil) {
        self.title = title
        self.subtitle = subtitle
        self.onBack = onBack
        self.onDone = onDone
        self.trailing = { EmptyView() }
    }
}
