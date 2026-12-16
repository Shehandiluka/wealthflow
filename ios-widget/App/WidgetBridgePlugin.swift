import Foundation
import Capacitor
import WidgetKit

/// JS → widget: stores the latest snapshot where the widget can read it.
@objc(WidgetBridgePlugin)
public class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetBridgePlugin"
    public let jsName = "WidgetBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQuickAdd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasQuickAdd", returnType: CAPPluginReturnPromise),
    ]

    @objc func setQuickAdd(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), let key = call.getString("key") else {
            call.reject("url and key are required")
            return
        }
        WFShared.defaults?.set(url, forKey: QuickAddClient.urlKey)
        WFShared.defaults?.set(key, forKey: QuickAddClient.keyKey)
        call.resolve()
    }

    @objc func hasQuickAdd(_ call: CAPPluginCall) {
        call.resolve(["ready": QuickAddClient.isReady])
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("json is required")
            return
        }
        WFShared.defaults?.set(json, forKey: WFShared.snapshotKey)
        reload()
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        WFShared.defaults?.removeObject(forKey: WFShared.snapshotKey)
        WFShared.defaults?.removeObject(forKey: QuickAddClient.keyKey)
        WFShared.defaults?.removeObject(forKey: QuickAddClient.lastKey)
        reload()
        call.resolve()
    }

    private func reload() {
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
    }
}
