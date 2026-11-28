import Foundation

/// Durations everywhere in the app: "45m", "2h", "3h 4m".
func duration(_ minutes: Int) -> String {
    let h = Int((Double(minutes) / 60).rounded()), m = minutes % 60
    if h == 0 { return "\(m)m" }
    return m == 0 ? "\(h)h" : "\(h)h \(m)m"
}
