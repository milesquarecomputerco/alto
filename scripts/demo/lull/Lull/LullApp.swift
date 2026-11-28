import SwiftUI

@main
struct LullApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

enum Style {
    static let display = Font.system(size: 72, weight: .regular).monospacedDigit()
    static let background = Color(red: 0.933, green: 0.941, blue: 0.945)
}

/// One focused screen: today's total and the week. The per-app breakdown slides up in a sheet.
struct ContentView: View {
    @State private var showDetails = false

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            TodayView()
            Spacer()
            WeekChart()
            Spacer()
            Button("View details") { showDetails = true }
                .foregroundStyle(.secondary)
                .padding(.bottom, 12)
        }
        .padding(.horizontal, 28)
        .frame(maxWidth: .infinity)
        .background(Style.background)
        .sheet(isPresented: $showDetails) {
            ScrollView { AppList().padding(28) }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationBackground(Style.background)
        }
    }
}

#Preview { ContentView() }
