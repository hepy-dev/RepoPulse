import AppKit
import Foundation

guard CommandLine.arguments.count >= 2 else {
  fputs("Usage: generate-icon.swift <output-iconset-dir>\n", stderr)
  exit(1)
}

let outputDir = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

let specs: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024),
]

func renderIcon(size: Int) -> Data? {
  let s = CGFloat(size)
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else { return nil }

  NSGraphicsContext.saveGraphicsState()
  guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
  NSGraphicsContext.current = ctx
  let cg = ctx.cgContext

  // macOS standard icon inset (~9.7% margin) & continuous rounded rect
  let inset = s * 0.095
  let cardRect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
  let radius = cardRect.width * 0.225
  let cardPath = CGPath(roundedRect: cardRect, cornerWidth: radius, cornerHeight: radius, transform: nil)

  cg.saveGState()
  cg.addPath(cardPath)
  cg.clip()

  // Deep neutral slate canvas
  let colors = [
    CGColor(red: 0.14, green: 0.15, blue: 0.17, alpha: 1.0),
    CGColor(red: 0.09, green: 0.10, blue: 0.12, alpha: 1.0),
  ] as CFArray
  if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
    cg.drawLinearGradient(
      grad,
      start: CGPoint(x: s / 2, y: cardRect.maxY),
      end: CGPoint(x: s / 2, y: cardRect.minY),
      options: []
    )
  }
  cg.restoreGState()

  // Subtle inner rim highlight
  cg.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.12))
  cg.setLineWidth(max(1, s * 0.012))
  cg.addPath(cardPath)
  cg.strokePath()

  // Minimalist pulse line
  let strokeW = max(1.4, s * 0.056)
  cg.setLineWidth(strokeW)
  cg.setLineCap(.round)
  cg.setLineJoin(.round)
  cg.setStrokeColor(CGColor(red: 0.94, green: 0.95, blue: 0.96, alpha: 0.96))

  let pts: [(CGFloat, CGFloat)] = [
    (0.24, 0.50),
    (0.36, 0.50),
    (0.43, 0.67),
    (0.53, 0.31),
    (0.61, 0.55),
    (0.68, 0.50),
    (0.76, 0.50),
  ]
  cg.beginPath()
  for (idx, p) in pts.enumerated() {
    let pt = CGPoint(x: s * p.0, y: s * p.1)
    if idx == 0 { cg.move(to: pt) } else { cg.addLine(to: pt) }
  }
  cg.strokePath()

  // Quiet emerald health checkpoint dot at top-right of pulse
  let dotR = max(1.2, s * 0.044)
  let dotCenter = CGPoint(x: s * 0.75, y: s * 0.68)
  cg.setFillColor(CGColor(red: 0.34, green: 0.78, blue: 0.56, alpha: 1.0))
  cg.fillEllipse(in: CGRect(x: dotCenter.x - dotR, y: dotCenter.y - dotR, width: dotR * 2, height: dotR * 2))

  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])
}

for (filename, px) in specs {
  guard let data = renderIcon(size: px) else {
    fputs("Failed to render \(filename)\n", stderr)
    exit(1)
  }
  try data.write(to: outputDir.appendingPathComponent(filename))
}
