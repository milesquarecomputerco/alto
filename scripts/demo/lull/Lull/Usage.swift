// Made-up usage for the last seven days, oldest first. The last day is today. Minutes per app.
struct Day {
    let pickups: Int
    let apps: [String: Int]
    var total: Int { apps.values.reduce(0, +) }
}

enum Usage {
    static let limits: [String: Int] = ["Messages": 60, "Safari": 90, "Instagram": 30, "Mail": 45]

    static let week: [Day] = [
        Day(pickups: 61, apps: ["Messages": 38, "Safari": 72, "Instagram": 41, "Mail": 30, "Maps": 8, "Podcasts": 22]),
        Day(pickups: 54, apps: ["Messages": 44, "Safari": 55, "Instagram": 28, "Mail": 41, "Maps": 0, "Podcasts": 35]),
        Day(pickups: 72, apps: ["Messages": 51, "Safari": 88, "Instagram": 52, "Mail": 36, "Maps": 14, "Podcasts": 18]),
        Day(pickups: 48, apps: ["Messages": 29, "Safari": 47, "Instagram": 22, "Mail": 39, "Maps": 0, "Podcasts": 41]),
        Day(pickups: 66, apps: ["Messages": 47, "Safari": 64, "Instagram": 38, "Mail": 25, "Maps": 31, "Podcasts": 12]),
        Day(pickups: 40, apps: ["Messages": 33, "Safari": 39, "Instagram": 47, "Mail": 6, "Maps": 22, "Podcasts": 50]),
        Day(pickups: 52, apps: ["Messages": 41, "Safari": 58, "Instagram": 45, "Mail": 12, "Maps": 9, "Podcasts": 19]),
    ]

    static var todayIndex: Int { week.count - 1 }
    static var today: Day { week[todayIndex] }
}
