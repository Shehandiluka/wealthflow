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
