# Lull

Demo repo for recording alto: a made-up screen time app for iPhone, in SwiftUI. It shows today's total, the last seven days and time per app. The usage is made up, in `Lull/Usage.swift`. No tests.

- Make the change and open the PR quickly. Don't ask questions; pick a sensible default
- Other agents work on other issues at the same time. Touch only what your issue needs
- Commit, push and open the PR as soon as the change is in, with before and after screenshots of the screen you changed: before from the main checkout, after from your worktree, in the state the issue describes
- Take them on an iPhone simulator of your own, without a window: `xcrun simctl create`, `simctl boot`, build with `-destination id=<udid>`, `simctl install`, `simctl launch`, `simctl io <udid> screenshot`. Never open Simulator or DeviceHub, and never use the "Alto Demo" simulator. Delete yours when done
- `Lull/` is a synchronized folder: add Swift files there and Xcode picks them up. Don't edit `project.pbxproj`
- Check it builds: `xcodebuild -scheme Lull -destination 'generic/platform=iOS Simulator' -derivedDataPath build CODE_SIGNING_ALLOWED=NO -quiet build`

## Design

Quiet: one number per screen, lots of space.

- System font, two sizes: `.body` for everything, `Style.display` for the total
- Hierarchy comes from `.primary` vs `.secondary`, never from cards, borders, badges or color
- No new colors, fonts, shadows, gradients, SF Symbols or emoji
- Copy is short and plain. Sentence case, no exclamation marks
- `Format.swift` formats every duration; `TodayView` and `WeekChart` make the main screen; `AppList` is in the details sheet. Reuse them rather than adding new patterns
