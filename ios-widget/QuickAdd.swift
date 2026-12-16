import Foundation
import WidgetKit
#if canImport(AppIntents)
import AppIntents

/// The widget's eye button: show amounts for 30 seconds, or hide them again.
@available(iOS 16.0, *)
struct RevealAmountsIntent: AppIntent {
    static var title: LocalizedStringResource = "Show amounts"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        let key = "wf.widget.revealUntil"
        let now = Date().timeIntervalSince1970
        if let t = WFShared.defaults?.object(forKey: key) as? Double, t > now {
            WFShared.defaults?.removeObject(forKey: key)
        } else {
            WFShared.defaults?.set(now + 30, forKey: key)
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
#endif

/// Talks to the "quick-add" edge function with the key the app stored in the
/// shared App Group. Used by Siri (app) and the widget's one-tap buttons.
enum QuickAddClient {
    static let keyKey = "wf.quickadd.key"
    static let urlKey = "wf.quickadd.url"
    static let lastKey = "wf.quickadd.last"

    struct Reply: Decodable {
        let ok: Bool?
        let message: String?
        let error: String?
        let balance: String?
    }

    static var isReady: Bool {
        WFShared.defaults?.string(forKey: keyKey) != nil && WFShared.defaults?.string(forKey: urlKey) != nil
    }

    static func send(_ body: [String: Any]) async -> (Bool, String) {
        guard let d = WFShared.defaults,
              let key = d.string(forKey: keyKey),
              let base = d.string(forKey: urlKey),
              let url = URL(string: base + "/functions/v1/quick-add") else {
            return (false, "Open WealthFlow once, then try again.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 20
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(key, forHTTPHeaderField: "x-api-key")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            let r = try JSONDecoder().decode(Reply.self, from: data)
            if r.ok == true {
                var msg = r.message ?? "Saved"
                if let b = r.balance { msg += " · left " + b }
                return (true, msg)
            }
            return (false, r.message ?? r.error ?? "Couldn't save")
        } catch {
            return (false, "No connection — nothing was saved.")
        }
    }

    static func remember(_ message: String) {
        WFShared.defaults?.set(["text": message, "at": Date().timeIntervalSince1970], forKey: lastKey)
    }

    /// The last quick-add result, shown on the widget for a couple of minutes.
    static var recent: String? {
        guard let v = WFShared.defaults?.dictionary(forKey: lastKey),
              let text = v["text"] as? String,
              let at = v["at"] as? Double,
              Date().timeIntervalSince1970 - at < 180 else { return nil }
        return text
    }
}

#if canImport(AppIntents)
/// "Hey Siri, add expense in WealthFlow" → "What did you spend?" → "50 shekel food".
@available(iOS 16.0, *)
struct AddExpenseIntent: AppIntent {
    static var title: LocalizedStringResource = "Add expense"
    static var description = IntentDescription("Save a transaction in WealthFlow, e.g. \"50 shekel food\".")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "What did you spend?", requestValueDialog: IntentDialog("What did you spend? For example, 50 shekel food."))
    var text: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let (_, message) = await QuickAddClient.send(["text": text])
        QuickAddClient.remember(message)
        if #available(iOS 14.0, *) { WidgetCenter.shared.reloadAllTimelines() }
        return .result(dialog: IntentDialog(stringLiteral: message))
    }
}

/// One of the widget's quick buttons (e.g. "Food ₪50").
@available(iOS 16.0, *)
struct QuickPresetIntent: AppIntent {
    static var title: LocalizedStringResource = "Quick add"
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Button") var index: Int

    init() {}
    init(index: Int) { self.index = index }

    func perform() async throws -> some IntentResult {
        guard let s = Snapshot.load(), index >= 0, index < (s.presets?.count ?? 0), let p = s.presets?[index] else {
            return .result()
        }
        var body: [String: Any] = ["amount": p.amount, "category": p.category, "type": "expense", "description": p.category]
        if let a = p.accountId { body["account_id"] = a }
        let (_, message) = await QuickAddClient.send(body)
        QuickAddClient.remember(message)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

/// The widget's eye button: show amounts for 30 seconds, or hide them again.
@available(iOS 16.0, *)
struct RevealAmountsIntent: AppIntent {
    static var title: LocalizedStringResource = "Show amounts"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        let key = "wf.widget.revealUntil"
        let now = Date().timeIntervalSince1970
        if let t = WFShared.defaults?.object(forKey: key) as? Double, t > now {
            WFShared.defaults?.removeObject(forKey: key)
        } else {
            WFShared.defaults?.set(now + 30, forKey: key)
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
#endif
