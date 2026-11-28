import SwiftUI

/// The last seven days as bars, today in ink. Bars grow in from the baseline.
struct WeekChart: View {
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let totals = Usage.week.map(\.total)

    var body: some View {
        let max = totals.max() ?? 1
        HStack(alignment: .bottom, spacing: 18) {
            ForEach(totals.indices, id: \.self) { i in
                let isToday = i == 0
                VStack(spacing: 10) {
                    RoundedRectangle(cornerRadius: 4)
                        .fill(isToday ? Color.primary : Color.primary.opacity(0.12))
                        .frame(width: 26, height: 180 * CGFloat(totals[i]) / CGFloat(max))
                        .scaleEffect(y: shown ? 1 : 0, anchor: .bottom)
                        .animation(reduceMotion ? nil : .spring(duration: 0.45).delay(Double(i) * 0.03), value: shown)
                    Text(weekday(i)).font(.footnote).foregroundStyle(isToday ? .primary : .secondary)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(weekday(i)), \(duration(totals[i]))")
            }
        }
        .frame(height: 220, alignment: .bottom)
        .onAppear { shown = true }
    }

    private func weekday(_ i: Int) -> String {
        let date = Calendar.current.date(byAdding: .day, value: i - Usage.todayIndex, to: .now)!
        return date.formatted(.dateTime.weekday(.abbreviated))
    }
}
