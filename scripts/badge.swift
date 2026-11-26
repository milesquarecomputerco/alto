// Draws keystroke badges like CleanShot's: semibold SF Pro Rounded, with modifier and arrow keys as SF Symbols the
// height of a capital, on a dark rounded box. Used by scripts/autozoom.
// Usage: badge <font px>, then lines of "<out.png>\t<text>" on stdin; prints each path once written.
import AppKit

let size = CGFloat(Double(CommandLine.arguments[1]) ?? 72)
let base = NSFont.systemFont(ofSize: size, weight: .semibold)
let font = base.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: size) } ?? base
let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor.white, .kern: size * 0.02]

let symbols: [Character: String] = [
  "⌃": "control", "⌥": "option", "⇧": "shift", "⌘": "command", "⏎": "return", "⌫": "delete.left", "⌦": "delete.right",
  "⇥": "arrow.right.to.line", "␣": "space", "↑": "arrow.up", "↓": "arrow.down", "←": "arrow.left", "→": "arrow.right",
]
let config = NSImage.SymbolConfiguration(pointSize: size, weight: .bold)
let gap = size * 0.06

/** A run of text, or a key symbol drawn as a white SF Symbol (text attachments lose the symbol's weight). */
enum Piece { case text(NSAttributedString), symbol(NSImage, CGSize) }

func pieces(_ s: String) -> [Piece] {
  var out: [Piece] = [], run = ""
  func flush() { if !run.isEmpty { out.append(.text(NSAttributedString(string: run, attributes: attrs))); run = "" } }
  for ch in s {
    guard let name = symbols[ch], let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else {
      run.append(ch)
      continue
    }
    flush()
    // As tall as a capital; ⌃ is a small caret that sits high, like on the key.
    let h = font.capHeight * (ch == "⌃" ? 0.62 : 1.22)
    let white = NSImage(size: image.size, flipped: false) { r in
      image.draw(in: r)
      NSColor.white.set()
      r.fill(using: .sourceAtop)
      return true
    }
    out.append(.symbol(white, CGSize(width: image.size.width * h / image.size.height, height: h)))
  }
  flush()
  return out
}
func width(_ p: Piece) -> CGFloat {
  switch p {
  case .text(let t): return t.size().width
  case .symbol(_, let s): return s.width
  }
}

while let line = readLine() {
  let parts = line.split(separator: "\t", maxSplits: 1).map(String.init)
  guard parts.count == 2 else { continue }
  let row = pieces(parts[1])
  let content = row.map(width).reduce(0, +) + gap * CGFloat(max(0, row.count - 1))
  let h = ceil(size * 1.75), pad = ceil(size * 0.6), w = ceil(content) + 2 * pad
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(w), pixelsHigh: Int(h), bitsPerSample: 8, samplesPerPixel: 4,
                             hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  // Opaque enough to read over a dark terminal, with a faint edge so it doesn't melt into one.
  let shape = NSBezierPath(roundedRect: NSRect(x: 1, y: 1, width: w - 2, height: h - 2), xRadius: h * 0.32, yRadius: h * 0.32)
  NSColor(calibratedRed: 0.17, green: 0.16, blue: 0.16, alpha: 0.88).setFill()
  shape.fill()
  NSColor(white: 1, alpha: 0.16).setStroke()
  shape.lineWidth = max(1.5, size * 0.025)
  shape.stroke()
  // Center the capitals, not the line box, so badges with and without descenders sit the same.
  let baseline = (h - font.capHeight) / 2
  var x = pad
  for p in row {
    switch p {
    case .text(let t): t.draw(at: NSPoint(x: x, y: baseline + font.descender))
    case .symbol(let image, let s):
      let y = s.height < font.capHeight ? baseline + font.capHeight - s.height : baseline + (font.capHeight - s.height) / 2
      image.draw(in: NSRect(x: x, y: y, width: s.width, height: s.height))
    }
    x += width(p) + gap
  }
  NSGraphicsContext.restoreGraphicsState()
  try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: parts[0]))
  print(parts[0])
  fflush(stdout)
}
