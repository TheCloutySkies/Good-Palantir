// swift-tools-version: 5.9
import PackageDescription

// Local wrapper around @capacitor-firebase/messaging's iOS sources.
//
// The plugin's own manifest depends on Capacitor through a remote URL, which
// duplicates the app's local `capacitor-ios` package (SwiftPM refuses two
// packages with the same targets). This wrapper points at the same plugin
// sources and depends on the app's local Capacitor package instead.
let package = Package(
    name: "CapacitorFirebaseMessaging",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapacitorFirebaseMessaging",
            targets: ["FirebaseMessagingPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../symlinks/capacitor-ios"),
        .package(url: "https://github.com/firebase/firebase-ios-sdk.git", .upToNextMajor(from: "13.3.0"))
    ],
    targets: [
        .target(
            name: "FirebaseMessagingPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "FirebaseCore", package: "firebase-ios-sdk"),
                .product(name: "FirebaseMessaging", package: "firebase-ios-sdk")
            ],
            path: "Sources/FirebaseMessagingPlugin")
    ]
)
