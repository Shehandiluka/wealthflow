import WidgetKit
import SwiftUI

// MARK: - Formatting

enum Fmt {
    static func symbol(_ c: String) -> String {
        switch c {
        case "LKR": return "Rs"
        case "ILS": return "₪"
        case "USD": return "$"
        case "EUR": return "€"
        case "GBP": return "£"
        default: return c
        }
    }

    static func money(_ amount: Double, _ currency: String, hide: Bool) -> String {
        hide ? symbol(currency) + " •••••" : money(amount, currency)
    }

    static func list(_ m: [Money], hide: Bool) -> String {
        hide ? (m.isEmpty ? "•••" : m.prefix(2).map { symbol($0.currency) + " •••" }.joined(separator: " · ")) : list(m)
    }

    static func money(_ amount: Double, _ currency: String) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.maximumFractionDigits = abs(amount) >= 1000 ? 0 : 2
        f.minimumFractionDigits = 0
        let n = f.string(from: NSNumber(value: abs(amount))) ?? "\(abs(amount))"
        return (amount < 0 ? "-" : "") + symbol(currency) + " " + n
    }

    static func list(_ m: [Money], empty: String = "0") -> String {
        m.isEmpty ? empty : m.prefix(2).map { money($0.amount, $0.currency) }.joined(separator: " · ")
    }

    static func day(_ iso: String) -> String {
        let p = DateFormatter()
        p.dateFormat = "yyyy-MM-dd"
        guard let d = p.date(from: iso) else { return iso }
        let cal = Calendar.current
        if cal.isDateInToday(d) { return "Today" }
        if cal.isDateInTomorrow(d) { return "Tomorrow" }
        if d < cal.startOfDay(for: Date()) { return "Overdue" }
        let o = DateFormatter()
        o.dateFormat = "d MMM"
        return o.string(from: d)
    }
}

let brand = Color(red: 0x1F / 255, green: 0xC7 / 255, blue: 0xA5 / 255)
let bg = Color(red: 0x0B / 255, green: 0x12 / 255, blue: 0x20 / 255)
let addURL = URL(string: "wealthflow://add")!

// MARK: - Timeline

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: Snapshot?
    /// Amounts show as ••••• unless the 👁 button was tapped a moment ago.
    var hide: Bool = false
}

/// Privacy: amounts are hidden on the widget unless turned off in the app,
/// and the eye button shows them for 30 seconds.
enum Reveal {
    static let key = "wf.widget.revealUntil"
    static let seconds: TimeInterval = 30
    static var until: Date? {
        guard let t = WFShared.defaults?.object(forKey: key) as? Double else { return nil }
        let d = Date(timeIntervalSince1970: t)
        return d > Date() ? d : nil
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), snapshot: .sample, hide: true) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        let snap = context.isPreview ? (Snapshot.load() ?? .sample) : Snapshot.load()
        completion(Entry(date: Date(), snapshot: snap, hide: (snap?.hideAmounts ?? true) && Reveal.until == nil))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        // The app pushes fresh numbers whenever they change; this refresh only
        // rolls "Today" over after midnight.
        let next = Calendar.current.date(byAdding: .hour, value: 1, to: Date()) ?? Date().addingTimeInterval(3600)
        let snap = Snapshot.load()
        let wantsHide = snap?.hideAmounts ?? true
        if wantsHide, let until = Reveal.until {
            // Shown now, hidden again when the 30 seconds are up.
            completion(Timeline(entries: [
                Entry(date: Date(), snapshot: snap, hide: false),
                Entry(date: until, snapshot: snap, hide: true),
            ], policy: .after(next)))
        } else {
            completion(Timeline(entries: [Entry(date: Date(), snapshot: snap, hide: wantsHide)], policy: .after(next)))
        }
    }
}

// MARK: - Views

struct AddButton: View {
    var body: some View {
        Link(destination: addURL) {
            Image(systemName: "plus")
                .font(.system(size: 15, weight: .bold))
                .foregroundColor(bg)
                .frame(width: 30, height: 30)
                .background(Circle().fill(brand))
        }
    }
}

/// 👁 shows the amounts for 30 seconds (iOS 17+); on older iOS amounts stay hidden.
struct EyeButton: View {
    let hidden: Bool
    let show: Bool
    var icon: some View {
        Image(systemName: hidden ? "eye" : "eye.slash")
            .font(.system(size: 12, weight: .semibold))
            .foregroundColor(.white.opacity(0.75))
            .frame(width: 26, height: 22)
            .background(Capsule().fill(Color.white.opacity(0.1)))
    }
    var body: some View {
        if show {
            if #available(iOSApplicationExtension 17.0, *) {
                Button(intent: RevealAmountsIntent()) { icon }.buttonStyle(.plain)
            }
        }
    }
}

struct Header: View {
    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(brand).frame(width: 7, height: 7)
            Text("WealthFlow").font(.system(size: 12, weight: .semibold)).foregroundColor(.white.opacity(0.7))
        }
    }
}

struct EmptyView2: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header()
            Spacer()
            Text("Open WealthFlow once to show your balances here.")
                .font(.system(size: 12))
                .foregroundColor(.white.opacity(0.8))
            Spacer()
            HStack { Spacer(); AddButton() }
        }
    }
}

struct SmallView: View {
    let s: Snapshot
    let hide: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack { Header(); Spacer(); EyeButton(hidden: hide, show: s.hideAmounts ?? true) }
            Spacer(minLength: 2)
            ForEach(s.totals.prefix(2), id: \.self) { m in
                Text(Fmt.money(m.amount, m.currency, hide: hide))
                    .font(.system(size: s.totals.count > 1 ? 17 : 21, weight: .bold, design: .rounded))
                    .foregroundColor(.white)
                    .lineLimit(1).minimumScaleFactor(0.5)
            }
            Spacer(minLength: 2)
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Spent today").font(.system(size: 10)).foregroundColor(.white.opacity(0.6))
                    Text(Fmt.list(s.today, hide: hide)).font(.system(size: 12, weight: .semibold))
                        .foregroundColor(Color(red: 1, green: 0.55, blue: 0.5))
                        .lineLimit(1).minimumScaleFactor(0.6)
                }
                Spacer(minLength: 4)
                AddButton()
            }
        }
    }
}

struct MediumView: View {
    let s: Snapshot
    let hide: Bool
    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                HStack { Header(); Spacer(); EyeButton(hidden: hide, show: s.hideAmounts ?? true) }
                Spacer(minLength: 2)
                ForEach(s.totals.prefix(2), id: \.self) { m in
                    Text(Fmt.money(m.amount, m.currency, hide: hide))
                        .font(.system(size: 19, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.5)
                }
                Spacer(minLength: 2)
                Text("Today  " + Fmt.list(s.today, hide: hide)).font(.system(size: 11, weight: .medium))
                    .foregroundColor(Color(red: 1, green: 0.55, blue: 0.5)).lineLimit(1).minimumScaleFactor(0.6)
                Text("Month  " + Fmt.list(s.month, hide: hide)).font(.system(size: 11))
                    .foregroundColor(.white.opacity(0.7)).lineLimit(1).minimumScaleFactor(0.6)
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(s.wallets.prefix(3), id: \.self) { w in
                    HStack {
                        Text(w.name).font(.system(size: 11)).foregroundColor(.white.opacity(0.7)).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(Fmt.money(w.balance, w.currency, hide: hide)).font(.system(size: 11, weight: .semibold))
                            .foregroundColor(.white).lineLimit(1).minimumScaleFactor(0.6)
                    }
                }
                Spacer(minLength: 2)
                HStack(alignment: .bottom) {
                    if let b = s.nextBill {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Next bill · " + Fmt.day(b.due)).font(.system(size: 10)).foregroundColor(brand)
                            Text(b.name + " " + Fmt.money(b.amount, b.currency, hide: hide))
                                .font(.system(size: 11, weight: .medium)).foregroundColor(.white)
                                .lineLimit(1).minimumScaleFactor(0.6)
                        }
                    }
                    Spacer(minLength: 4)
                    AddButton()
                }
            }
        }
    }
}

@available(iOSApplicationExtension 16.0, *)
struct LockRectView: View {
    let s: Snapshot?
    let hide: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("WealthFlow").font(.system(size: 12, weight: .semibold))
            if let s = s {
                Text("Today " + Fmt.list(s.today, hide: hide)).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.6)
                Text("Month " + Fmt.list(s.month, hide: hide)).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.6)
            } else {
                Text("Open the app once").font(.system(size: 12))
            }
        }
        .widgetURL(addURL)
    }
}

@available(iOSApplicationExtension 16.0, *)
struct LockCircleView: View {
    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            Image(systemName: "plus").font(.system(size: 20, weight: .bold))
        }
        .widgetURL(addURL)
    }
}

struct WidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry

    var accessoryKind: Int {
        if #available(iOSApplicationExtension 16.0, *) {
            if family == .accessoryRectangular { return 1 }
            if family == .accessoryCircular { return 2 }
        }
        return 0
    }

    @ViewBuilder var homeContent: some View {
        if let s = entry.snapshot {
            if family == .systemMedium {
                MediumView(s: s, hide: entry.hide)
            } else {
                SmallView(s: s, hide: entry.hide)
            }
        } else {
            EmptyView2()
        }
    }

    @ViewBuilder var lockContent: some View {
        if #available(iOSApplicationExtension 16.0, *) {
            if accessoryKind == 1 {
                LockRectView(s: entry.snapshot, hide: entry.hide)
            } else {
                LockCircleView()
            }
        } else {
            Text("+")
        }
    }

    var body: some View {
        if accessoryKind != 0 {
            lockContent.wfBackground(nil)
        } else {
            // Small widgets can only open one link, so they go straight to "add".
            homeContent
                .widgetURL(family == .systemSmall ? addURL : URL(string: "wealthflow://home"))
                .wfBackground(bg)
        }
    }
}

extension View {
    /// iOS 17 wants widgets to declare their background; older iOS just paints it.
    @ViewBuilder func wfBackground(_ color: Color?) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(for: .widget) { color ?? Color.clear }
        } else if let color = color {
            self.padding().frame(maxWidth: .infinity, maxHeight: .infinity).background(color)
        } else {
            self
        }
    }
}

struct WealthFlowWidget: Widget {
    var families: [WidgetFamily] {
        var f: [WidgetFamily] = [.systemSmall, .systemMedium]
        if #available(iOSApplicationExtension 16.0, *) {
            f += [.accessoryRectangular, .accessoryCircular]
        }
        return f
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WealthFlowWidget", provider: Provider()) { entry in
            WidgetView(entry: entry)
        }
        .configurationDisplayName("WealthFlow")
        .description("Balances, today's spending and a quick + to add.")
        .supportedFamilies(families)
    }
}

// MARK: - Quick add widget (one-tap buttons)

struct PresetTile: View {
    let preset: Preset
    let index: Int

    var label: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(preset.label).font(.system(size: 12, weight: .semibold)).foregroundColor(.white).lineLimit(1)
            Text(Fmt.money(preset.amount, preset.currency)).font(.system(size: 11)).foregroundColor(brand).lineLimit(1)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.horizontal, 8)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.08)))
    }

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            // Saves straight away, without opening the app.
            Button(intent: QuickPresetIntent(index: index)) { label }.buttonStyle(.plain)
        } else {
            Link(destination: URL(string: "wealthflow://add?preset=\(index)")!) { label }
        }
    }
}

struct QuickAddView: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry

    var body: some View {
        let presets = Array((entry.snapshot?.presets ?? []).prefix(family == .systemMedium ? 4 : 2))
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Header()
                Spacer()
                if family == .systemMedium { AddButton() }
            }
            if let msg = QuickAddClient.recent {
                Text("✓ " + msg).font(.system(size: 10)).foregroundColor(brand).lineLimit(2).minimumScaleFactor(0.7)
            }
            if presets.isEmpty {
                Spacer()
                Text("Add a few expenses in the app and your usual ones show up here.")
                    .font(.system(size: 11)).foregroundColor(.white.opacity(0.75))
                Spacer()
            } else if family == .systemMedium {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                    ForEach(Array(presets.enumerated()), id: \.offset) { i, p in
                        PresetTile(preset: p, index: i).frame(height: 40)
                    }
                }
            } else {
                ForEach(Array(presets.enumerated()), id: \.offset) { i, p in
                    PresetTile(preset: p, index: i)
                }
            }
        }
        .widgetURL(addURL)
        .wfBackground(bg)
    }
}

struct QuickAddWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WealthFlowQuickAdd", provider: Provider()) { entry in
            QuickAddView(entry: entry)
        }
        .configurationDisplayName("Quick add")
        .description("Tap your usual expenses to save them instantly (iOS 17+).")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct WealthFlowWidgets: WidgetBundle {
    var body: some Widget {
        WealthFlowWidget()
        QuickAddWidget()
    }
}
