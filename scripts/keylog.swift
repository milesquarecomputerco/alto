// Prints each key pressed, system-wide, as a JSON line: {"t": epoch ms, "key": "⌘⇧I"}. Used by scripts/record.
// Listen-only: it can't change or block keys. Needs Input Monitoring permission for the terminal running it.
import AppKit

let names: [Int64: String] = [
  36: "⏎", 76: "⏎", 48: "⇥", 49: "␣", 51: "⌫", 117: "⌦", 53: "esc",
  123: "←", 124: "→", 125: "↓", 126: "↑", 115: "home", 119: "end", 116: "pgup", 121: "pgdn",
]

func label(_ event: CGEvent) -> String {
  let flags = event.flags
  var mods = ""
  if flags.contains(.maskControl) { mods += "⌃" }
  if flags.contains(.maskAlternate) { mods += "⌥" }
  if flags.contains(.maskShift) { mods += "⇧" }
  if flags.contains(.maskCommand) { mods += "⌘" }
  let code = event.getIntegerValueField(.keyboardEventKeycode)
  if let name = names[code] { return mods + name }
  let chars = NSEvent(cgEvent: event)?.charactersIgnoringModifiers ?? "?"
  // Shift alone shows the character it types (S, ?), like the key a TUI sees.
  if mods == "⇧" { return NSEvent(cgEvent: event)?.characters ?? chars }
  return mods + (mods.isEmpty ? chars : chars.uppercased())
}

let callback: CGEventTapCallBack = { _, type, event, _ in
  if type == .keyDown {
    let t = Int64(Date().timeIntervalSince1970 * 1000)
    let key = label(event).replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
    print("{\"t\":\(t),\"key\":\"\(key)\"}")
    fflush(stdout)
  }
  return Unmanaged.passUnretained(event)
}

guard let tap = CGEvent.tapCreate(
  tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
  eventsOfInterest: CGEventMask(1 << CGEventType.keyDown.rawValue), callback: callback, userInfo: nil)
else {
  FileHandle.standardError.write("keylog: can't read keys. Allow your terminal in System Settings → Privacy & Security → Input Monitoring, then restart it.\n".data(using: .utf8)!)
  exit(2)
}
// First line: the screen and the front window, in points (origin top left), so autozoom can frame the app.
if let screen = NSScreen.main?.frame {
  var window = [0.0, 0.0, screen.width, screen.height]
  let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  if let front = list.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }),
     let b = front[kCGWindowBounds as String] as? [String: Double] {
    window = [b["X"]!, b["Y"]!, b["X"]! + b["Width"]!, b["Y"]! + b["Height"]!]
  }
  print("{\"screen\":[\(screen.width),\(screen.height)],\"window\":\(window)}")
  fflush(stdout)
}
CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
signal(SIGTERM) { _ in exit(0) }
signal(SIGINT) { _ in exit(0) }
CFRunLoopRun()
