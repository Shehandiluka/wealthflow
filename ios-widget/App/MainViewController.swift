import UIKit
import Capacitor

/// Registers the app's own native plugins (WidgetBridge) with Capacitor.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        bridge?.registerPluginInstance(BiometricPlugin())
        bridge?.registerPluginInstance(HapticsPlugin())
    }
}
