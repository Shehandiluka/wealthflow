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
    ]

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
        reload()
        call.resolve()
    }

    private func reload() {
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
    }
}
