import SwiftUI

/// Today's time per app, most used first, with a hairline showing how much of its limit is used.
struct AppList: View {
    private let apps = Usage.today.apps.filter { $0.value > 0 }.sorted { $0.value < $1.value }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Apps today").foregroundStyle(.secondary).padding(.bottom, 8)
            ForEach(apps, id: \.key) { name, minutes in
                let limit = Usage.limits[name]
                VStack(spacing: 10) {
                    HStack {
                        Text(name)
                        Spacer()
                        Text(duration(minutes)).monospacedDigit()
                            .fontWeight(limit.map { minutes >= $0 } == true ? .medium : .regular)
                        if let limit { Text("of \(duration(limit))").foregroundStyle(.secondary) }
                    }
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Rectangle().fill(Color.primary.opacity(0.12))
                            if let limit {
                                Rectangle().fill(Color.primary).frame(width: g.size.width * min(CGFloat(minutes) / CGFloat(limit), 1))
                            }
                        }
                    }
                    .frame(height: 1)
                }
                .padding(.top, 9)
            }
        }
    }
}
