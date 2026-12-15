import WidgetKit
import SwiftUI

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

struct Snapshot: Codable {
    let updatedAt: String
    let totals: [Money]
    let today: [Money]
    let month: [Money]
    let wallets: [Wallet]
    let nextBill: Bill?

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
        nextBill: Bill(name: "Phone", due: "2026-12-20", amount: 59, currency: "ILS")
    )
}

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
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), snapshot: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: Date(), snapshot: context.isPreview ? (Snapshot.load() ?? .sample) : Snapshot.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        // The app pushes fresh numbers whenever they change; this refresh only
        // rolls "Today" over after midnight.
        let next = Calendar.current.date(byAdding: .hour, value: 1, to: Date()) ?? Date().addingTimeInterval(3600)
        completion(Timeline(entries: [Entry(date: Date(), snapshot: Snapshot.load())], policy: .after(next)))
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
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack { Header(); Spacer() }
            Spacer(minLength: 2)
            ForEach(s.totals.prefix(2), id: \.self) { m in
                Text(Fmt.money(m.amount, m.currency))
                    .font(.system(size: s.totals.count > 1 ? 17 : 21, weight: .bold, design: .rounded))
                    .foregroundColor(.white)
                    .lineLimit(1).minimumScaleFactor(0.5)
            }
            Spacer(minLength: 2)
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Spent today").font(.system(size: 10)).foregroundColor(.white.opacity(0.6))
                    Text(Fmt.list(s.today)).font(.system(size: 12, weight: .semibold))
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
    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Header()
                Spacer(minLength: 2)
                ForEach(s.totals.prefix(2), id: \.self) { m in
                    Text(Fmt.money(m.amount, m.currency))
                        .font(.system(size: 19, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.5)
                }
                Spacer(minLength: 2)
                Text("Today  " + Fmt.list(s.today)).font(.system(size: 11, weight: .medium))
                    .foregroundColor(Color(red: 1, green: 0.55, blue: 0.5)).lineLimit(1).minimumScaleFactor(0.6)
                Text("Month  " + Fmt.list(s.month)).font(.system(size: 11))
                    .foregroundColor(.white.opacity(0.7)).lineLimit(1).minimumScaleFactor(0.6)
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(s.wallets.prefix(3), id: \.self) { w in
                    HStack {
                        Text(w.name).font(.system(size: 11)).foregroundColor(.white.opacity(0.7)).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(Fmt.money(w.balance, w.currency)).font(.system(size: 11, weight: .semibold))
                            .foregroundColor(.white).lineLimit(1).minimumScaleFactor(0.6)
                    }
                }
                Spacer(minLength: 2)
                HStack(alignment: .bottom) {
                    if let b = s.nextBill {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Next bill · " + Fmt.day(b.due)).font(.system(size: 10)).foregroundColor(brand)
                            Text(b.name + " " + Fmt.money(b.amount, b.currency))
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
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("WealthFlow").font(.system(size: 12, weight: .semibold))
            if let s = s {
                Text("Today " + Fmt.list(s.today)).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.6)
                Text("Month " + Fmt.list(s.month)).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.6)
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
                MediumView(s: s)
            } else {
                SmallView(s: s)
            }
        } else {
            EmptyView2()
        }
    }

    @ViewBuilder var lockContent: some View {
        if #available(iOSApplicationExtension 16.0, *) {
            if accessoryKind == 1 {
                LockRectView(s: entry.snapshot)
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

@main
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
