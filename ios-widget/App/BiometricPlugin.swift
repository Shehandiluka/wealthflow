import Foundation
import Capacitor
import LocalAuthentication

/// Face ID / Touch ID for the app lock screen.
@objc(BiometricPlugin)
public class BiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricPlugin"
    public let jsName = "Biometric"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "check", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
    ]

    @objc func check(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        let ok = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        var kind = "none"
        if ok {
            switch ctx.biometryType {
            case .faceID: kind = "faceId"
            case .touchID: kind = "touchId"
            default: kind = "none"
            }
        }
        call.resolve(["available": ok, "type": kind])
    }

    @objc func authenticate(_ call: CAPPluginCall) {
        let ctx = LAContext()
        ctx.localizedFallbackTitle = "Use PIN"
        let reason = call.getString("reason") ?? "Unlock WealthFlow"
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, error in
            DispatchQueue.main.async {
                if ok {
                    call.resolve(["ok": true])
                } else {
                    call.resolve(["ok": false, "error": error?.localizedDescription ?? ""])
                }
            }
        }
    }
}
