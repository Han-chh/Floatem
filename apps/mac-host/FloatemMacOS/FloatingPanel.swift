import AppKit
import OSLog

#if FLOATEM_DEBUG_ISOLATED
final class DebugBadge: NSView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard let context = NSGraphicsContext.current?.cgContext else { return }

        context.saveGState()
        context.translateBy(x: bounds.width - 26, y: bounds.height - 26)
        context.rotate(by: -.pi / 4)
        let ribbon = CGRect(x: -150, y: -10, width: 300, height: 20)
        context.setShadow(offset: CGSize(width: 0, height: -2), blur: 3, color: NSColor.black.withAlphaComponent(0.25).cgColor)
        context.setFillColor(NSColor(calibratedRed: 0.72, green: 0.17, blue: 0.13, alpha: 1).cgColor)
        context.fill(ribbon)
        context.setShadow(offset: .zero, blur: 0, color: nil)

        let text = NSAttributedString(string: "DEBUG", attributes: [
            .font: NSFont.systemFont(ofSize: 10, weight: .heavy),
            .foregroundColor: NSColor.white,
            .kern: 1.0,
        ])
        let size = text.size()
        text.draw(at: NSPoint(x: -size.width / 2, y: -size.height / 2))
        context.restoreGState()
    }
}
#endif

@MainActor
class FloatingPanel: NSPanel {
    private nonisolated static let lifecycle = Logger(subsystem: "com.floatem.floating", category: "Lifecycle")
    private nonisolated static let debugLifecycle: Bool = {
        DebugFlags.isEnabled("DEBUG_FLOATING_LIFECYCLE")
    }()

    var lifecycleCardID: String?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if event.type == .keyDown, modifiers == .command, let key = event.charactersIgnoringModifiers?.lowercased() {
            let action: Selector?
            switch key {
            case "r": action = NSSelectorFromString("reloadApplicationInterface:")
            case "q": action = NSSelectorFromString("quitApplication:")
            default: action = nil
            }
            if let action, NSApp.sendAction(action, to: NSApp.delegate, from: self) {
                return true
            }
        }
        return super.performKeyEquivalent(with: event)
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown || event.type == .rightMouseDown {
            NSApp.activate(ignoringOtherApps: true)
            if !isKeyWindow {
                makeKey()
            }
        }
        super.sendEvent(event)
    }

    deinit {
        guard Self.debugLifecycle, let lifecycleCardID else {
            return
        }

        Self.lifecycle.info("deinit FloatingCardPanel(cardId=\(lifecycleCardID, privacy: .public))")
    }
}

/// A dedicated native carrier for cards that the user has placed on the desktop.
/// Keeping this as a distinct NSPanel instance makes desktop placement a real
/// window-mode transition instead of only changing the overlay panel's level.
@MainActor
final class DesktopCardPanel: FloatingPanel {}
