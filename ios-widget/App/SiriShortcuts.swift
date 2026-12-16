import AppIntents

/// Phrases Siri understands without any setup. The app name has to be in each one.
@available(iOS 16.0, *)
struct WealthFlowShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddExpenseIntent(),
            phrases: [
                "Add expense in \(.applicationName)",
                "Add an expense in \(.applicationName)",
                "Add to \(.applicationName)",
                "\(.applicationName) add",
                "Spent money in \(.applicationName)",
            ],
            shortTitle: "Add expense",
            systemImageName: "plus.circle"
        )
    }
}
