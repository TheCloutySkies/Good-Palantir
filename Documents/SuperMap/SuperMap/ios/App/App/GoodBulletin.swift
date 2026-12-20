import SwiftUI
import UIKit
import PhotosUI

// MARK: - Social data

struct GoodPersonItem: Identifiable, Equatable {
    let id: String
    let displayName: String
    let emoji: String
    let handle: String
    let photoURL: String
    let presence: String
    let bio: String
    let headline: String
    let accountNumber: String

    var payload: [String: Any] {
        [
            "uid": id,
            "displayName": displayName,
            "emoji": emoji,
            "handle": handle,
            "photoURL": photoURL,
            "presence": presence,
            "bio": bio,
            "headline": headline,
            "accountNumber": accountNumber,
        ]
    }

    static func parse(_ row: [String: Any], fallbackUid: String = "") -> GoodPersonItem? {
        let rawUid = gpString(row["uid"]).isEmpty ? gpString(row["id"]) : gpString(row["uid"])
        let uid = rawUid.isEmpty ? fallbackUid : rawUid
        guard !uid.isEmpty else { return nil }
        let handle = gpString(row["handle"])
        let rawName = gpString(row["displayName"])
        let generic = rawName.isEmpty || rawName.lowercased() == "member" || rawName.lowercased() == "anonymous"
        return GoodPersonItem(
            id: uid,
            displayName: generic ? (handle.isEmpty ? "Member" : handle) : rawName,
            emoji: gpString(row["emoji"]).isEmpty ? "◈" : gpString(row["emoji"]),
            handle: handle,
            photoURL: gpString(row["photoURL"]),
            presence: gpString(row["presence"]).isEmpty ? "offline" : gpString(row["presence"]),
            bio: gpString(row["bio"]),
            headline: gpString(row["headline"]).isEmpty ? gpString(row["bulletinTagline"]) : gpString(row["headline"]),
            accountNumber: gpString(row["accountNumber"])
        )
    }

    static func list(_ raw: Any?) -> [GoodPersonItem] {
        (raw as? [[String: Any]] ?? []).compactMap { GoodPersonItem.parse($0) }
    }
}

struct GoodCommentItem: Identifiable, Equatable {
    let id: String
    let authorUid: String
    let authorName: String
    let authorEmoji: String
    let authorHandle: String
    let body: String
    let createdAtMs: Double
    let canDelete: Bool

    var person: GoodPersonItem {
        GoodPersonItem(id: authorUid, displayName: authorName, emoji: authorEmoji, handle: authorHandle, photoURL: "", presence: "offline", bio: "", headline: "", accountNumber: "")
    }

    static func list(_ raw: Any?) -> [GoodCommentItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodCommentItem(
                id: id,
                authorUid: gpString(row["authorUid"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                authorHandle: gpString(row["authorHandle"]),
                body: gpString(row["body"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0,
                canDelete: gpBool(row["canDelete"])
            )
        }
    }
}

struct GoodBulletinItem: Identifiable, Equatable {
    let id: String
    let authorUid: String
    let authorName: String
    let authorEmoji: String
    let authorHandle: String
    let authorPhotoURL: String
    let title: String
    let body: String
    let mood: String
    let createdAtMs: Double
    let mine: Bool

    var person: GoodPersonItem {
        GoodPersonItem(id: authorUid, displayName: authorName, emoji: authorEmoji, handle: authorHandle, photoURL: authorPhotoURL, presence: "offline", bio: "", headline: "", accountNumber: "")
    }

    static func list(_ raw: Any?) -> [GoodBulletinItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodBulletinItem(
                id: id,
                authorUid: gpString(row["authorUid"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                authorHandle: gpString(row["authorHandle"]),
                authorPhotoURL: gpString(row["authorPhotoURL"]),
                title: gpString(row["title"]),
                body: gpString(row["body"]),
                mood: gpString(row["mood"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0,
                mine: gpBool(row["mine"])
            )
        }
    }
}

struct GoodActivityItem: Identifiable, Equatable {
    let id: String
    let actorUid: String
    let actorName: String
    let actorEmoji: String
    let actorPhotoURL: String
    let type: String
    let text: String
    let createdAtMs: Double

    var person: GoodPersonItem {
        GoodPersonItem(id: actorUid, displayName: actorName, emoji: actorEmoji, handle: "", photoURL: actorPhotoURL, presence: "offline", bio: "", headline: "", accountNumber: "")
    }

    static func list(_ raw: Any?) -> [GoodActivityItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodActivityItem(
                id: id,
                actorUid: gpString(row["actorUid"]),
                actorName: gpString(row["actorName"]).isEmpty ? "Member" : gpString(row["actorName"]),
                actorEmoji: gpString(row["actorEmoji"]).isEmpty ? "◈" : gpString(row["actorEmoji"]),
                actorPhotoURL: gpString(row["actorPhotoURL"]),
                type: gpString(row["type"]),
                text: gpString(row["text"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0
            )
        }
    }
}

struct GoodAlbumItem: Identifiable, Equatable {
    let id: String
    let ownerUid: String
    let ownerName: String
    let title: String
    let description: String
    let createdAtMs: Double
    let mine: Bool

    var owner: GoodPersonItem {
        GoodPersonItem(id: ownerUid, displayName: ownerName, emoji: "◈", handle: "", photoURL: "", presence: "offline", bio: "", headline: "", accountNumber: "")
    }

    static func list(_ raw: Any?) -> [GoodAlbumItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodAlbumItem(
                id: id,
                ownerUid: gpString(row["ownerUid"]),
                ownerName: gpString(row["ownerName"]).isEmpty ? "Member" : gpString(row["ownerName"]),
                title: gpString(row["title"]).isEmpty ? "Album" : gpString(row["title"]),
                description: gpString(row["description"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0,
                mine: gpBool(row["mine"])
            )
        }
    }
}

struct GoodPhotoItem: Identifiable, Equatable {
    let id: String
    let albumId: String
    let ownerUid: String
    let ownerName: String
    let url: String
    let caption: String
    let createdAtMs: Double
    let mine: Bool

    static func list(_ raw: Any?) -> [GoodPhotoItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodPhotoItem(
                id: id,
                albumId: gpString(row["albumId"]),
                ownerUid: gpString(row["ownerUid"]),
                ownerName: gpString(row["ownerName"]).isEmpty ? "Member" : gpString(row["ownerName"]),
                url: gpString(row["url"]),
                caption: gpString(row["caption"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0,
                mine: gpBool(row["mine"])
            )
        }
    }
}

struct GoodStatusItem: Identifiable, Equatable {
    let id: String
    let text: String
    let summary: String
    let createdAtMs: Double

    static func list(_ raw: Any?) -> [GoodStatusItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodStatusItem(
                id: id,
                text: gpString(row["text"]),
                summary: gpString(row["summary"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0
            )
        }
    }
}

struct GoodProfileItem: Equatable {
    let uid: String
    let displayName: String
    let emoji: String
    let handle: String
    let accountNumber: String
    let photoURL: String
    let presence: String
    let mood: String
    let headline: String
    let aboutMe: String
    let interests: String
    let music: String
    let profileTheme: String
    let customCss: String
    let profileViews: Double
    let lastActiveMs: Double
    let visibility: String
    let isSelf: Bool
    let isPal: Bool
    let locked: Bool
    let showPals: Bool
    let palsCount: Int
    let topFriends: [String]
    let palUids: [String]
    let pending: Bool
    let comments: [GoodCommentItem]
    let statuses: [GoodStatusItem]
    let albums: [GoodAlbumItem]
    let topPeople: [GoodPersonItem]
    let palsPeople: [GoodPersonItem]

    var person: GoodPersonItem {
        GoodPersonItem(id: uid, displayName: displayName, emoji: emoji, handle: handle, photoURL: photoURL, presence: presence, bio: aboutMe, headline: headline, accountNumber: accountNumber)
    }

    var interestList: [String] {
        interests.split(whereSeparator: { $0 == "," || $0 == "\n" })
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    static func parse(_ raw: [String: Any]?) -> GoodProfileItem? {
        guard let raw else { return nil }
        let uid = gpString(raw["uid"])
        guard !uid.isEmpty else { return nil }
        return GoodProfileItem(
            uid: uid,
            displayName: gpString(raw["displayName"]).isEmpty ? "Member" : gpString(raw["displayName"]),
            emoji: gpString(raw["emoji"]).isEmpty ? "◈" : gpString(raw["emoji"]),
            handle: gpString(raw["handle"]),
            accountNumber: gpString(raw["accountNumber"]),
            photoURL: gpString(raw["photoURL"]),
            presence: gpString(raw["presence"]).isEmpty ? "offline" : gpString(raw["presence"]),
            mood: gpString(raw["mood"]),
            headline: gpString(raw["headline"]),
            aboutMe: gpString(raw["aboutMe"]),
            interests: gpString(raw["interests"]),
            music: gpString(raw["music"]),
            profileTheme: gpString(raw["profileTheme"]).isEmpty ? "midnight" : gpString(raw["profileTheme"]),
            customCss: gpString(raw["customCss"]),
            profileViews: gpDouble(raw["profileViews"]) ?? 0,
            lastActiveMs: gpDouble(raw["lastActiveMs"]) ?? 0,
            visibility: gpString(raw["visibility"]).isEmpty ? "public" : gpString(raw["visibility"]),
            isSelf: gpBool(raw["isSelf"]),
            isPal: gpBool(raw["isPal"]),
            locked: gpBool(raw["locked"]),
            showPals: gpBool(raw["showPals"]),
            palsCount: Int(gpDouble(raw["palsCount"]) ?? 0),
            topFriends: (raw["topFriends"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty },
            palUids: (raw["palUids"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty },
            pending: gpBool(raw["pending"]),
            comments: GoodCommentItem.list(raw["comments"]),
            statuses: GoodStatusItem.list(raw["statuses"]),
            albums: GoodAlbumItem.list(raw["albums"]),
            topPeople: GoodPersonItem.list(raw["topPeople"]),
            palsPeople: GoodPersonItem.list(raw["palsPeople"])
        )
    }
}

struct GoodFriendRequestItem: Identifiable, Equatable {
    let id: String
    let fromUid: String
    let toUid: String
    let person: GoodPersonItem

    static func list(_ raw: Any?) -> [GoodFriendRequestItem] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            let fromUid = gpString(row["fromUid"])
            let toUid = gpString(row["toUid"])
            let person = GoodPersonItem.parse(row["person"] as? [String: Any] ?? [:], fallbackUid: fromUid.isEmpty ? toUid : fromUid)
            guard let person else { return nil }
            return GoodFriendRequestItem(id: id, fromUid: fromUid, toUid: toUid, person: person)
        }
    }
}

struct GoodBoardItem: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
    let emoji: String
    let threadCount: Int
    let memberCount: Int
    let joined: Bool
    let mine: Bool
}

struct GoodThreadItem: Identifiable, Equatable {
    let id: String
    let boardId: String
    let title: String
    let authorUid: String
    let authorName: String
    let authorEmoji: String
    let replyCount: Int
    let updatedMs: Double
    let sticky: Bool
}

struct GoodPostItem: Identifiable, Equatable {
    let id: String
    let body: String
    let authorUid: String
    let authorName: String
    let authorEmoji: String
    let createdAtMs: Double
    let original: Bool
}

struct GoodThemeOption: Identifiable, Equatable {
    let id: String
    let label: String
}

struct GoodBulletinData: Equatable {
    var signedIn = false
    var realAccount = false
    var uid = ""
    var name = ""
    var emoji = "◈"
    var handle = ""
    var photoURL = ""
    var boards: [GoodBoardItem] = []
    var threads: [GoodThreadItem] = []
    var posts: [GoodPostItem] = []
    var boardId = ""
    var threadId = ""
    var bulletins: [GoodBulletinItem] = []
    var bulletinComments: [GoodCommentItem] = []
    var bulletinId = ""
    var activity: [GoodActivityItem] = []
    var albums: [GoodAlbumItem] = []
    var photos: [GoodPhotoItem] = []
    var albumId = ""
    var profile: GoodProfileItem?
    var requests: [GoodFriendRequestItem] = []
    var sentRequests: [GoodFriendRequestItem] = []
    var pals: [GoodPersonItem] = []
    var people: [GoodPersonItem] = []
    var searching = false
    var themes: [GoodThemeOption] = []
    var error = ""
    var busy = false
    var budget = GoodUploadBudget()

    static let empty = GoodBulletinData()

    static func parse(_ raw: [String: Any]?) -> GoodBulletinData {
        guard let raw else { return .empty }
        var data = GoodBulletinData()
        data.signedIn = gpBool(raw["signedIn"])
        data.realAccount = gpBool(raw["realAccount"])
        data.uid = gpString(raw["uid"])
        data.name = gpString(raw["name"])
        data.emoji = gpString(raw["emoji"]).isEmpty ? "◈" : gpString(raw["emoji"])
        data.handle = gpString(raw["handle"])
        data.photoURL = gpString(raw["photoURL"])
        data.boardId = gpString(raw["boardId"])
        data.threadId = gpString(raw["threadId"])
        data.bulletinId = gpString(raw["bulletinId"])
        data.albumId = gpString(raw["albumId"])
        data.error = gpString(raw["error"])
        data.busy = gpBool(raw["busy"])
        data.searching = gpBool(raw["searching"])
        data.budget = GoodUploadBudget.parse(raw["budget"] as? [String: Any])
        data.boards = (raw["boards"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodBoardItem(
                id: id,
                name: gpString(row["name"]).isEmpty ? "Group" : gpString(row["name"]),
                description: gpString(row["description"]),
                emoji: gpString(row["emoji"]).isEmpty ? "💬" : gpString(row["emoji"]),
                threadCount: Int(gpDouble(row["threadCount"]) ?? 0),
                memberCount: Int(gpDouble(row["memberCount"]) ?? 0),
                joined: gpBool(row["joined"]),
                mine: gpBool(row["mine"])
            )
        }
        data.threads = (raw["threads"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodThreadItem(
                id: id,
                boardId: gpString(row["boardId"]),
                title: gpString(row["title"]).isEmpty ? "Untitled thread" : gpString(row["title"]),
                authorUid: gpString(row["authorUid"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                replyCount: Int(gpDouble(row["replyCount"]) ?? 0),
                updatedMs: gpDouble(row["updatedMs"]) ?? 0,
                sticky: gpBool(row["sticky"])
            )
        }
        data.posts = (raw["posts"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodPostItem(
                id: id,
                body: gpString(row["body"]),
                authorUid: gpString(row["authorUid"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0,
                original: gpBool(row["original"])
            )
        }
        data.bulletins = GoodBulletinItem.list(raw["bulletins"])
        data.bulletinComments = GoodCommentItem.list(raw["bulletinComments"])
        data.activity = GoodActivityItem.list(raw["activity"])
        data.albums = GoodAlbumItem.list(raw["albums"])
        data.photos = GoodPhotoItem.list(raw["photos"])
        data.profile = GoodProfileItem.parse(raw["profile"] as? [String: Any])
        data.requests = GoodFriendRequestItem.list(raw["requests"])
        data.sentRequests = GoodFriendRequestItem.list(raw["sentRequests"])
        data.pals = GoodPersonItem.list(raw["pals"])
        data.people = GoodPersonItem.list(raw["people"])
        data.themes = (raw["themes"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodThemeOption(id: id, label: gpString(row["label"]).isEmpty ? id : gpString(row["label"]))
        }
        return data
    }
}

final class GoodBulletinStore: ObservableObject {
    static let shared = GoodBulletinStore()
    @Published var data: GoodBulletinData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - Theme

private func goodSocialHexColor(_ raw: String, fallback: Color) -> Color {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.hasPrefix("#") else { return fallback }
    let hex = String(text.dropFirst())
    if hex.count == 6, let value = UInt32(hex, radix: 16) { return Color(gpHex: value) }
    if hex.count == 3 {
        let expanded = hex.map { "\($0)\($0)" }.joined()
        if let value = UInt32(expanded, radix: 16) { return Color(gpHex: value) }
    }
    return fallback
}

struct GoodSocialPalette {
    let accent: Color
    let bg: Color
    let card: Color
    let ink: Color

    init(_ profile: GoodProfileItem) {
        var accent = Color(gpHex: 0x60A5FA)
        var bg = Color(gpHex: 0x0B1020)
        var card = Color(gpHex: 0x131B31)
        var ink = Color(gpHex: 0xE6EDF7)
        switch profile.profileTheme {
        case "matrix":
            accent = Color(gpHex: 0x4ADE80); bg = Color(gpHex: 0x06130D); card = Color(gpHex: 0x0D2118); ink = Color(gpHex: 0xD7F5E2)
        case "sunset":
            accent = Color(gpHex: 0xFB923C); bg = Color(gpHex: 0x1B0F12); card = Color(gpHex: 0x2A171C); ink = Color(gpHex: 0xFFE9DC)
        case "ocean":
            accent = Color(gpHex: 0x22D3EE); bg = Color(gpHex: 0x071824); card = Color(gpHex: 0x0D2838); ink = Color(gpHex: 0xDCF3FA)
        case "vapor":
            accent = Color(gpHex: 0xF472B6); bg = Color(gpHex: 0x160C24); card = Color(gpHex: 0x241338); ink = Color(gpHex: 0xF6E6FF)
        case "forest":
            accent = Color(gpHex: 0xA3E635); bg = Color(gpHex: 0x101509); card = Color(gpHex: 0x1B2410); ink = Color(gpHex: 0xEEF7DD)
        case "classic":
            accent = Color(gpHex: 0x0EA5E9); bg = Color(gpHex: 0xF4F7FB); card = Color(gpHex: 0xFFFFFF); ink = Color(gpHex: 0x0F172A)
        case "mono":
            accent = Color(gpHex: 0xE5E7EB); bg = Color(gpHex: 0x0A0A0A); card = Color(gpHex: 0x171717); ink = Color(gpHex: 0xF5F5F5)
        case "custom":
            accent = Color(gpHex: 0xA78BFA); bg = Color(gpHex: 0x0C0B14); card = Color(gpHex: 0x17152A); ink = Color(gpHex: 0xECE9FF)
            for part in profile.customCss.split(separator: ";") {
                let pieces = part.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                guard pieces.count == 2 else { continue }
                let fallback = Color.clear
                switch pieces[0] {
                case "--sp-accent": accent = goodSocialHexColor(pieces[1], fallback: fallback)
                case "--sp-bg": bg = goodSocialHexColor(pieces[1], fallback: fallback)
                case "--sp-card": card = goodSocialHexColor(pieces[1], fallback: fallback)
                case "--sp-ink": ink = goodSocialHexColor(pieces[1], fallback: fallback)
                default: break
                }
            }
        default:
            break
        }
        self.accent = accent
        self.bg = bg
        self.card = card
        self.ink = ink
    }
}

private struct GoodProfileDraft {
    var displayName = ""
    var emoji = "◈"
    var mood = ""
    var headline = ""
    var aboutMe = ""
    var interests = ""
    var music = ""
    var profileTheme = "midnight"
    var customCss = ""
    var topFriends: [String] = []

    init() {}

    init(_ profile: GoodProfileItem) {
        displayName = profile.displayName
        emoji = profile.emoji
        mood = profile.mood
        headline = profile.headline
        aboutMe = profile.aboutMe
        interests = profile.interests
        music = profile.music
        profileTheme = profile.profileTheme
        customCss = profile.customCss
        topFriends = profile.topFriends
    }
}

// MARK: - Social screen

struct GoodBulletinRoot: View {
    @ObservedObject var store: GoodBulletinStore
    @State private var tab = 0
    @State private var reply = ""
    @State private var showNewGroup = false
    @State private var groupName = ""
    @State private var groupAbout = ""
    @State private var showNewThread = false
    @State private var threadTitle = ""
    @State private var threadBody = ""
    @State private var bulletinTitle = ""
    @State private var bulletinBody = ""
    @State private var bulletinMood = ""
    @State private var bulletinCommentDraft = ""
    @State private var showNewAlbum = false
    @State private var albumTitle = ""
    @State private var albumAbout = ""
    @State private var photoCaption = ""
    @State private var photoPick: PhotosPickerItem?
    @State private var avatarPick: PhotosPickerItem?
    @State private var searchText = ""
    @State private var pendingDeleteBulletin: GoodBulletinItem?
    @State private var pendingDeleteAlbum: GoodAlbumItem?
    @State private var pendingRemovePal: GoodPersonItem?
    @State private var lightbox = ""
    @State private var showProfileSheet = false
    @State private var openedProfileUid = ""
    @State private var editingProfile = false
    @State private var draft = GoodProfileDraft()
    @State private var profileCommentDraft = ""
    @State private var statusDraft = ""

    private var data: GoodBulletinData { store.data }
    private let tabs = ["Feed", "Posts", "Groups", "Albums", "Pals", "Profile"]

    private var canGoBack: Bool { !data.threadId.isEmpty || !data.boardId.isEmpty }

    private var backAction: (() -> Void)? {
        if canGoBack { return { goBack() } }
        return nil
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(
                    title: title,
                    subtitle: data.signedIn ? "\(data.emoji) \(data.name)" : "Readable with an account",
                    onBack: backAction,
                    onDone: { store.send(["type": "close"]) }
                )
                if !data.error.isEmpty { errorBanner }
                if data.budget.paused && !data.budget.message.isEmpty { budgetBanner }
                if tab != 5 {
                    GoodSegmentedBar(items: tabs, selection: $tab)
                        .padding(.horizontal, 16)
                        .padding(.top, 8)
                }
                content
                GoodAppTabBar(selectedId: "") { item in
                    store.send(["type": "go", "path": item.path])
                }
            }
        }
        .onChange(of: tab) { next in
            if next == 5 {
                store.send(["type": "openSelfProfile"])
            }
            if next != 2 {
                if !data.threadId.isEmpty { store.send(["type": "selectBoard", "boardId": data.boardId]) }
            }
            if next != 1 {
                editingProfile = false
            }
        }
        .onChange(of: data.bulletinId) { _ in
            bulletinCommentDraft = ""
        }
        .onChange(of: data.profile?.uid) { _ in
            profileCommentDraft = ""
            statusDraft = ""
        }
        .onChange(of: photoPick) { item in
            guard let item else { return }
            guard data.budget.canUpload else { photoPick = nil; return }
            Task {
                if let payload = await photoPayload(item) {
                    store.send([
                        "type": "addAlbumPhoto",
                        "albumId": data.albumId,
                        "caption": photoCaption,
                        "dataBase64": payload["dataBase64"] ?? "",
                        "mime": payload["mime"] ?? "image/jpeg",
                        "name": payload["name"] ?? "Photo.jpg",
                    ])
                }
                photoPick = nil
            }
        }
        .onChange(of: avatarPick) { item in
            guard let item else { return }
            guard data.budget.canUpload else { avatarPick = nil; return }
            Task {
                if let payload = await photoPayload(item, avatar: true) {
                    store.send([
                        "type": "uploadProfilePhoto",
                        "dataBase64": payload["dataBase64"] ?? "",
                        "mime": payload["mime"] ?? "image/jpeg",
                        "name": payload["name"] ?? "Profile.jpg",
                    ])
                }
                avatarPick = nil
            }
        }
        .confirmationDialog(
            "Delete this bulletin?",
            isPresented: Binding(
                get: { pendingDeleteBulletin != nil },
                set: { if !$0 { pendingDeleteBulletin = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                if let bulletin = pendingDeleteBulletin {
                    store.send(["type": "deleteBulletin", "bulletinId": bulletin.id])
                }
                pendingDeleteBulletin = nil
            }
            Button("Cancel", role: .cancel) { pendingDeleteBulletin = nil }
        }
        .confirmationDialog(
            "Delete this album and all its photos?",
            isPresented: Binding(
                get: { pendingDeleteAlbum != nil },
                set: { if !$0 { pendingDeleteAlbum = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete album", role: .destructive) {
                if let album = pendingDeleteAlbum {
                    store.send(["type": "deleteAlbum", "albumId": album.id])
                }
                pendingDeleteAlbum = nil
            }
            Button("Cancel", role: .cancel) { pendingDeleteAlbum = nil }
        }
        .confirmationDialog(
            "Remove this pal?",
            isPresented: Binding(
                get: { pendingRemovePal != nil },
                set: { if !$0 { pendingRemovePal = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Remove pal", role: .destructive) {
                if let person = pendingRemovePal {
                    store.send(["type": "removePal", "uid": person.id])
                }
                pendingRemovePal = nil
            }
            Button("Cancel", role: .cancel) { pendingRemovePal = nil }
        }
        .fullScreenCover(isPresented: $showProfileSheet) {
            profileSheetView
                .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .overlay {
            if !lightbox.isEmpty {
                ZStack {
                    Color.black.ignoresSafeArea()
                    VStack(spacing: 12) {
                        Spacer(minLength: 0)
                        AsyncImage(url: URL(string: lightbox)) { phase in
                            switch phase {
                            case .success(let image): image.resizable().scaledToFit()
                            default: GoodLoadingBar(text: "Loading photo", compact: true).frame(maxWidth: 180)
                            }
                        }
                        Spacer(minLength: 0)
                        GoodSecondaryButton(title: "Close", symbol: "xmark") { lightbox = "" }
                            .padding(.horizontal, 20)
                            .padding(.bottom, 18)
                    }
                }
                .preferredColorScheme(.dark)
            }
        }
    }

    private var title: String {
        if !data.threadId.isEmpty { return "Thread" }
        if !data.boardId.isEmpty { return data.boards.first(where: { $0.id == data.boardId })?.name ?? "Group" }
        return "PPN"
    }

    private var errorBanner: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(GoodStyle.amber)
            Text(data.error)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(GoodStyle.ink)
                .lineLimit(3)
            Spacer(minLength: 4)
            flatButton("Dismiss", tint: GoodStyle.dim) { store.send(["type": "clearError"]) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(GoodStyle.amber.opacity(0.12))
        .overlay(alignment: .bottom) { Rectangle().fill(GoodStyle.line).frame(height: 1) }
    }

    private var budgetBanner: some View {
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
        .overlay(alignment: .bottom) { Rectangle().fill(GoodStyle.line).frame(height: 1) }
    }

    @ViewBuilder
    private var content: some View {
        if tab == 5 {
            profileTabView
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    switch tab {
                    case 0: feedSections
                    case 1: bulletinsSections
                    case 2: groupsSections
                    case 3: albumsSections
                    default: palsSections
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 28)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private func goBack() {
        if !data.threadId.isEmpty {
            store.send(["type": "selectBoard", "boardId": data.boardId])
        } else if !data.boardId.isEmpty {
            store.send(["type": "selectBoard", "boardId": ""])
        }
    }

    // MARK: Shared pieces

    private func flatCard<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        content()
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
    }

    private func paletteCard<Content: View>(_ palette: GoodSocialPalette, @ViewBuilder content: () -> Content) -> some View {
        content()
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.card)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.2), lineWidth: 1))
    }

    private func flatButton(_ title: String, symbol: String = "", tint: Color = GoodStyle.ink, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if !symbol.isEmpty {
                    Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                }
                Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(tint)
            .padding(.horizontal, 9)
            .frame(minHeight: 32)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func paletteButton(_ title: String, symbol: String = "", tint: Color, palette: GoodSocialPalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if !symbol.isEmpty {
                    Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                }
                Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(tint)
            .padding(.horizontal, 9)
            .frame(minHeight: 32)
            .background(palette.bg.opacity(0.5))
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(tint.opacity(0.65), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func personButton(_ person: GoodPersonItem, size: CGFloat = 26, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 7) {
                GoodAvatar(emoji: person.emoji, size: size, presence: "", photoURL: person.photoURL)
                Text(person.displayName)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
            }
        }
        .buttonStyle(.plain)
    }

    private func palettePersonButton(_ person: GoodPersonItem, size: CGFloat = 26, palette: GoodSocialPalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 7) {
                GoodAvatar(emoji: person.emoji, size: size, presence: "", photoURL: person.photoURL)
                Text(person.displayName)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
            }
        }
        .buttonStyle(.plain)
    }

    private func sectionHeader(_ title: String, trailing: String = "") -> some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 11, weight: .heavy))
                .tracking(0.8)
                .foregroundStyle(GoodStyle.dim)
            Spacer(minLength: 4)
            if !trailing.isEmpty {
                Text(trailing)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
        }
    }

    private func socialWhen(_ ms: Double) -> String {
        guard ms > 0 else { return "—" }
        let date = Date(timeIntervalSince1970: ms / 1000)
        return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }

    private func photoPayload(_ item: PhotosPickerItem?, avatar: Bool = false) async -> [String: Any]? {
        guard let item else { return nil }
        guard let data = try? await item.loadTransferable(type: Data.self) else { return nil }
        let jpeg = avatar
            ? goodUploadImageData(data, maxEdge: 512, targetBytes: 120 * 1024, square: true)
            : goodUploadImageData(data, maxEdge: 1600, targetBytes: 600 * 1024)
        guard let jpeg else { return nil }
        let limit = avatar ? 250 * 1024 : 1200 * 1024
        guard jpeg.count <= limit else { return nil }
        return [
            "dataBase64": jpeg.base64EncodedString(),
            "mime": "image/jpeg",
            "name": avatar ? "Profile.jpg" : "Photo.jpg",
        ]
    }

    private func openPerson(_ person: GoodPersonItem) {
        openedProfileUid = person.id
        showProfileSheet = true
        store.send(["type": "openProfile", "uid": person.id, "person": person.payload])
    }

    private func closeProfileSheet() {
        showProfileSheet = false
        editingProfile = false
        if tab == 5 {
            store.send(["type": "openSelfProfile"])
        } else {
            store.send(["type": "closeProfile"])
        }
    }

    private func messagePerson(_ person: GoodPersonItem) {
        store.send(["type": "message", "uid": person.id, "person": person.payload])
    }

    private func signedOutCard(_ message: String = "Sign in to post, comment, pick a Top 8 and keep photo albums.") -> some View {
        flatCard {
            VStack(alignment: .leading, spacing: 10) {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
                GoodPrimaryButton(title: "Sign in", symbol: "person.fill") {
                    store.send(["type": "signIn"])
                }
            }
        }
    }

    private func guestNote(_ message: String) -> some View {
        Text(message)
            .font(.system(size: 12))
            .foregroundStyle(GoodStyle.dim)
            .padding(.horizontal, 2)
    }

    // MARK: Feed

    @ViewBuilder
    private var feedSections: some View {
        sectionHeader("LATEST BULLETINS")
        if data.bulletins.isEmpty {
            GoodEmptyLine(text: "No bulletins yet. Be the first to post one.")
        } else {
            ForEach(data.bulletins.prefix(5)) { bulletin in
                flatCard {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            personButton(bulletin.person) { openPerson(bulletin.person) }
                            Spacer(minLength: 4)
                            Text(socialWhen(bulletin.createdAtMs))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        if !bulletin.mood.isEmpty {
                            Text("Mood · \(bulletin.mood)")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        if !bulletin.title.isEmpty {
                            Text(bulletin.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                        }
                        Text(bulletin.body)
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.ink.opacity(0.9))
                            .lineSpacing(2)
                            .lineLimit(4)
                    }
                }
            }
            flatButton("Open bulletins", symbol: "text.bubble") { tab = 1 }
        }
        sectionHeader("ACTIVITY", trailing: "\(data.activity.count)")
        if data.activity.isEmpty {
            GoodEmptyLine(text: "The activity feed is quiet right now.")
        } else {
            ForEach(data.activity) { row in
                flatCard {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 8) {
                            personButton(row.person) { openPerson(row.person) }
                            Spacer(minLength: 4)
                            Text(socialWhen(row.createdAtMs))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        Text(row.text)
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.ink.opacity(0.9))
                            .lineSpacing(2)
                    }
                }
            }
        }
    }

    // MARK: Bulletins

    @ViewBuilder
    private var bulletinsSections: some View {
        if data.realAccount {
            flatCard {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Post a bulletin")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                    TextField("Subject (optional)", text: $bulletinTitle)
                        .goodFieldChrome()
                    TextField("Write a bulletin", text: $bulletinBody, axis: .vertical)
                        .lineLimit(3...6)
                        .goodFieldChrome()
                    TextField("Mood (optional)", text: $bulletinMood)
                        .goodFieldChrome()
                    GoodPrimaryButton(title: data.busy ? "Posting…" : "Post bulletin", symbol: "paperplane.fill") {
                        let body = bulletinBody.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !body.isEmpty, !data.busy else { return }
                        store.send([
                            "type": "createBulletin",
                            "title": bulletinTitle.trimmingCharacters(in: .whitespacesAndNewlines),
                            "body": body,
                            "mood": bulletinMood.trimmingCharacters(in: .whitespacesAndNewlines),
                        ])
                        bulletinTitle = ""
                        bulletinBody = ""
                        bulletinMood = ""
                    }
                    .disabled(data.busy || bulletinBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .opacity(data.busy || bulletinBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
                }
            }
        } else if data.signedIn {
            guestNote("Guest accounts can read. Sign in with an email to post a bulletin.")
        } else {
            signedOutCard()
        }
        ForEach(data.bulletins) { bulletin in
            bulletinCard(bulletin)
        }
        if data.bulletins.isEmpty {
            GoodEmptyLine(text: "No bulletins yet.")
        }
    }

    private func bulletinCard(_ bulletin: GoodBulletinItem) -> some View {
        flatCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    personButton(bulletin.person) { openPerson(bulletin.person) }
                    Spacer(minLength: 4)
                    Text(socialWhen(bulletin.createdAtMs))
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
                if !bulletin.mood.isEmpty {
                    Text("Mood · \(bulletin.mood)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
                if !bulletin.title.isEmpty {
                    Text(bulletin.title)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                }
                Text(bulletin.body)
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.ink.opacity(0.92))
                    .lineSpacing(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 8) {
                    flatButton(data.bulletinId == bulletin.id ? "Hide comments" : "Comments", symbol: "bubble.left") {
                        store.send(["type": "openBulletin", "bulletinId": bulletin.id])
                    }
                    if bulletin.mine {
                        flatButton("Delete", symbol: "trash", tint: GoodStyle.red) {
                            pendingDeleteBulletin = bulletin
                        }
                    }
                    Spacer(minLength: 0)
                }
                if data.bulletinId == bulletin.id {
                    Rectangle().fill(GoodStyle.line).frame(height: 1)
                    bulletinCommentList(bulletin)
                }
            }
        }
    }

    @ViewBuilder
    private func bulletinCommentList(_ bulletin: GoodBulletinItem) -> some View {
        if data.bulletinComments.isEmpty {
            Text("No comments yet.")
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
        } else {
            ForEach(data.bulletinComments) { comment in
                commentRow(comment, onDelete: {
                    store.send(["type": "deleteBulletinComment", "commentId": comment.id])
                })
            }
        }
        if data.realAccount {
            TextField("Write a comment", text: $bulletinCommentDraft, axis: .vertical)
                .lineLimit(1...3)
                .goodFieldChrome()
            flatButton("Post comment", symbol: "arrow.up", tint: GoodStyle.blue) {
                let text = bulletinCommentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty, data.busy == false else { return }
                store.send(["type": "addBulletinComment", "bulletinId": bulletin.id, "body": text])
                bulletinCommentDraft = ""
            }
            .disabled(bulletinCommentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } else if data.signedIn {
            guestNote("Sign in with an email to comment.")
        } else {
            flatButton("Sign in to comment", symbol: "person.fill", tint: GoodStyle.blue) {
                store.send(["type": "signIn"])
            }
        }
    }

    private func commentRow(_ comment: GoodCommentItem, onDelete: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                personButton(comment.person, size: 22) { openPerson(comment.person) }
                Spacer(minLength: 4)
                Text(socialWhen(comment.createdAtMs))
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                if comment.canDelete {
                    flatButton("Delete", tint: GoodStyle.red, action: onDelete)
                }
            }
            Text(comment.body)
                .font(.system(size: 13))
                .foregroundStyle(GoodStyle.ink)
                .lineSpacing(2)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
    }

    // MARK: Groups

    @ViewBuilder
    private var groupsSections: some View {
        if let thread = data.threads.first(where: { $0.id == data.threadId }) {
            threadView(thread)
        } else if let board = data.boards.first(where: { $0.id == data.boardId }) {
            boardView(board)
        } else {
            boardsList
        }
    }

    @ViewBuilder
    private var boardsList: some View {
        sectionHeader("GROUPS & FORUMS", trailing: "\(data.boards.count)")
        if data.boards.isEmpty {
            GoodEmptyLine(text: "The groups are opening…")
        } else {
            ForEach(data.boards) { board in
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 8) {
                            Button {
                                store.send(["type": "selectBoard", "boardId": board.id])
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\(board.emoji) \(board.name)")
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                    if !board.description.isEmpty {
                                        Text(board.description)
                                            .font(.system(size: 13))
                                            .foregroundStyle(GoodStyle.dim)
                                            .multilineTextAlignment(.leading)
                                            .lineLimit(2)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                            Spacer(minLength: 4)
                            Text("\(board.threadCount) thread\(board.threadCount == 1 ? "" : "s")")
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        HStack(spacing: 8) {
                            flatButton("Open", symbol: "arrow.right") {
                                store.send(["type": "selectBoard", "boardId": board.id])
                            }
                            flatButton(
                                board.joined ? "Joined · Leave" : "Join",
                                symbol: board.joined ? "checkmark" : "plus",
                                tint: board.joined ? GoodStyle.green : GoodStyle.ink
                            ) {
                                store.send(["type": board.joined ? "leaveBoard" : "joinBoard", "boardId": board.id])
                            }
                            Text("\(board.memberCount) member\(board.memberCount == 1 ? "" : "s")")
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                            Spacer(minLength: 0)
                        }
                    }
                }
            }
        }
        if data.realAccount {
            flatButton(showNewGroup ? "Close group form" : "Start a group", symbol: "plus", tint: GoodStyle.blue) {
                showNewGroup.toggle()
            }
            if showNewGroup {
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        TextField("Group name", text: $groupName).goodFieldChrome()
                        TextField("Description", text: $groupAbout).goodFieldChrome()
                        GoodPrimaryButton(title: "Create group", symbol: "plus") {
                            let name = groupName.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !name.isEmpty, !data.busy else { return }
                            store.send([
                                "type": "createBoard",
                                "name": name,
                                "description": groupAbout.trimmingCharacters(in: .whitespacesAndNewlines),
                            ])
                            groupName = ""
                            groupAbout = ""
                            showNewGroup = false
                        }
                        .disabled(groupName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                    }
                }
            }
        } else if data.signedIn {
            guestNote("Sign in with an email to join or start a group.")
        } else {
            signedOutCard("Sign in to open a group, join it or start a thread.")
        }
    }

    @ViewBuilder
    private func boardView(_ board: GoodBoardItem) -> some View {
        flatButton("All groups", symbol: "chevron.left") {
            store.send(["type": "selectBoard", "boardId": ""])
        }
        flatCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 8) {
                    Text("\(board.emoji) \(board.name)")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Spacer(minLength: 4)
                    flatButton(board.joined ? "Leave" : "Join", symbol: board.joined ? "checkmark" : "plus", tint: board.joined ? GoodStyle.green : GoodStyle.blue) {
                        store.send(["type": board.joined ? "leaveBoard" : "joinBoard", "boardId": board.id])
                    }
                }
                if !board.description.isEmpty {
                    Text(board.description)
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                }
                Text("\(board.memberCount) member\(board.memberCount == 1 ? "" : "s") · \(board.threadCount) thread\(board.threadCount == 1 ? "" : "s")")
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
            }
        }
        sectionHeader("THREADS")
        if data.threads.isEmpty {
            GoodEmptyLine(text: "This group has no threads yet.")
        } else {
            ForEach(data.threads) { thread in
                flatCard {
                    Button {
                        store.send(["type": "selectThread", "threadId": thread.id])
                    } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(thread.sticky ? "Pinned · \(thread.title)" : thread.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                            Text("\(thread.authorName) · \(thread.replyCount) repl\(thread.replyCount == 1 ? "y" : "ies") · \(socialWhen(thread.updatedMs))")
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        if data.realAccount {
            flatButton(showNewThread ? "Close thread form" : "New thread", symbol: "square.and.pencil", tint: GoodStyle.blue) {
                showNewThread.toggle()
            }
            if showNewThread {
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        TextField("Subject", text: $threadTitle).goodFieldChrome()
                        TextField("First post", text: $threadBody, axis: .vertical)
                            .lineLimit(3...6)
                            .goodFieldChrome()
                        GoodPrimaryButton(title: "Post thread", symbol: "arrow.up.circle.fill") {
                            let title = threadTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            let body = threadBody.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !title.isEmpty, !body.isEmpty, !data.busy else { return }
                            store.send(["type": "createThread", "title": title, "body": body])
                            threadTitle = ""
                            threadBody = ""
                            showNewThread = false
                        }
                        .disabled(threadTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || threadBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                    }
                }
            }
        } else if data.signedIn {
            guestNote("Sign in with an email to start a thread.")
        } else {
            flatButton("Sign in to post", symbol: "person.fill", tint: GoodStyle.blue) {
                store.send(["type": "signIn"])
            }
        }
    }

    @ViewBuilder
    private func threadView(_ thread: GoodThreadItem) -> some View {
        flatButton(data.boards.first(where: { $0.id == data.boardId })?.name ?? "Group", symbol: "chevron.left") {
            store.send(["type": "selectBoard", "boardId": data.boardId])
        }
        flatCard {
            HStack(alignment: .top, spacing: 8) {
                Text(thread.title)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Spacer(minLength: 4)
                if thread.authorUid == data.uid {
                    flatButton(thread.sticky ? "Unpin" : "Pin thread", symbol: "pin") {
                        store.send(["type": "pinThread"])
                    }
                }
            }
        }
        if data.posts.isEmpty {
            GoodEmptyLine(text: "No posts in this thread yet.")
        } else {
            ForEach(data.posts) { post in
                flatCard {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            let person = GoodPersonItem(id: post.authorUid, displayName: post.authorName, emoji: post.authorEmoji, handle: "", photoURL: "", presence: "offline", bio: "", headline: "", accountNumber: "")
                            personButton(person, size: 24) { openPerson(person) }
                            Spacer(minLength: 4)
                            Text(socialWhen(post.createdAtMs))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        Text(post.body)
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.ink)
                            .lineSpacing(2)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        }
        if data.realAccount {
            flatCard {
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Write a reply", text: $reply, axis: .vertical)
                        .lineLimit(2...5)
                        .goodFieldChrome()
                    GoodPrimaryButton(title: "Post reply", symbol: "arrow.up") {
                        let body = reply.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !body.isEmpty, !data.busy else { return }
                        store.send(["type": "reply", "body": body])
                        reply = ""
                    }
                    .disabled(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                }
            }
        } else if data.signedIn {
            guestNote("Sign in with an email to reply.")
        } else {
            flatButton("Sign in to reply", symbol: "person.fill", tint: GoodStyle.blue) {
                store.send(["type": "signIn"])
            }
        }
    }

    // MARK: Albums

    @ViewBuilder
    private var albumsSections: some View {
        if !data.albumId.isEmpty {
            albumDetail
        } else {
            albumsList
        }
    }

    @ViewBuilder
    private var albumsList: some View {
        sectionHeader("PHOTO ALBUMS", trailing: "\(data.albums.count)")
        if data.albums.isEmpty {
            GoodEmptyLine(text: "No photo albums yet.")
        } else {
            ForEach(data.albums) { album in
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 8) {
                            Button {
                                store.send(["type": "openAlbum", "albumId": album.id])
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(album.title)
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                    if !album.description.isEmpty {
                                        Text(album.description)
                                            .font(.system(size: 12))
                                            .foregroundStyle(GoodStyle.dim)
                                            .multilineTextAlignment(.leading)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                            Spacer(minLength: 4)
                            Text(socialWhen(album.createdAtMs))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        HStack(spacing: 8) {
                            personButton(album.owner, size: 22) { openPerson(album.owner) }
                            flatButton("Open album", symbol: "photo.on.rectangle") {
                                store.send(["type": "openAlbum", "albumId": album.id])
                            }
                            if album.mine {
                                flatButton("Delete", symbol: "trash", tint: GoodStyle.red) {
                                    pendingDeleteAlbum = album
                                }
                            }
                            Spacer(minLength: 0)
                        }
                    }
                }
            }
        }
        if data.realAccount {
            flatButton(showNewAlbum ? "Close album form" : "Create album", symbol: "plus", tint: GoodStyle.blue) {
                showNewAlbum.toggle()
            }
            if showNewAlbum {
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        TextField("Album name", text: $albumTitle).goodFieldChrome()
                        TextField("Description", text: $albumAbout).goodFieldChrome()
                        GoodPrimaryButton(title: "Create album", symbol: "plus") {
                            let title = albumTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !title.isEmpty, !data.busy else { return }
                            store.send([
                                "type": "createAlbum",
                                "title": title,
                                "description": albumAbout.trimmingCharacters(in: .whitespacesAndNewlines),
                            ])
                            albumTitle = ""
                            albumAbout = ""
                            showNewAlbum = false
                        }
                        .disabled(albumTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                    }
                }
            }
        } else if data.signedIn {
            guestNote("Sign in with an email to create an album.")
        } else {
            signedOutCard("Sign in to create photo albums.")
        }
    }

    @ViewBuilder
    private var albumDetail: some View {
        let album = data.albums.first(where: { $0.id == data.albumId })
        flatButton("All albums", symbol: "chevron.left") {
            store.send(["type": "openAlbum", "albumId": ""])
        }
        if let album {
            flatCard {
                VStack(alignment: .leading, spacing: 6) {
                    Text(album.title)
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    if !album.description.isEmpty {
                        Text(album.description)
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    personButton(album.owner, size: 24) { openPerson(album.owner) }
                }
            }
            if data.photos.isEmpty {
                GoodEmptyLine(text: "This album has no photos yet.")
            } else {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(data.photos) { photo in
                        VStack(alignment: .leading, spacing: 4) {
                            Button {
                                lightbox = photo.url
                            } label: {
                                AsyncImage(url: URL(string: photo.url)) { phase in
                                    switch phase {
                                    case .success(let image):
                                        image.resizable().scaledToFill()
                                    default:
                                        GoodStyle.card2
                                    }
                                }
                                .frame(height: 140)
                                .frame(maxWidth: .infinity)
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                            if !photo.caption.isEmpty {
                                Text(photo.caption)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.ink)
                            }
                            Text("\(photo.ownerName) · \(socialWhen(photo.createdAtMs))")
                                .font(.system(size: 10))
                                .foregroundStyle(GoodStyle.dim)
                            if photo.mine {
                                flatButton("Delete photo", tint: GoodStyle.red) {
                                    store.send(["type": "deleteAlbumPhoto", "photoId": photo.id])
                                }
                            }
                        }
                    }
                }
            }
            if album.mine && data.realAccount {
                flatCard {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Add a photo")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        TextField("Caption", text: $photoCaption).goodFieldChrome()
                        PhotosPicker(selection: $photoPick, matching: .images) {
                            HStack(spacing: 6) {
                                Image(systemName: "photo.badge.plus").font(.system(size: 13, weight: .semibold))
                                Text("Choose photo and upload").font(.system(size: 14, weight: .semibold))
                            }
                            .foregroundStyle(GoodStyle.blue)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(GoodStyle.card2)
                            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(GoodStyle.blue, lineWidth: 1))
                        }
                        .disabled(!data.budget.canUpload)
                        .opacity(data.budget.canUpload ? 1 : 0.45)
                        if data.busy {
                            GoodLoadingBar(text: "Saving photo").frame(maxWidth: 200)
                        }
                    }
                }
            }
        } else {
            GoodEmptyLine(text: "Opening album…")
        }
    }

    // MARK: Pals

    @ViewBuilder
    private var palsSections: some View {
        if !data.signedIn {
            signedOutCard("Sign in to find people, add pals and answer pal requests.")
        } else {
            flatCard {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Find people")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                    TextField("Search by name or @handle", text: $searchText)
                        .goodFieldChrome()
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if data.searching {
                        GoodLoadingBar(text: "Looking for people", compact: true).frame(maxWidth: 200)
                    }
                    ForEach(data.people) { person in
                        HStack(spacing: 8) {
                            personButton(person) { openPerson(person) }
                            Spacer(minLength: 4)
                            if data.pals.contains(where: { $0.id == person.id }) {
                                GoodPill(text: "Pal", tint: GoodStyle.green)
                            } else if data.sentRequests.contains(where: { $0.toUid == person.id }) {
                                GoodPill(text: "Request sent", tint: GoodStyle.dim)
                            } else {
                                flatButton("Add pal", symbol: "person.badge.plus", tint: GoodStyle.blue) {
                                    store.send(["type": "addPal", "uid": person.id])
                                }
                            }
                            flatButton("Message", symbol: "message") { messagePerson(person) }
                        }
                        .padding(.vertical, 3)
                    }
                    if !data.searching && !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && data.people.isEmpty {
                        Text("No accounts matched that search.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
            }
            .task(id: searchText) {
                let text = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
                if text.isEmpty {
                    store.send(["type": "searchPeople", "query": ""])
                    return
                }
                try? await Task.sleep(nanoseconds: 320_000_000)
                if Task.isCancelled { return }
                store.send(["type": "searchPeople", "query": text])
            }
            sectionHeader("PAL REQUESTS", trailing: "\(data.requests.count)")
            if data.requests.isEmpty {
                GoodEmptyLine(text: "No pal requests waiting.")
            } else {
                ForEach(data.requests) { request in
                    flatCard {
                        HStack(spacing: 8) {
                            personButton(request.person) { openPerson(request.person) }
                            Spacer(minLength: 4)
                            flatButton("Accept", symbol: "checkmark", tint: GoodStyle.blue) {
                                store.send(["type": "answerRequest", "requestId": request.id, "accept": true])
                            }
                            flatButton("Decline", symbol: "xmark") {
                                store.send(["type": "answerRequest", "requestId": request.id, "accept": false])
                            }
                        }
                    }
                }
            }
            if !data.sentRequests.isEmpty {
                sectionHeader("WAITING ON")
                ForEach(data.sentRequests) { request in
                    flatCard {
                        HStack(spacing: 8) {
                            personButton(request.person) { openPerson(request.person) }
                            Spacer(minLength: 4)
                            GoodPill(text: "Pending", tint: GoodStyle.dim)
                        }
                    }
                }
            }
            sectionHeader("YOUR PALS", trailing: "\(data.pals.count)")
            if data.pals.isEmpty {
                GoodEmptyLine(text: "No pals yet. Search for someone and send a pal request.")
            } else {
                ForEach(data.pals) { pal in
                    flatCard {
                        HStack(spacing: 8) {
                            personButton(pal) { openPerson(pal) }
                            Spacer(minLength: 4)
                            flatButton("Message", symbol: "message") { messagePerson(pal) }
                            flatButton("Remove", symbol: "person.badge.minus", tint: GoodStyle.red) {
                                pendingRemovePal = pal
                            }
                        }
                    }
                }
            }
            if !data.realAccount {
                guestNote("You are reading as a guest. Sign in with an email to send pal requests.")
            }
        }
    }

    // MARK: Profile tab

    @ViewBuilder
    private var profileTabView: some View {
        if !data.signedIn {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    signedOutCard("Sign in to build your profile, pick a Top 8 and post statuses.")
                }
                .padding(16)
            }
        } else if let profile = data.profile, profile.uid == data.uid {
            let palette = GoodSocialPalette(profile)
            ScrollView {
                profileContent(profile, palette: palette, inSheet: false)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
            }
            .background(palette.bg.ignoresSafeArea())
            .onAppear {
                if data.profile?.uid != data.uid {
                    store.send(["type": "openSelfProfile"])
                }
            }
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    GoodLoadingBar(text: "Opening your profile").frame(maxWidth: 220)
                }
                .padding(16)
            }
            .onAppear {
                store.send(["type": "openSelfProfile"])
            }
        }
    }

    private var profileSheetView: some View {
        let profile = data.profile
        let palette = profile.map { GoodSocialPalette($0) } ?? GoodSocialPalette(GoodProfileItem(
            uid: "", displayName: "", emoji: "◈", handle: "", accountNumber: "", photoURL: "", presence: "offline",
            mood: "", headline: "", aboutMe: "", interests: "", music: "", profileTheme: "midnight", customCss: "",
            profileViews: 0, lastActiveMs: 0, visibility: "public", isSelf: false, isPal: false, locked: false,
            showPals: false, palsCount: 0, topFriends: [], palUids: [], pending: false,
            comments: [], statuses: [], albums: [], topPeople: [], palsPeople: []
        ))
        return ZStack {
            palette.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text("Profile")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(palette.ink)
                    Spacer(minLength: 4)
                    paletteButton("Close", symbol: "xmark", tint: palette.ink, palette: palette) {
                        closeProfileSheet()
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .overlay(alignment: .bottom) {
                    Rectangle().fill(palette.ink.opacity(0.18)).frame(height: 1)
                }
                if let profile, profile.uid == openedProfileUid {
                    ScrollView {
                        profileContent(profile, palette: palette, inSheet: true)
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                            .padding(.bottom, 30)
                    }
                } else {
                    VStack(spacing: 10) {
                        GoodLoadingBar(text: "Opening profile").frame(maxWidth: 220)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
    }

    // MARK: Profile content

    @ViewBuilder
    private func profileContent(_ profile: GoodProfileItem, palette: GoodSocialPalette, inSheet: Bool) -> some View {
        LazyVStack(alignment: .leading, spacing: 12) {
            profileHeader(profile, palette: palette)
            if editingProfile && profile.isSelf && data.realAccount {
                profileEditor(profile, palette: palette)
            }
            if profile.locked {
                paletteCard(palette) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("This profile is private")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(palette.ink)
                        Text("Its details, comments and albums open for pals only. Send a pal request to ask for access.")
                            .font(.system(size: 13))
                            .foregroundStyle(palette.ink.opacity(0.7))
                    }
                }
            } else {
                paletteCard(palette) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("ABOUT ME")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(0.8)
                            .foregroundStyle(palette.ink.opacity(0.6))
                        Text(profile.aboutMe.isEmpty ? "No about me yet." : profile.aboutMe)
                            .font(.system(size: 14))
                            .foregroundStyle(profile.aboutMe.isEmpty ? palette.ink.opacity(0.55) : palette.ink)
                            .lineSpacing(3)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                paletteCard(palette) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("INTERESTS")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(0.8)
                            .foregroundStyle(palette.ink.opacity(0.6))
                        if profile.interestList.isEmpty {
                            Text("No interests listed yet.")
                                .font(.system(size: 13))
                                .foregroundStyle(palette.ink.opacity(0.55))
                        } else {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 82), spacing: 6)], alignment: .leading, spacing: 6) {
                                ForEach(profile.interestList, id: \.self) { interest in
                                    Text(interest)
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(palette.ink)
                                        .padding(.horizontal, 8)
                                        .frame(minHeight: 26)
                                        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(palette.ink.opacity(0.24), lineWidth: 1))
                                }
                            }
                        }
                    }
                }
                paletteCard(palette) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("MUSIC")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(0.8)
                            .foregroundStyle(palette.ink.opacity(0.6))
                        Text(profile.music.isEmpty ? "No music listed yet." : profile.music)
                            .font(.system(size: 14))
                            .foregroundStyle(profile.music.isEmpty ? palette.ink.opacity(0.55) : palette.ink)
                            .lineSpacing(3)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                profileStatuses(profile, palette: palette)
                profileComments(profile, palette: palette)
                profileTop8(profile, palette: palette)
                profilePals(profile, palette: palette)
                profileAlbums(profile, palette: palette)
            }
        }
    }

    private func profileHeader(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                GoodAvatar(emoji: profile.emoji, size: 76, presence: profile.presence, photoURL: profile.photoURL)
                VStack(alignment: .leading, spacing: 3) {
                    Text(profile.displayName)
                        .font(.system(size: 24, weight: .bold))
                        .foregroundStyle(palette.ink)
                        .lineLimit(2)
                    Text(profile.handle.isEmpty ? profile.uid : "\(profile.handle) · #\(profile.accountNumber)")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.ink.opacity(0.68))
                        .lineLimit(1)
                    if !profile.mood.isEmpty {
                        Text("Mood · \(profile.mood)")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(palette.accent)
                            .lineLimit(2)
                    }
                    if !profile.headline.isEmpty {
                        Text(profile.headline)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.ink)
                    }
                    Text("\(profile.profileViews > 0 ? "\(Int(profile.profileViews)) profile view\(Int(profile.profileViews) == 1 ? "" : "s")" : "No views yet") · \(profile.topFriends.count)/8 Top 8")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if !profile.isSelf {
                    paletteButton("Message", symbol: "message.fill", tint: palette.accent, palette: palette) {
                        messagePerson(profile.person)
                    }
                    if profile.isPal {
                        GoodPill(text: "Pal", tint: palette.accent)
                    } else if profile.pending {
                        GoodPill(text: "Request sent", tint: palette.ink.opacity(0.7))
                    } else {
                        paletteButton("Add pal", symbol: "person.badge.plus", tint: palette.ink, palette: palette) {
                            store.send(["type": "addPal", "uid": profile.uid])
                        }
                    }
                } else if data.realAccount {
                    paletteButton(editingProfile ? "Close editor" : "Edit profile", symbol: "pencil", tint: palette.accent, palette: palette) {
                        if editingProfile {
                            editingProfile = false
                        } else {
                            draft = GoodProfileDraft(profile)
                            editingProfile = true
                        }
                    }
                    PhotosPicker(selection: $avatarPick, matching: .images) {
                        HStack(spacing: 5) {
                            Image(systemName: "photo").font(.system(size: 11, weight: .semibold))
                            Text("Change photo").font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(palette.ink)
                        .padding(.horizontal, 9)
                        .frame(minHeight: 32)
                        .background(palette.bg.opacity(0.5))
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.25), lineWidth: 1))
                    }
                    .disabled(!data.budget.canUpload)
                    .opacity(data.budget.canUpload ? 1 : 0.45)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: [palette.accent.opacity(0.9), palette.card],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        )
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.2), lineWidth: 1))
    }

    @ViewBuilder
    private func profileEditor(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Edit your profile")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(palette.ink)
                profileField("Display name", text: $draft.displayName, palette: palette)
                profileField("Status emoji", text: $draft.emoji, palette: palette)
                profileField("Mood", text: $draft.mood, palette: palette)
                profileField("Headline", text: $draft.headline, palette: palette)
                profileArea("About me", text: $draft.aboutMe, palette: palette)
                profileArea("Interests (comma separated)", text: $draft.interests, palette: palette)
                profileArea("Music", text: $draft.music, palette: palette)
                Text("PROFILE THEME")
                    .font(.system(size: 10, weight: .heavy))
                    .tracking(0.8)
                    .foregroundStyle(palette.ink.opacity(0.6))
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(themeOptions, id: \.id) { theme in
                            Button {
                                draft.profileTheme = theme.id
                            } label: {
                                Text(theme.label)
                                    .font(.system(size: 12, weight: draft.profileTheme == theme.id ? .semibold : .regular))
                                    .foregroundStyle(draft.profileTheme == theme.id ? palette.accent : palette.ink)
                                    .padding(.horizontal, 9)
                                    .frame(minHeight: 32)
                                    .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(draft.profileTheme == theme.id ? palette.accent : palette.ink.opacity(0.24), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if draft.profileTheme == "custom" {
                    profileArea("Custom colors (--sp-bg: #0c0b14; --sp-accent: #a78bfa; …)", text: $draft.customCss, palette: palette)
                }
                let palsPool = profile.palsPeople.isEmpty ? data.pals : profile.palsPeople
                Text("TOP 8 (\(min(draft.topFriends.count, 8))/8)")
                    .font(.system(size: 10, weight: .heavy))
                    .tracking(0.8)
                    .foregroundStyle(palette.ink.opacity(0.6))
                if palsPool.isEmpty {
                    Text("Add pals first, then pick your Top 8 here.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    let columns = [GridItem(.adaptive(minimum: 120), spacing: 6)]
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 6) {
                        ForEach(palsPool) { pal in
                            Button {
                                toggleTopFriend(pal.id)
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: draft.topFriends.contains(pal.id) ? "checkmark.square.fill" : "square")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(draft.topFriends.contains(pal.id) ? palette.accent : palette.ink.opacity(0.7))
                                    Text(pal.displayName)
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(palette.ink)
                                        .lineLimit(1)
                                }
                                .padding(.horizontal, 7)
                                .frame(minHeight: 32)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(draft.topFriends.contains(pal.id) ? palette.accent : palette.ink.opacity(0.2), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                HStack(spacing: 8) {
                    paletteButton(data.busy ? "Saving…" : "Save profile", symbol: "checkmark", tint: palette.accent, palette: palette) {
                        let name = draft.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !name.isEmpty, !data.busy else { return }
                        store.send([
                            "type": "saveProfile",
                            "displayName": name,
                            "emoji": draft.emoji.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "◈" : draft.emoji,
                            "mood": draft.mood,
                            "headline": draft.headline,
                            "aboutMe": draft.aboutMe,
                            "interests": draft.interests,
                            "music": draft.music,
                            "profileTheme": draft.profileTheme,
                            "customCss": draft.customCss,
                            "topFriends": draft.topFriends,
                        ])
                        editingProfile = false
                    }
                    .disabled(data.busy || draft.displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    paletteButton("Cancel", symbol: "xmark", tint: palette.ink, palette: palette) {
                        editingProfile = false
                    }
                }
            }
        }
    }

    private var themeOptions: [GoodThemeOption] {
        if !data.themes.isEmpty { return data.themes }
        return [
            GoodThemeOption(id: "midnight", label: "Midnight"),
            GoodThemeOption(id: "matrix", label: "Matrix"),
            GoodThemeOption(id: "sunset", label: "Sunset"),
            GoodThemeOption(id: "ocean", label: "Ocean"),
            GoodThemeOption(id: "vapor", label: "Vapor"),
            GoodThemeOption(id: "forest", label: "Forest"),
            GoodThemeOption(id: "classic", label: "Classic"),
            GoodThemeOption(id: "mono", label: "Mono"),
            GoodThemeOption(id: "custom", label: "Custom colors"),
        ]
    }

    private func toggleTopFriend(_ uid: String) {
        if let index = draft.topFriends.firstIndex(of: uid) {
            draft.topFriends.remove(at: index)
        } else if draft.topFriends.count < 8 {
            draft.topFriends.append(uid)
        }
    }

    private func profileField(_ label: String, text: Binding<String>, palette: GoodSocialPalette) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label.uppercased())
                .font(.system(size: 9, weight: .heavy))
                .tracking(0.8)
                .foregroundStyle(palette.ink.opacity(0.6))
            TextField(label, text: text)
                .textFieldStyle(.plain)
                .foregroundStyle(palette.ink)
                .tint(palette.accent)
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(palette.bg.opacity(0.5))
                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.24), lineWidth: 1))
        }
    }

    private func profileArea(_ label: String, text: Binding<String>, palette: GoodSocialPalette) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label.uppercased())
                .font(.system(size: 9, weight: .heavy))
                .tracking(0.8)
                .foregroundStyle(palette.ink.opacity(0.6))
            TextField(label, text: text, axis: .vertical)
                .lineLimit(2...6)
                .textFieldStyle(.plain)
                .foregroundStyle(palette.ink)
                .tint(palette.accent)
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(palette.bg.opacity(0.5))
                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.24), lineWidth: 1))
        }
    }

    @ViewBuilder
    private func profileStatuses(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("STATUS UPDATES")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(palette.ink.opacity(0.6))
                    Spacer(minLength: 4)
                    Text("\(profile.statuses.count)")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                if profile.isSelf && data.realAccount {
                    TextField("What are you up to?", text: $statusDraft, axis: .vertical)
                        .lineLimit(2...4)
                        .textFieldStyle(.plain)
                        .foregroundStyle(palette.ink)
                        .tint(palette.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 9)
                        .background(palette.bg.opacity(0.5))
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.24), lineWidth: 1))
                    paletteButton("Post status", symbol: "arrow.up", tint: palette.accent, palette: palette) {
                        let text = statusDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !text.isEmpty, !data.busy else { return }
                        store.send(["type": "createStatus", "body": text])
                        statusDraft = ""
                    }
                    .disabled(statusDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                }
                if profile.statuses.isEmpty {
                    Text("No status updates yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    ForEach(profile.statuses) { status in
                        HStack(alignment: .top, spacing: 8) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(status.text)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(palette.ink)
                                if !status.summary.isEmpty {
                                    Text(status.summary)
                                        .font(.system(size: 13))
                                        .foregroundStyle(palette.ink)
                                }
                                Text(socialWhen(status.createdAtMs))
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.ink.opacity(0.55))
                            }
                            Spacer(minLength: 4)
                            if profile.isSelf {
                                paletteButton("Delete", tint: GoodStyle.red, palette: palette) {
                                    store.send(["type": "deleteStatus", "statusId": status.id])
                                }
                            }
                        }
                        .padding(.vertical, 3)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func profileComments(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("PROFILE COMMENTS")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(palette.ink.opacity(0.6))
                    Spacer(minLength: 4)
                    Text("\(profile.comments.count)")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                if profile.comments.isEmpty {
                    Text("No comments yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    ForEach(profile.comments) { comment in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 8) {
                                palettePersonButton(comment.person, size: 22, palette: palette) {
                                    openPerson(comment.person)
                                }
                                Spacer(minLength: 4)
                                Text(socialWhen(comment.createdAtMs))
                                    .font(.system(size: 10))
                                    .foregroundStyle(palette.ink.opacity(0.55))
                                if comment.canDelete {
                                    paletteButton("Delete", tint: GoodStyle.red, palette: palette) {
                                        store.send(["type": "deleteProfileComment", "commentId": comment.id])
                                    }
                                }
                            }
                            Text(comment.body)
                                .font(.system(size: 13))
                                .foregroundStyle(palette.ink)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.vertical, 3)
                    }
                }
                if data.realAccount {
                    TextField("Leave a comment", text: $profileCommentDraft, axis: .vertical)
                        .lineLimit(2...4)
                        .textFieldStyle(.plain)
                        .foregroundStyle(palette.ink)
                        .tint(palette.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 9)
                        .background(palette.bg.opacity(0.5))
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(palette.ink.opacity(0.24), lineWidth: 1))
                    paletteButton("Post comment", symbol: "arrow.up", tint: palette.accent, palette: palette) {
                        let text = profileCommentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !text.isEmpty, !data.busy else { return }
                        store.send(["type": "addProfileComment", "body": text])
                        profileCommentDraft = ""
                    }
                    .disabled(profileCommentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                } else if data.signedIn {
                    Text("Sign in with an email to comment.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    paletteButton("Sign in to comment", symbol: "person.fill", tint: palette.accent, palette: palette) {
                        closeProfileSheet()
                        store.send(["type": "signIn"])
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func profileTop8(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("TOP 8")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(palette.ink.opacity(0.6))
                    Spacer(minLength: 4)
                    Text("\(profile.topPeople.count)/8")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                if profile.topPeople.isEmpty {
                    Text(profile.isSelf ? "Pick up to 8 pals in Edit profile." : "No Top 8 picked yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                        ForEach(profile.topPeople.prefix(8)) { person in
                            Button {
                                openPerson(person)
                            } label: {
                                VStack(spacing: 5) {
                                    GoodAvatar(emoji: person.emoji, size: 46, presence: "", photoURL: person.photoURL)
                                    Text(person.displayName)
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(palette.ink)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.center)
                                }
                                .padding(.vertical, 7)
                                .padding(.horizontal, 3)
                                .frame(maxWidth: .infinity)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(palette.ink.opacity(0.22), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func profilePals(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("PALS")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(palette.ink.opacity(0.6))
                    Spacer(minLength: 4)
                    Text(profile.showPals ? "\(profile.palsCount)" : "—")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                if !profile.showPals {
                    Text("Pals are visible to this account's pals.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else if profile.palsPeople.isEmpty {
                    Text("No pals yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    ForEach(profile.palsPeople) { pal in
                        palettePersonButton(pal, size: 26, palette: palette) { openPerson(pal) }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func profileAlbums(_ profile: GoodProfileItem, palette: GoodSocialPalette) -> some View {
        paletteCard(palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("PHOTO ALBUMS")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(palette.ink.opacity(0.6))
                    Spacer(minLength: 4)
                    Text("\(profile.albums.count)")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink.opacity(0.6))
                }
                if profile.albums.isEmpty {
                    Text(profile.isSelf ? "Add a photo album from the Albums tab." : "No photo albums yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink.opacity(0.6))
                } else {
                    ForEach(profile.albums) { album in
                        Button {
                            showProfileSheet = false
                            tab = 3
                            store.send(["type": "openAlbum", "albumId": album.id])
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(album.title)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(palette.ink)
                                if !album.description.isEmpty {
                                    Text(album.description)
                                        .font(.system(size: 12))
                                        .foregroundStyle(palette.ink.opacity(0.6))
                                }
                            }
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(palette.ink.opacity(0.22), lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}
