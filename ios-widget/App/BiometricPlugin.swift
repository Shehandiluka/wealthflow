import Foundation
import Capacitor
import LocalAuthentication
import Security

/// Face ID / Touch ID for the app lock, using Apple's LocalAuthentication.
/// Nothing biometric is ever stored: only whether the lock is on, and the
/// system's opaque "enrolled faces" state so a change (a new face added) turns
/// the lock off until the person confirms with their PIN again.
@objc(BiometricPlugin)
public class BiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricPlugin"
    public let jsName = "Biometric"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "check", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise),
    ]

    private let service = "com.swiftlk.wealthflow.biometric"

    // MARK: Keychain (this device only)

    private func keychainSet(_ account: String, _ data: Data?) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: service,
                                   kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        guard let data = data else { return }
        var add = base
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    private func keychainGet(_ account: String) -> Data? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account,
                                kSecReturnData as String: true,
                                kSecMatchLimit as String: kSecMatchLimitOne]
        var out: CFTypeRef?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    private func key(_ call: CAPPluginCall) -> String { "user-" + (call.getString("userId") ?? "default") }

    // MARK: Helpers

    private func kind(_ ctx: LAContext) -> String {
        switch ctx.biometryType {
        case .faceID: return "faceId"
        case .touchID: return "touchId"
        default: return "none"
        }
    }

    private func code(_ error: Error?) -> String {
        guard let e = error as? LAError else { return error == nil ? "" : "failed" }
        switch e.code {
        case .userCancel, .appCancel, .systemCancel: return "cancel"
        case .userFallback: return "fallback"
        case .biometryLockout: return "lockout"
        case .biometryNotEnrolled: return "notEnrolled"
        case .biometryNotAvailable: return "notAvailable"
        case .passcodeNotSet: return "passcodeNotSet"
        case .authenticationFailed: return "failed"
        default: return "failed"
        }
    }

    /// The opaque state of enrolled faces/fingers right now.
    private func domainState() -> Data? {
        let ctx = LAContext()
        var err: NSError?
        _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        return ctx.evaluatedPolicyDomainState
    }

    // MARK: API

    /// Is Face ID / Touch ID set up on this iPhone?
    @objc func check(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        let ok = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        call.resolve(["available": ok, "type": kind(ctx), "reason": ok ? "" : code(err)])
    }

    /// Ask for Face ID; the iPhone passcode is offered if Face ID fails or is locked out.
    @objc func authenticate(_ call: CAPPluginCall) {
        let ctx = LAContext()
        ctx.localizedFallbackTitle = "Use Passcode"
        ctx.localizedCancelTitle = "Use PIN"
        let reason = call.getString("reason") ?? "Unlock WealthFlow"
        let policy: LAPolicy = (call.getBool("allowPasscode") ?? true) ? .deviceOwnerAuthentication : .deviceOwnerAuthenticationWithBiometrics
        var err: NSError?
        guard ctx.canEvaluatePolicy(policy, error: &err) else {
            call.resolve(["ok": false, "code": code(err)])
            return
        }
        ctx.evaluatePolicy(policy, localizedReason: reason) { ok, error in
            DispatchQueue.main.async {
                call.resolve(ok ? ["ok": true, "code": ""] : ["ok": false, "code": self.code(error)])
            }
        }
    }

    /// Is the lock on for this user, and have the enrolled faces changed since?
    @objc func status(_ call: CAPPluginCall) {
        let k = key(call)
        guard let saved = keychainGet(k) else {
            call.resolve(["enabled": false, "changed": false])
            return
        }
        if let now = domainState(), now != saved {
            keychainSet(k, nil) // a new face was added: needs the PIN to turn it back on
            call.resolve(["enabled": false, "changed": true])
            return
        }
        call.resolve(["enabled": true, "changed": false])
    }

    /// Turn the lock on after a successful Face ID check.
    @objc func enable(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) else {
            call.resolve(["ok": false, "code": code(err)])
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: call.getString("reason") ?? "Turn on Face ID for WealthFlow") { ok, error in
            DispatchQueue.main.async {
                if ok {
                    self.keychainSet(self.key(call), ctx.evaluatedPolicyDomainState ?? Data([1]))
                    call.resolve(["ok": true, "code": ""])
                } else {
                    call.resolve(["ok": false, "code": self.code(error)])
                }
            }
        }
    }

    @objc func disable(_ call: CAPPluginCall) {
        keychainSet(key(call), nil)
        call.resolve()
    }
}
