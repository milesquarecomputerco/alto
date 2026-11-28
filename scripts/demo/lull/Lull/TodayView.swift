import SwiftUI

/// Today's total, and how it compares with yesterday.
struct TodayView: View {
    private let today = Usage.today.total
    private let yesterday = Usage.week[Usage.todayIndex - 1].total

    var body: some View {
        VStack(spacing: 6) {
            Text("Today").foregroundStyle(.secondary)
            Text(duration(today)).font(Style.display).tracking(-2)
            Text(change).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private var change: String {
        let diff = today - yesterday
        if diff == 0 { return "Same as yesterday" }
        return "\(duration(abs(diff))) \(diff < 0 ? "less" : "more") than yesterday"
    }
}
