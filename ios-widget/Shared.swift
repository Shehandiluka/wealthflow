import Foundation

/// Where the app and the widget share the snapshot.
/// SideStore / AltStore rename app groups when they re-sign the app and list
/// the real names under "ALTAppGroups" in Info.plist, so that list wins.
enum WFShared {
    static let defaultGroup = "group.com.swiftlk.wealthflow"
    static let snapshotKey = "wf.widget.snapshot"

    static var groupId: String {
        if let g = (Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String])?.first { return g }
        // Inside the widget extension, also look at the containing app's Info.plist.
        let appURL = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        if let info = NSDictionary(contentsOf: appURL.appendingPathComponent("Info.plist")),
           let g = (info["ALTAppGroups"] as? [String])?.first { return g }
        return defaultGroup
    }

    static var defaults: UserDefaults? { UserDefaults(suiteName: groupId) }
}

// MARK: - Data the app writes (see src/lib/widget.ts)

struct Money: Codable, Hashable {
    let currency: String
    let amount: Double
}

struct Wallet: Codable, Hashable {
    let name: String
    let currency: String
    let balance: Double
}

struct Bill: Codable, Hashable {
    let name: String
    let due: String
    let amount: Double
    let currency: String
}

struct Preset: Codable, Hashable {
    let label: String
    let amount: Double
    let category: String
    let accountId: String?
    let currency: String
}

struct Snapshot: Codable {
    let updatedAt: String
    let totals: [Money]
    let today: [Money]
    let month: [Money]
    let wallets: [Wallet]
    let nextBill: Bill?
    let presets: [Preset]?
    /// Show amounts as ••••• until the eye button is tapped (set in the app).
    let hideAmounts: Bool?

    static func load() -> Snapshot? {
        guard let json = WFShared.defaults?.string(forKey: WFShared.snapshotKey),
              let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    static let sample = Snapshot(
        updatedAt: "",
        totals: [Money(currency: "LKR", amount: 245_000), Money(currency: "ILS", amount: 3_150)],
        today: [Money(currency: "ILS", amount: 42)],
        month: [Money(currency: "ILS", amount: 1_280)],
        wallets: [Wallet(name: "Bank", currency: "LKR", balance: 180_000), Wallet(name: "Cash", currency: "ILS", balance: 900)],
        nextBill: Bill(name: "Phone", due: "2026-12-20", amount: 59, currency: "ILS"),
        presets: [
            Preset(label: "Food", amount: 50, category: "Food", accountId: nil, currency: "ILS"),
            Preset(label: "Bus", amount: 6, category: "Transport", accountId: nil, currency: "ILS"),
        ],
        hideAmounts: true
    )
}

