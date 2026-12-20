import SwiftUI
import MapKit
import CoreLocation
import UserNotifications

// MARK: - Models

/// "My area": one saved centre and radius for local alerts and local news.
struct GoodMyArea: Codable, Equatable {
    var name: String
    var lat: Double
    var lon: Double
    var radiusMiles: Double
    var updatedAt: Double
}

struct GoodOfflineKind: Identifiable {
    let id: String
    let title: String
    let detail: String
    let symbol: String
    let baseBytes: Int
}

/// What can be kept for an offline area. Alerts and local news need the API
/// once while saving and are then kept on the phone like everything else.
enum GoodOfflineCatalog {
    static let all: [GoodOfflineKind] = [
        GoodOfflineKind(id: "conflicts", title: "Conflicts", detail: "GDELT, Liveuamap and ACLED events", symbol: "burst.fill", baseBytes: 900_000),
        GoodOfflineKind(id: "earthquakes", title: "Earthquakes", detail: "USGS M2.5+ last 7 days", symbol: "waveform.path.ecg", baseBytes: 220_000),
        GoodOfflineKind(id: "frontlines", title: "Frontlines", detail: "Ukraine frontline geometry", symbol: "flag.fill", baseBytes: 350_000),
        GoodOfflineKind(id: "aircraft", title: "Military aircraft", detail: "Latest aircraft snapshot", symbol: "airplane", baseBytes: 120_000),
        GoodOfflineKind(id: "news", title: "News", detail: "Geotagged headlines", symbol: "newspaper.fill", baseBytes: 600_000),
        GoodOfflineKind(id: "x", title: "X posts", detail: "Posts that carry a place", symbol: "bubble.left.fill", baseBytes: 450_000),
        GoodOfflineKind(id: "webcams", title: "Live webcams", detail: "Public traffic cameras", symbol: "video.fill", baseBytes: 2_400_000),
        GoodOfflineKind(id: "flock", title: "Flock cameras", detail: "ALPR cameras in the area", symbol: "camera.fill", baseBytes: 5_600_000),
        GoodOfflineKind(id: "alerts", title: "Local alerts and news", detail: "NWS, USGS, GDACS and local headlines", symbol: "bell.badge.fill", baseBytes: 180_000),
    ]

    static func kind(_ id: String) -> GoodOfflineKind? {
        all.first { $0.id == id }
    }
}

struct GoodOfflineArea: Codable, Identifiable, Equatable {
    let id: String
    var name: String
    var lat: Double
    var lon: Double
    var radiusMiles: Double
    var kinds: [String]
    var createdAt: Double
    var updatedAt: Double
    var counts: [String: Int]
    var sizeBytes: Int
    var failed: [String]
}

struct GoodLocalItem: Identifiable, Codable, Equatable {
    let id: String
    let kind: String
    let source: String
    let title: String
    let detail: String
    let link: String
    let timeMs: Double?
    let lat: Double?
    let lon: Double?
    let distanceMiles: Double?
}

struct GoodOfflineMapItem: Identifiable, Equatable {
    let id: String
    let layer: String
    let title: String
    let link: String
    let kind: String
    let lat: Double
    let lon: Double
    let rings: [[Double]]
}

private struct GoodLocalAlertsCache: Codable {
    var at: Double
    var alerts: [GoodLocalItem]
    var items: [GoodLocalItem]
    var placeName: String
}

// MARK: - Store

/// Offline areas, "my area" and the local alert list, kept on this iPhone in
/// Application Support (so the device backup carries them).
@MainActor
final class GoodOfflineStore: ObservableObject {
    static let shared = GoodOfflineStore()

    @Published var areas: [GoodOfflineArea] = []
    @Published var myArea: GoodMyArea?
    @Published var localAlerts: [GoodLocalItem] = []
    @Published var localNews: [GoodLocalItem] = []
    @Published var localPlace = ""
    @Published var localUpdatedAt: Date?
    @Published var busy = false
    @Published var refreshing: Set<String> = []
    @Published var message = ""
    @Published var error = ""
    @Published var alertsEnabled: Bool

    static let myAreaKey = "goodpalantir.native.myarea.v1"
    static let alertsKey = "goodpalantir.localAlerts.on"
    static let seenKey = "goodpalantir.localAlerts.seen.v1"
    static let dataBase = "https://raw.githubusercontent.com/TheCloutySkies/SuperMap/data"

    private let fm = FileManager.default
    private let defaults = UserDefaults.standard
    private var manifestCache: [String: Any]?
    private var manifestAt: Date = .distantPast

    private init() {
        alertsEnabled = defaults.bool(forKey: Self.alertsKey)
        loadAll()
    }

    // MARK: Files

    private var directory: URL {
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fm.temporaryDirectory
        let dir = support.appendingPathComponent("GoodPalantir", isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    private var areasFile: URL { directory.appendingPathComponent("offline-areas.json") }
    private var alertsFile: URL { directory.appendingPathComponent("local-alerts.json") }
    private func areaFile(_ id: String) -> URL { directory.appendingPathComponent("area-\(id).json") }

    private func loadAll() {
        if let data = try? Data(contentsOf: areasFile),
           let rows = try? JSONDecoder().decode([GoodOfflineArea].self, from: data) {
            areas = rows.sorted { $0.createdAt > $1.createdAt }
        }
        if let raw = defaults.data(forKey: Self.myAreaKey),
           let area = try? JSONDecoder().decode(GoodMyArea.self, from: raw) {
            myArea = area
        }
        if let data = try? Data(contentsOf: alertsFile),
           let cache = try? JSONDecoder().decode(GoodLocalAlertsCache.self, from: data) {
            localAlerts = cache.alerts
            localNews = cache.items
            localPlace = cache.placeName
            localUpdatedAt = Date(timeIntervalSince1970: cache.at)
        }
    }

    private func saveAreas() {
        guard let data = try? JSONEncoder().encode(areas) else { return }
        try? data.write(to: areasFile, options: .atomic)
    }

    private func saveMyArea() {
        guard let area = myArea, let data = try? JSONEncoder().encode(area) else { return }
        defaults.set(data, forKey: Self.myAreaKey)
    }

    private func saveAlertsCache() {
        let cache = GoodLocalAlertsCache(
            at: (localUpdatedAt ?? Date()).timeIntervalSince1970,
            alerts: localAlerts,
            items: localNews,
            placeName: localPlace
        )
        guard let data = try? JSONEncoder().encode(cache) else { return }
        try? data.write(to: alertsFile, options: .atomic)
    }

    // MARK: My area and permissions

    func setMyArea(name: String, lat: Double, lon: Double, radiusMiles: Double) {
        let area = GoodMyArea(
            name: name.isEmpty ? "My area" : name,
            lat: lat,
            lon: lon,
            radiusMiles: Self.clampRadius(radiusMiles),
            updatedAt: Date().timeIntervalSince1970
        )
        myArea = area
        saveMyArea()
        message = "My area saved: \(Int(area.radiusMiles)) miles around \(String(format: "%.2f", lat)), \(String(format: "%.2f", lon))."
    }

    func requestNotificationPermission() async -> Bool {
        let center = UNUserNotificationCenter.current()
        let settings = await withCheckedContinuation { continuation in
            center.getNotificationSettings { continuation.resume(returning: $0) }
        }
        if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
            return true
        }
        if settings.authorizationStatus == .denied { return false }
        return await withCheckedContinuation { continuation in
            center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                continuation.resume(returning: granted)
            }
        }
    }

    func setAlertsEnabled(_ on: Bool) async {
        if on {
            let granted = await requestNotificationPermission()
            alertsEnabled = granted
            defaults.set(granted, forKey: Self.alertsKey)
            if granted { await refreshLocalAlerts(notify: false) }
        } else {
            alertsEnabled = false
            defaults.set(false, forKey: Self.alertsKey)
        }
    }

    // MARK: Helpers

    static func clampRadius(_ value: Double) -> Double {
        guard value.isFinite else { return 25 }
        return min(100, max(1, value))
    }

    static func milesBetween(lat1: Double, lon1: Double, lat2: Double, lon2: Double) -> Double {
        let r = 3958.8
        let dLat = (lat2 - lat1) * .pi / 180
        let dLon = (lon2 - lon1) * .pi / 180
        let a = sin(dLat / 2) * sin(dLat / 2)
            + cos(lat1 * .pi / 180) * cos(lat2 * .pi / 180) * sin(dLon / 2) * sin(dLon / 2)
        return 2 * r * asin(min(1, sqrt(a)))
    }

    static func estimate(kinds: [String]) -> String {
        let bytes = kinds.reduce(0) { sum, key in
            sum + (GoodOfflineCatalog.kind(key)?.baseBytes ?? 0)
        }
        if bytes == 0 { return "Pick what to keep for this area." }
        let mb = Double(bytes) / 1_048_576
        let text = mb >= 1 ? String(format: "%.1f MB", mb) : "\(max(1, bytes / 1024)) KB"
        return "About \(text) at most; only records inside the circle are kept."
    }

    private var apiBase: String {
        let stored = defaults.string(forKey: "goodpalantir.apiBase") ?? ""
        let base = stored.isEmpty ? ThielBotServerClient.fallbackBase : stored
        return base.hasSuffix("/") ? String(base.dropLast()) : base
    }

    private static func getJSON(_ url: URL, timeout: TimeInterval = 15) async throws -> Any {
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("GoodPalantir/1.0", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status >= 200 && status < 300 else { throw URLError(.badServerResponse) }
        return try JSONSerialization.jsonObject(with: data)
    }

    private func manifest(force: Bool = false) async throws -> [String: Any] {
        if !force, let cached = manifestCache, Date().timeIntervalSince(manifestAt) < 600 {
            return cached
        }
        guard let url = URL(string: "\(Self.dataBase)/manifest.json") else { throw URLError(.badURL) }
        let raw = try await Self.getJSON(url, timeout: 12)
        guard let dict = raw as? [String: Any] else { throw URLError(.cannotParseResponse) }
        manifestCache = dict
        manifestAt = Date()
        return dict
    }

    private func sourceFiles(for kind: String, manifest: [String: Any]) -> [(name: String, file: String)] {
        let sources = manifest["sources"] as? [String: Any] ?? [:]
        let names: [String]
        switch kind {
        case "conflicts":
            if (sources["conflicts"] as? [String: Any])?["file"] as? String != nil {
                names = ["conflicts"]
            } else {
                names = ["conflict-gdelt", "conflict-acled"]
            }
        case "earthquakes": names = ["earthquakes-feed"]
        case "frontlines": names = ["frontline"]
        case "aircraft": names = ["aircraft"]
        case "news": names = ["news", "osint"]
        case "x": names = ["osint-x"]
        case "webcams": names = ["webcams"]
        case "flock": names = ["flock"]
        default: names = []
        }
        var out: [(String, String)] = []
        for name in names {
            let entry = sources[name] as? [String: Any] ?? [:]
            if let file = entry["file"] as? String, !file.isEmpty {
                out.append((name, file))
            }
        }
        return out
    }

    // MARK: Filtering

    private func inRadius(_ center: (lat: Double, lon: Double), radius: Double, lat: Double, lon: Double) -> Bool {
        Self.milesBetween(lat1: center.lat, lon1: center.lon, lat2: lat, lon2: lon) <= radius
    }

    private func compactFeature(_ raw: [String: Any], center: (lat: Double, lon: Double), radius: Double) -> [String: Any]? {
        guard let geometry = raw["geometry"] as? [String: Any] else { return nil }
        let type = gpString(geometry["type"])
        let props = raw["properties"] as? [String: Any] ?? [:]
        let coords = geometry["coordinates"] as? [Any] ?? []
        func pair(_ value: Any?) -> (lon: Double, lat: Double)? {
            guard let row = value as? [Any], row.count >= 2,
                  let lon = gpDouble(row[0]), let lat = gpDouble(row[1]) else { return nil }
            return (lon, lat)
        }
        if type == "Point" {
            guard let point = pair(coords), inRadius(center, radius: radius, lat: point.lat, lon: point.lon) else { return nil }
            var kept: [String: Any] = [
                "geometry": ["type": "Point", "coordinates": [point.lon, point.lat]],
            ]
            var outProps: [String: Any] = [:]
            for key in ["title", "link", "url", "source", "place", "mag", "time", "kind", "type", "name", "image"] {
                if let value = props[key] { outProps[key] = value }
            }
            kept["properties"] = outProps
            return kept
        }
        // Lines and polygons are kept when any vertex is inside the circle.
        var rings: [[Any]] = []
        func collect(_ value: Any) -> Bool {
            if let list = value as? [Any] {
                if let first = list.first, let point = pair(first), list.allSatisfy({ ($0 as? [Any])?.count ?? 0 >= 2 && ($0 is NSNumber || $0 is Double) }) {
                    // Not used: array of numbers is not a ring of pairs.
                    _ = point
                }
                if let row = list as? [[Any]], !row.isEmpty, row.allSatisfy({ $0.count >= 2 }) {
                    let points = row.compactMap { pair($0) }
                    if points.count >= 2 {
                        let near = points.contains { inRadius(center, radius: radius, lat: $0.lat, lon: $0.lon) }
                        if near {
                            let step = max(1, points.count / 60)
                            rings.append(points.enumerated().compactMap { index, point in
                                index % step == 0 ? [point.lon, point.lat] : nil
                            })
                        }
                        return near
                    }
                }
                var hit = false
                for item in list {
                    if collect(item) { hit = true }
                }
                return hit
            }
            return false
        }
        let near = collect(coords)
        guard near, !rings.isEmpty else { return nil }
        var outProps: [String: Any] = [:]
        for key in ["title", "link", "url", "source", "place", "mag", "time", "kind", "type", "name"] {
            if let value = props[key] { outProps[key] = value }
        }
        return [
            "geometry": ["type": "MultiLineString", "coordinates": rings],
            "properties": outProps,
        ]
    }

    private func featureCollectionFiltered(_ payload: Any, center: (lat: Double, lon: Double), radius: Double) -> [[String: Any]] {
        let features: [Any]
        if let dict = payload as? [String: Any], let rows = dict["features"] as? [Any] {
            features = rows
        } else if let rows = payload as? [Any] {
            features = rows
        } else {
            features = []
        }
        var kept: [[String: Any]] = []
        for raw in features {
            guard let feature = raw as? [String: Any] else { continue }
            if let compact = compactFeature(feature, center: center, radius: radius) {
                kept.append(compact)
            }
        }
        return kept
    }

    private func filterPosts(_ payload: Any, center: (lat: Double, lon: Double), radius: Double) -> [[String: Any]] {
        let rows: [Any]
        if let list = payload as? [Any] {
            rows = list
        } else if let dict = payload as? [String: Any], let list = dict["posts"] as? [Any] {
            rows = list
        } else {
            rows = []
        }
        var kept: [[String: Any]] = []
        for raw in rows {
            guard let row = raw as? [String: Any] else { continue }
            var lat = gpDouble(row["lat"])
            var lon = gpDouble(row["lon"])
            if let coords = row["coordinates"] as? [Any], coords.count >= 2 {
                lon = gpDouble(coords[0]) ?? lon
                lat = gpDouble(coords[1]) ?? lat
            }
            guard let la = lat, let lo = lon, inRadius(center, radius: radius, lat: la, lon: lo) else { continue }
            kept.append([
                "id": gpString(row["id"]),
                "title": gpString(row["content"]).isEmpty ? gpString(row["title"]) : gpString(row["content"]),
                "url": gpString(row["url"]),
                "account": gpString(row["account"]),
                "lat": la,
                "lon": lo,
                "time": gpDouble(row["timestamp"]) ?? 0,
            ])
        }
        return kept
    }

    private func filterFlock(_ payload: Any, center: (lat: Double, lon: Double), radius: Double) -> [[Any]] {
        let rows = (payload as? [String: Any])?["cameras"] as? [Any] ?? (payload as? [Any] ?? [])
        var kept: [[Any]] = []
        for raw in rows {
            if let row = raw as? [Any], row.count >= 3,
               let lat = gpDouble(row[1]), let lon = gpDouble(row[2]),
               inRadius(center, radius: radius, lat: lat, lon: lon) {
                kept.append(row)
            } else if let row = raw as? [String: Any],
                      let lat = gpDouble(row["lat"]), let lon = gpDouble(row["lon"]),
                      inRadius(center, radius: radius, lat: lat, lon: lon) {
                kept.append([
                    gpString(row["id"]), lat, lon, gpString(row["brand"]), gpString(row["operator"]),
                    gpDouble(row["direction"]) ?? "",
                ])
            }
        }
        return kept
    }

    private func filterAircraft(_ payload: Any, center: (lat: Double, lon: Double), radius: Double) -> [[String: Any]] {
        var rows: [Any] = []
        if let dict = payload as? [String: Any] {
            rows = (dict["ac"] as? [Any]) ?? (dict["aircraft"] as? [Any]) ?? (dict["features"] as? [Any]) ?? []
        } else if let list = payload as? [Any] {
            rows = list
        }
        var kept: [[String: Any]] = []
        for raw in rows {
            guard let row = raw as? [String: Any] else { continue }
            var lat = gpDouble(row["lat"])
            var lon = gpDouble(row["lon"])
            if let coords = (row["geometry"] as? [String: Any])?["coordinates"] as? [Any], coords.count >= 2 {
                lon = gpDouble(coords[0]) ?? lon
                lat = gpDouble(coords[1]) ?? lat
            }
            let props = row["properties"] as? [String: Any] ?? [:]
            if lat == nil { lat = gpDouble(props["lat"]) }
            if lon == nil { lon = gpDouble(props["lon"]) }
            guard let la = lat, let lo = lon, inRadius(center, radius: radius, lat: la, lon: lo) else { continue }
            kept.append([
                "hex": gpString(row["hex"]).isEmpty ? gpString(props["hex"]) : gpString(row["hex"]),
                "flight": gpString(row["flight"]).isEmpty ? gpString(props["flight"]) : gpString(row["flight"]),
                "t": gpString(row["t"]).isEmpty ? gpString(props["t"]) : gpString(row["t"]),
                "lat": la,
                "lon": lo,
                "track": gpDouble(row["track"]) ?? gpDouble(props["track"]) ?? 0,
            ])
        }
        return kept
    }

    private func loadBundledFlock() -> Any? {
        if let url = Bundle.main.url(forResource: "flock-cameras", withExtension: "json", subdirectory: "public"),
           let data = try? Data(contentsOf: url),
           let json = try? JSONSerialization.jsonObject(with: data) {
            return json
        }
        if let url = Bundle.main.url(forResource: "flock-cameras", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let json = try? JSONSerialization.jsonObject(with: data) {
            return json
        }
        return nil
    }

    // MARK: Saving an area

    func saveArea(name: String, lat: Double, lon: Double, radiusMiles: Double, kinds: [String], id existingId: String? = nil) async -> GoodOfflineArea? {
        let radius = Self.clampRadius(radiusMiles)
        let wanted = GoodOfflineCatalog.all.map(\.id).filter { kinds.contains($0) }
        guard !wanted.isEmpty else {
            error = "Pick at least one thing to keep."
            return nil
        }
        busy = true
        error = ""
        message = ""
        defer { busy = false }

        let manifest = (try? await manifest(force: true)) ?? [:]
        let center = (lat: lat, lon: lon)
        var data: [String: Any] = [:]
        var counts: [String: Int] = [:]
        var failed: [String] = []

        for kind in wanted {
            do {
                switch kind {
                case "flock":
                    let payload: Any?
                    if let bundled = loadBundledFlock() {
                        payload = bundled
                    } else if let source = sourceFiles(for: kind, manifest: manifest).first {
                        payload = try await Self.getJSON(URL(string: "\(Self.dataBase)/\(source.file)")!, timeout: 30)
                    } else {
                        payload = nil
                    }
                    let kept = filterFlock(payload ?? [:], center: center, radius: radius)
                    data[kind] = ["cameras": kept]
                    counts[kind] = kept.count
                case "x":
                    guard let source = sourceFiles(for: kind, manifest: manifest).first else {
                        failed.append(kind)
                        continue
                    }
                    let payload = try await Self.getJSON(URL(string: "\(Self.dataBase)/\(source.file)")!, timeout: 25)
                    let kept = filterPosts(payload, center: center, radius: radius)
                    data[kind] = ["posts": kept]
                    counts[kind] = kept.count
                case "aircraft":
                    guard let source = sourceFiles(for: kind, manifest: manifest).first else {
                        failed.append(kind)
                        continue
                    }
                    let payload = try await Self.getJSON(URL(string: "\(Self.dataBase)/\(source.file)")!, timeout: 25)
                    let kept = filterAircraft(payload, center: center, radius: radius)
                    data[kind] = ["aircraft": kept]
                    counts[kind] = kept.count
                case "alerts":
                    let (alerts, items, place) = try await fetchLocalFeed(center: center, radius: radius)
                    data[kind] = ["alerts": alerts.count, "items": items.count]
                    counts[kind] = alerts.count + items.count
                    _ = place
                default:
                    var features: [[String: Any]] = []
                    for source in sourceFiles(for: kind, manifest: manifest) {
                        guard let url = URL(string: "\(Self.dataBase)/\(source.file)") else { continue }
                        do {
                            let payload = try await Self.getJSON(url, timeout: 25)
                            features.append(contentsOf: featureCollectionFiltered(payload, center: center, radius: radius))
                        } catch {
                            // One source of a combined layer failing keeps the rest.
                            if sourceFiles(for: kind, manifest: manifest).count == 1 { throw error }
                        }
                    }
                    data[kind] = ["features": features]
                    counts[kind] = features.count
                }
            } catch {
                failed.append(kind)
            }
        }

        let areaId = existingId ?? "area-\(Int(Date().timeIntervalSince1970 * 1000))"
        var payload: [String: Any] = ["data": data]
        payload["kinds"] = wanted
        guard JSONSerialization.isValidJSONObject(payload),
              let encoded = try? JSONSerialization.data(withJSONObject: payload) else {
            error = "The area could not be saved."
            return nil
        }
        do {
            try encoded.write(to: areaFile(areaId), options: .atomic)
        } catch {
            self.error = "The area could not be written on this iPhone."
            return nil
        }
        let existing = areas.first { $0.id == areaId }
        let area = GoodOfflineArea(
            id: areaId,
            name: name.isEmpty ? "My area" : name,
            lat: lat,
            lon: lon,
            radiusMiles: radius,
            kinds: wanted,
            createdAt: existing?.createdAt ?? Date().timeIntervalSince1970,
            updatedAt: Date().timeIntervalSince1970,
            counts: counts,
            sizeBytes: encoded.count,
            failed: failed
        )
        if let index = areas.firstIndex(where: { $0.id == areaId }) {
            areas[index] = area
        } else {
            areas.insert(area, at: 0)
        }
        saveAreas()
        let total = counts.values.reduce(0, +)
        message = "Saved \(area.name): \(total) records, \(Self.sizeLabel(area.sizeBytes))\(failed.isEmpty ? "" : " (\(failed.joined(separator: ", ")) did not answer)")."
        return area
    }

    func refreshArea(_ id: String) async {
        guard let area = areas.first(where: { $0.id == id }) else { return }
        refreshing.insert(id)
        defer { refreshing.remove(id) }
        _ = await saveArea(name: area.name, lat: area.lat, lon: area.lon, radiusMiles: area.radiusMiles, kinds: area.kinds, id: area.id)
    }

    func deleteArea(_ id: String) {
        areas.removeAll { $0.id == id }
        try? fm.removeItem(at: areaFile(id))
        saveAreas()
        message = "Area removed."
    }

    /// Refresh areas older than six hours while online.
    func refreshDueAreas() async {
        guard error.isEmpty else { return }
        let now = Date().timeIntervalSince1970
        for area in areas where now - area.updatedAt > 6 * 3600 {
            await refreshArea(area.id)
        }
    }

    static func sizeLabel(_ bytes: Int) -> String {
        if bytes >= 1_048_576 { return String(format: "%.1f MB", Double(bytes) / 1_048_576) }
        if bytes >= 1024 { return "\(bytes / 1024) KB" }
        return "\(bytes) B"
    }

    // MARK: Local alerts and news

    private func fetchLocalFeed(center: (lat: Double, lon: Double), radius: Double) async throws -> ([GoodLocalItem], [GoodLocalItem], String) {
        let query = "lat=\(String(format: "%.4f", center.lat))&lon=\(String(format: "%.4f", center.lon))&radius=\(Int(radius))"
        guard let alertsURL = URL(string: "\(apiBase)/api/local/alerts?\(query)"),
              let newsURL = URL(string: "\(apiBase)/api/local/news?\(query)") else {
            throw URLError(.badURL)
        }
        async let alertsRaw = Self.getJSON(alertsURL, timeout: 20)
        async let newsRaw = Self.getJSON(newsURL, timeout: 20)
        let (alertsPayload, newsPayload) = try await (alertsRaw as? [String: Any] ?? [:], newsRaw as? [String: Any] ?? [:])
        func items(_ raw: Any) -> [GoodLocalItem] {
            let rows = raw as? [[String: Any]] ?? []
            return rows.compactMap { row in
                let title = gpString(row["title"]).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !title.isEmpty else { return nil }
                return GoodLocalItem(
                    id: gpString(row["id"]).isEmpty ? "local-\(title.prefix(24))" : gpString(row["id"]),
                    kind: gpString(row["kind"]).isEmpty ? "alert" : gpString(row["kind"]),
                    source: gpString(row["source"]),
                    title: title,
                    detail: gpString(row["detail"]).isEmpty ? gpString(row["snippet"]) : gpString(row["detail"]),
                    link: gpString(row["link"]).isEmpty ? gpString(row["url"]) : gpString(row["link"]),
                    timeMs: gpDouble(row["timeMs"]) ?? gpDouble(row["publishedMs"]),
                    lat: gpDouble(row["lat"]),
                    lon: gpDouble(row["lon"]),
                    distanceMiles: gpDouble(row["distanceMiles"])
                )
            }
        }
        let alerts = items(alertsPayload["alerts"] ?? [])
        let news = items(newsPayload["items"] ?? [])
        let place = newsPayload["place"] as? [String: Any] ?? [:]
        let placeName = [gpString(place["city"]), gpString(place["region"]), gpString(place["country"])]
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
        return (alerts, news, placeName)
    }

    /// Read the local alert list for "my area" and notify on new arrivals.
    @discardableResult
    func refreshLocalAlerts(notify: Bool) async -> Bool {
        guard let area = myArea else {
            error = "Save “My area” first."
            return false
        }
        busy = true
        error = ""
        defer { busy = false }
        do {
            let (alerts, news, place) = try await fetchLocalFeed(center: (lat: area.lat, lon: area.lon), radius: area.radiusMiles)
            let previousSeen = Set(defaults.stringArray(forKey: Self.seenKey) ?? [])
            let fresh = alerts.filter { !previousSeen.contains($0.id) }
            let firstTime = previousSeen.isEmpty
            localAlerts = alerts
            localNews = news
            localPlace = place
            localUpdatedAt = Date()
            saveAlertsCache()
            var seen = Array(previousSeen)
            for row in alerts where !seen.contains(row.id) { seen.append(row.id) }
            if seen.count > 500 { seen = Array(seen.suffix(500)) }
            defaults.set(seen, forKey: Self.seenKey)
            if notify && alertsEnabled && !firstTime && !fresh.isEmpty {
                await postNotifications(fresh)
            }
            return true
        } catch {
            self.error = "Local alerts are not answering right now. The saved list is still here."
            return false
        }
    }

    private func postNotifications(_ alerts: [GoodLocalItem]) async {
        let center = UNUserNotificationCenter.current()
        for row in alerts.prefix(4) {
            let content = UNMutableNotificationContent()
            content.title = row.source.isEmpty ? "Local alert" : "\(row.source) · Local alert"
            content.body = row.detail.isEmpty ? row.title : "\(row.title) — \(row.detail)"
            content.sound = .default
            let request = UNNotificationRequest(
                identifier: "goodpalantir.local.\(row.id)".prefix(120).description,
                content: content,
                trigger: nil
            )
            _ = try? await center.add(request)
        }
    }

    // MARK: Map overlay

    /// The saved records of every offline area, in map-ready shapes.
    func mapItems() -> [GoodOfflineMapItem] {
        var out: [GoodOfflineMapItem] = []
        for area in areas {
            guard let data = try? Data(contentsOf: areaFile(area.id)),
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let kinds = root["data"] as? [String: Any] else { continue }
            for (kind, raw) in kinds {
                guard let dict = raw as? [String: Any] else { continue }
                if let features = dict["features"] as? [[String: Any]] {
                    for (index, feature) in features.enumerated() {
                        let geometry = feature["geometry"] as? [String: Any] ?? [:]
                        let props = feature["properties"] as? [String: Any] ?? [:]
                        let title = gpString(props["title"]).isEmpty ? gpString(props["name"]) : gpString(props["title"])
                        let link = gpString(props["link"]).isEmpty ? gpString(props["url"]) : gpString(props["link"])
                        let type = gpString(geometry["type"])
                        if type == "Point", let coords = geometry["coordinates"] as? [Any], coords.count >= 2,
                           let lon = gpDouble(coords[0]), let lat = gpDouble(coords[1]) {
                            out.append(GoodOfflineMapItem(id: "\(area.id)-\(kind)-\(index)", layer: kind, title: title.isEmpty ? kind : title, link: link, kind: "point", lat: lat, lon: lon, rings: []))
                        } else if let rings = geometry["coordinates"] as? [[Any]] {
                            for (ringIndex, ring) in rings.enumerated() {
                                let points: [[Double]] = ring.compactMap { pair in
                                    guard let row = pair as? [Any], row.count >= 2,
                                          let lon = gpDouble(row[0]), let lat = gpDouble(row[1]) else { return nil }
                                    return [lon, lat]
                                }
                                guard points.count >= 2 else { continue }
                                out.append(GoodOfflineMapItem(id: "\(area.id)-\(kind)-\(index)-\(ringIndex)", layer: kind, title: title.isEmpty ? kind : title, link: link, kind: "line", lat: 0, lon: 0, rings: [points.flatMap { $0 }]))
                            }
                        }
                    }
                } else if let posts = dict["posts"] as? [[String: Any]] {
                    for (index, post) in posts.enumerated() {
                        guard let lat = gpDouble(post["lat"]), let lon = gpDouble(post["lon"]) else { continue }
                        out.append(GoodOfflineMapItem(id: "\(area.id)-\(kind)-\(index)", layer: kind, title: gpString(post["title"]).isEmpty ? "X post" : gpString(post["title"]), link: gpString(post["url"]), kind: "point", lat: lat, lon: lon, rings: []))
                    }
                } else if kind == "aircraft", let rows = dict["aircraft"] as? [[String: Any]] {
                    for (index, row) in rows.enumerated() {
                        guard let lat = gpDouble(row["lat"]), let lon = gpDouble(row["lon"]) else { continue }
                        out.append(GoodOfflineMapItem(id: "\(area.id)-aircraft-\(index)", layer: kind, title: gpString(row["flight"]).isEmpty ? gpString(row["hex"]) : gpString(row["flight"]), link: "", kind: "point", lat: lat, lon: lon, rings: []))
                    }
                } else if kind == "flock", let rows = dict["cameras"] as? [[Any]] {
                    for (index, row) in rows.enumerated() {
                        guard row.count >= 3, let lat = gpDouble(row[1]), let lon = gpDouble(row[2]) else { continue }
                        let brand = row.count > 3 ? gpString(row[3]) : ""
                        let operatorName = row.count > 4 ? gpString(row[4]) : ""
                        out.append(GoodOfflineMapItem(id: "\(area.id)-flock-\(index)", layer: kind, title: brand.isEmpty ? (operatorName.isEmpty ? "ALPR camera" : operatorName) : brand, link: "", kind: "point", lat: lat, lon: lon, rings: []))
                    }
                }
            }
        }
        return out
    }

    // MARK: Backup

    func exportAreas() -> [[String: Any]] {
        areas.map { area in
            [
                "id": area.id, "name": area.name, "lat": area.lat, "lon": area.lon,
                "radiusMiles": area.radiusMiles, "kinds": area.kinds,
                "createdAt": area.createdAt, "updatedAt": area.updatedAt,
                "counts": area.counts, "sizeBytes": area.sizeBytes,
            ]
        }
    }

    func importAreas(_ raw: Any?) {
        guard let rows = raw as? [[String: Any]] else { return }
        for row in rows {
            guard let name = row["name"] as? String, let lat = gpDouble(row["lat"]), let lon = gpDouble(row["lon"]) else { continue }
            let id = gpString(row["id"])
            guard !id.isEmpty, !areas.contains(where: { $0.id == id }) else { continue }
            let area = GoodOfflineArea(
                id: id, name: name, lat: lat, lon: lon,
                radiusMiles: Self.clampRadius(gpDouble(row["radiusMiles"]) ?? 25),
                kinds: (row["kinds"] as? [String]) ?? [],
                createdAt: gpDouble(row["createdAt"]) ?? Date().timeIntervalSince1970,
                updatedAt: gpDouble(row["updatedAt"]) ?? 0,
                counts: (row["counts"] as? [String: Int]) ?? [:],
                sizeBytes: Int(gpDouble(row["sizeBytes"]) ?? 0),
                failed: []
            )
            areas.append(area)
            // The records themselves come with the next refresh.
        }
        saveAreas()
    }
}

// MARK: - Views

/// The area step in first-run setup and the "My area" block in Settings.
struct GoodAreaSettingsView: View {
    @ObservedObject var store: GoodOfflineStore
    var showsOfflineButton: Bool = true
    @State private var name = "My area"
    @State private var lat = 39.8283
    @State private var lon = -98.5795
    @State private var radius = 25.0
    @State private var locationMessage = ""
    @State private var locating = false
    @State private var loaded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            GoodSectionTitle(title: "My area")
            Text("Local alerts and news follow one centre and radius. Nothing leaves this iPhone except the question for that box.")
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
                .lineSpacing(2)
            GoodGroupCard {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(store.myArea?.name ?? name)
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            Text(String(format: "%.3f, %.3f · %d miles", lat, lon, Int(radius)))
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        Spacer(minLength: 6)
                        GoodPill(text: "\(Int(radius)) mi", tint: GoodStyle.blue)
                    }
                    HStack(spacing: 8) {
                        GoodSecondaryButton(title: locating ? "Finding you…" : "Use my location", symbol: "location.fill") {
                            locate()
                        }
                        .disabled(locating)
                        GoodPrimaryButton(title: "Save my area", symbol: "mappin.and.ellipse") {
                            store.setMyArea(name: name, lat: lat, lon: lon, radiusMiles: radius)
                        }
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Radius: \(Int(radius)) miles")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        Slider(value: $radius, in: 1...100, step: 1)
                            .tint(GoodStyle.blue)
                            .onChange(of: radius) { _ in
                                if store.myArea != nil {
                                    store.setMyArea(name: store.myArea?.name ?? name, lat: store.myArea?.lat ?? lat, lon: store.myArea?.lon ?? lon, radiusMiles: radius)
                                }
                            }
                    }
                    Toggle(isOn: Binding(
                        get: { store.alertsEnabled },
                        set: { on in Task { await store.setAlertsEnabled(on) } }
                    )) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Local alerts")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            Text("A notification from background refresh when a new NWS, USGS, GDACS or conflict alert lands in my area.")
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                                .lineSpacing(2)
                        }
                    }
                    .tint(GoodStyle.blue)
                    if !locationMessage.isEmpty {
                        Text(locationMessage)
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
                .padding(14)
            }
            if store.myArea != nil {
                GoodSecondaryButton(title: "Refresh local alerts and news", symbol: "arrow.clockwise") {
                    Task { await store.refreshLocalAlerts(notify: false) }
                }
                GoodLocalFeedList(alerts: store.localAlerts, news: store.localNews, place: store.localPlace, updatedAt: store.localUpdatedAt)
            }
        }
        .onAppear {
            guard !loaded else { return }
            loaded = true
            if let area = store.myArea {
                name = area.name
                lat = area.lat
                lon = area.lon
                radius = area.radiusMiles
            }
        }
    }

    private func locate() {
        locating = true
        locationMessage = ""
        let requester = GoodLocationRequester()
        requester.request { location in
            DispatchQueue.main.async {
                locating = false
                if let coordinate = location?.coordinate {
                    lat = coordinate.latitude
                    lon = coordinate.longitude
                    locationMessage = "Centred on this iPhone."
                    store.setMyArea(name: name, lat: lat, lon: lon, radiusMiles: radius)
                } else {
                    locationMessage = "Location was not allowed. Turn it on in Settings to centre on you."
                }
            }
        }
    }
}

struct GoodLocalFeedList: View {
    let alerts: [GoodLocalItem]
    let news: [GoodLocalItem]
    let place: String
    let updatedAt: Date?
    @State private var tab = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                GoodSectionTitle(title: "Local alerts and news")
                Spacer(minLength: 4)
                if let updatedAt {
                    Text(updatedAt.formatted(.relative(presentation: .named)))
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            if !place.isEmpty {
                Text(place)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            GoodSegmentedBar(items: ["Alerts (\(alerts.count))", "Local news (\(news.count))"], selection: $tab)
            let rows = tab == 0 ? alerts : news
            if rows.isEmpty {
                GoodEmptyLine(text: tab == 0 ? "No alerts were found in this area." : "No local news came back for this area.")
            } else {
                VStack(spacing: 8) {
                    ForEach(rows.prefix(40)) { row in
                        Button {
                            if !row.link.isEmpty { GoodLinks.open(row.link) }
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(row.source.isEmpty ? (row.kind == "news" ? "Local news" : "Alert") : row.source)
                                        .font(.system(size: 10, weight: .heavy))
                                        .tracking(0.6)
                                        .foregroundStyle(GoodStyle.blue)
                                    if let miles = row.distanceMiles {
                                        Text(String(format: "%.1f mi", miles))
                                            .font(.system(size: 10, weight: .semibold))
                                            .foregroundStyle(GoodStyle.dim)
                                    }
                                    Spacer(minLength: 4)
                                    if let ms = row.timeMs, ms > 0 {
                                        Text(gpDateText(ms))
                                            .font(.system(size: 10))
                                            .foregroundStyle(GoodStyle.dim)
                                    }
                                }
                                Text(row.title)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                if !row.detail.isEmpty {
                                    Text(row.detail)
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(3)
                                        .multilineTextAlignment(.leading)
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(row.link.isEmpty)
                    }
                }
            }
        }
    }
}

/// Pick a centre on a map, choose a size from 1 to 100 miles and what to keep.
struct GoodOfflineAreaEditorView: View {
    @ObservedObject var store: GoodOfflineStore
    var center: CLLocationCoordinate2D
    var suggestedName: String = ""
    let onSaved: (GoodOfflineArea) -> Void
    let onClose: () -> Void

    @State private var name = ""
    @State private var position: MapCameraPosition
    @State private var picked: CLLocationCoordinate2D
    @State private var radius = 25.0
    @State private var kinds: Set<String> = ["conflicts", "earthquakes", "news", "alerts"]
    @State private var saving = false

    init(store: GoodOfflineStore, center: CLLocationCoordinate2D, suggestedName: String = "", onSaved: @escaping (GoodOfflineArea) -> Void, onClose: @escaping () -> Void) {
        self.store = store
        self.center = center
        self.suggestedName = suggestedName
        self.onSaved = onSaved
        self.onClose = onClose
        _position = State(initialValue: .region(MKCoordinateRegion(center: center, span: MKCoordinateSpan(latitudeDelta: 1.2, longitudeDelta: 1.2))))
        _picked = State(initialValue: center)
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    GoodMark()
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Save this area offline")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        Text("Stored on this iPhone only, kept in device backup")
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    Spacer(minLength: 6)
                    GoodBarButton(symbol: "xmark", label: "Close offline area editor") { onClose() }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        MapReader { proxy in
                            Map(position: $position) {
                                Marker("Centre", coordinate: picked).tint(GoodStyle.blue)
                                MapCircle(center: picked, radius: radius * 1609.34)
                                    .foregroundStyle(GoodStyle.blue.opacity(0.16))
                                    .stroke(GoodStyle.blue, lineWidth: 1.5)
                            }
                            .frame(height: 220)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                            .onTapGesture { screenPoint in
                                if let coordinate = proxy.convert(screenPoint, from: .local) {
                                    picked = coordinate
                                    position = .region(MKCoordinateRegion(center: coordinate, span: MKCoordinateSpan(latitudeDelta: 1.2, longitudeDelta: 1.2)))
                                }
                            }
                        }
                        Text(String(format: "Centre %.3f, %.3f", picked.latitude, picked.longitude))
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                        TextField("Area name", text: $name)
                            .goodFieldChrome()
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Size: \(Int(radius)) miles")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            Slider(value: $radius, in: 1...100, step: 1)
                                .tint(GoodStyle.blue)
                        }
                        Text(GoodOfflineStore.estimate(kinds: Array(kinds)))
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                        GoodSectionTitle(title: "Save in this area")
                        VStack(spacing: 0) {
                            ForEach(GoodOfflineCatalog.all) { kind in
                                Toggle(isOn: Binding(
                                    get: { kinds.contains(kind.id) },
                                    set: { on in
                                        if on { kinds.insert(kind.id) } else { kinds.remove(kind.id) }
                                    }
                                )) {
                                    HStack(spacing: 10) {
                                        Image(systemName: kind.symbol)
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(GoodStyle.blue)
                                            .frame(width: 28, height: 28)
                                            .background(GoodStyle.card2)
                                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(kind.title)
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(GoodStyle.ink)
                                            Text(kind.detail)
                                                .font(.system(size: 11))
                                                .foregroundStyle(GoodStyle.dim)
                                        }
                                    }
                                }
                                .tint(GoodStyle.blue)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                if kind.id != GoodOfflineCatalog.all.last?.id { GoodSettingsDivider() }
                            }
                        }
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        if saving {
                            HStack {
                                GoodLoadingBar(text: "Saving \(Int(radius)) miles around this centre…")
                                    .frame(maxWidth: 320)
                                Spacer(minLength: 0)
                            }
                        }
                        if !store.error.isEmpty {
                            Text(store.error)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.red)
                        }
                        GoodPrimaryButton(title: saving ? "Saving…" : "Save this area offline", symbol: "arrow.down.circle.fill") {
                            save()
                        }
                        .disabled(saving || kinds.isEmpty)
                        .opacity(saving || kinds.isEmpty ? 0.55 : 1)
                    }
                    .padding(16)
                    .padding(.bottom, 28)
                }
            }
        }
        .onAppear {
            if name.isEmpty { name = suggestedName.isEmpty ? "My area" : suggestedName }
        }
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func save() {
        saving = true
        let center = picked
        let surrounded = radius
        let selected = GoodOfflineCatalog.all.map(\.id).filter { kinds.contains($0) }
        let label = name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "My area" : name
        Task {
            let area = await store.saveArea(name: label, lat: center.latitude, lon: center.longitude, radiusMiles: surrounded, kinds: selected)
            await MainActor.run {
                saving = false
                if let area {
                    onSaved(area)
                    onClose()
                }
            }
        }
    }
}

/// Settings page: saved areas, my area and the local alert list.
struct GoodOfflineAreasPage: View {
    @ObservedObject var store: GoodOfflineStore
    @State private var editorCenter: CLLocationCoordinate2D?
    @State private var editorName = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                GoodAreaSettingsView(store: store)
                GoodSectionTitle(title: "Offline areas")
                Text("Pick a centre and a size from 1 to 100 miles, then choose what to keep. Refresh happens when you tap Refresh or with background refresh while online.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                GoodPrimaryButton(title: "New offline area", symbol: "plus.circle.fill") {
                    editorCenter = CLLocationCoordinate2D(
                        latitude: store.myArea?.lat ?? 39.8283,
                        longitude: store.myArea?.lon ?? -98.5795
                    )
                    editorName = "My area"
                }
                if store.areas.isEmpty {
                    GoodEmptyLine(text: "No offline areas yet.")
                } else {
                    ForEach(store.areas) { area in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .top, spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(area.name)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                    Text(String(format: "%.2f, %.2f · %d miles · %@", area.lat, area.lon, Int(area.radiusMiles), GoodOfflineStore.sizeLabel(area.sizeBytes)))
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                                Spacer(minLength: 6)
                                if store.refreshing.contains(area.id) {
                                    GoodLoadingBar(text: "Refreshing", compact: true)
                                        .frame(width: 120)
                                }
                            }
                            let counted = area.counts.filter { $0.value > 0 }
                                .sorted { $0.key < $1.key }
                                .map { "\(GoodOfflineCatalog.kind($0.key)?.title ?? $0.key): \($0.value)" }
                                .joined(separator: " · ")
                            Text(counted.isEmpty ? "Nothing saved yet" : counted)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(GoodStyle.dim)
                            if !area.failed.isEmpty {
                                Text("Did not answer: \(area.failed.joined(separator: ", "))")
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.amber)
                            }
                            Text("Updated \(Date(timeIntervalSince1970: area.updatedAt).formatted(.relative(presentation: .named)))")
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                            HStack(spacing: 8) {
                                GoodSecondaryButton(title: "Refresh", symbol: "arrow.clockwise") {
                                    Task { await store.refreshArea(area.id) }
                                }
                                .disabled(store.busy)
                                GoodSecondaryButton(title: "Remove", symbol: "trash") {
                                    store.deleteArea(area.id)
                                }
                                .disabled(store.busy)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                }
                if !store.message.isEmpty {
                    Text(store.message)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.blue)
                }
                if store.busy && !store.refreshing.isEmpty {
                    HStack {
                        GoodLoadingBar(text: "Refreshing offline areas…")
                            .frame(maxWidth: 320)
                        Spacer(minLength: 0)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .sheet(item: Binding(
            get: { editorCenter.map { GoodEditorCenter(center: $0) } },
            set: { if $0 == nil { editorCenter = nil } }
        )) { item in
            GoodOfflineAreaEditorView(
                store: store,
                center: item.center,
                suggestedName: editorName,
                onSaved: { _ in },
                onClose: { editorCenter = nil }
            )
        }
    }
}

private struct GoodEditorCenter: Identifiable {
    let id = UUID()
    let center: CLLocationCoordinate2D
}

/// The quick "Save this area offline" button for the Maps layer sheet.
struct GoodOfflineQuickButton: View {
    @ObservedObject var offline = GoodOfflineStore.shared
    let region: MKCoordinateRegion
    @State private var showEditor = false
    @State private var name = ""

    private var center: CLLocationCoordinate2D { region.center }
    private var radiusMiles: Double {
        let latMiles = region.span.latitudeDelta * 69 / 2
        let lonMiles = region.span.longitudeDelta * 69 * cos(region.center.latitude * .pi / 180) / 2
        return GoodOfflineStore.clampRadius(max(latMiles, lonMiles))
    }

    var body: some View {
        GoodSecondaryButton(title: "Save this area offline", symbol: "arrow.down.circle") {
            name = String(format: "Area %.2f, %.2f", center.latitude, center.longitude)
            showEditor = true
        }
        .sheet(isPresented: $showEditor) {
            GoodOfflineAreaEditorView(
                store: offline,
                center: center,
                suggestedName: name,
                onSaved: { _ in },
                onClose: { showEditor = false }
            )
        }
    }
}
