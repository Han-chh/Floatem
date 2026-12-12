import AppKit
import OSLog
import WebKit

struct FloatingGuideDeliveryGate {
    private(set) var isNavigationReady = false
    private(set) var isFrontendReady = false

    var canDeliver: Bool {
        isNavigationReady && isFrontendReady
    }

    mutating func navigationDidStart() {
        isNavigationReady = false
        isFrontendReady = false
    }

    mutating func navigationDidFinish() {
        isNavigationReady = true
    }

    mutating func frontendDidBecomeReady() {
        isFrontendReady = true
    }
}

@MainActor
final class FloatingNoteWindowController: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private nonisolated static let diagnostics = Logger(subsystem: "com.floatem.floating", category: "Dock")
    private nonisolated static let lifecycle = Logger(subsystem: "com.floatem.floating", category: "Lifecycle")
    private static let interactiveInputPanelLevel = NSWindow.Level.floating
    private static let textCompositionPanelLevel = NSWindow.Level.normal

    /// When enabled (via `defaults write com.floatem.app DEBUG_FLOATING_LIFECYCLE -bool true`),
    /// lifecycle events are logged at info level so you can trace create/destroy/deinit through every drag cycle.
    ///
    /// Reads UserDefaults once at class-load time; the stored Bool is safe to read
    /// from any context, including the nonisolated deinit.
    private nonisolated static let debugLifecycle: Bool = {
        DebugFlags.isEnabled("DEBUG_FLOATING_LIFECYCLE")
    }()

    private static let bridgeName = "floatemFloatingHost"
    private static let floatingCardStateEventName = "floatem:floating-card-state"
    private static let floatingCardGuideEventName = "floatem:floating-card-guide"
    private static let floatingWindowThemeEventName = "floatem:floating-window-theme"
    private static let bridgeBootstrapScript = """
    (() => {
      // Suppress WebKit's default context menu but do not stop propagation, so
      // the frontend can later provide a Floatem-specific right-click menu.
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
      }, { capture: true });

      if (window.floatemFloatingHost) {
        return;
      }

      const send = (method, params = {}) => {
        const id = window.__floatemFloatingNextRequestId++;
        try {
          window.webkit.messageHandlers.floatemFloatingHost.postMessage({ id, method, params });
        } catch (_error) {
          // The native handler was removed (window is closing).
          // Resolve silently — rejecting would trigger unhandled
          // rejection handlers that re-enter send() and loop.
          return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
          window.__floatemFloatingPendingRequests.set(id, { resolve, reject });
          window.setTimeout(() => {
            if (!window.__floatemFloatingPendingRequests.has(id)) {
              return;
            }

            window.__floatemFloatingPendingRequests.delete(id);
            reject(new Error(`Floatem floating bridge request timed out: ${method}`));
          }, 8000);
        });
      };

      window.__floatemFloatingNextRequestId = 1;
      window.__floatemFloatingPendingRequests = new Map();
      window.__floatemFloatingReceive = (id, ok, result) => {
        const request = window.__floatemFloatingPendingRequests.get(id);
        if (!request) {
          return;
        }

        window.__floatemFloatingPendingRequests.delete(id);
        if (ok) {
          request.resolve(result);
          return;
        }

        request.reject(new Error(String(result || "Floatem floating bridge request failed.")));
      };

      window.floatemFloatingHost = {
        platform: "macos",
        getCapabilities() {
          return send("getCapabilities");
        },
        loadAllData() {
          return send("loadAllData");
        },
        saveNotes(cards) {
          return send("saveNotes", { cards });
        },
        saveTodos(todos) {
          return send("saveTodos", { todos });
        },
        saveSettings(settings) {
          return send("saveSettings", { settings });
        },
        readClipboardText() {
          return send("readClipboardText");
        },
        readClipboardRichText() {
          return send("readClipboardRichText");
        },
        writeClipboardText(text) {
          return send("writeClipboardText", { text: String(text ?? "") });
        },
        writeClipboardRichText(html, text) {
          return send("writeClipboardRichText", { html: String(html ?? ""), text: String(text ?? "") });
        },
        closeFloatingCard(card) {
          return send("closeFloatingCard", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        resizeFloatingCard(size) {
          return send("resizeFloatingCard", {
            width: Number(size?.width ?? 0),
            height: Number(size?.height ?? 0),
            anchor: String(size?.anchor ?? "top"),
            horizontalAnchor: String(size?.horizontalAnchor ?? "left"),
            allowBelowMinimum: Boolean(size?.allowBelowMinimum),
          });
        },
        getFloatingCardScreenPlacement() {
          return send("getFloatingCardScreenPlacement");
        },
        startFloatingCardDrag(card) {
          return send("startFloatingCardDrag", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        setFloatingCardDesktopPinned(card, pinned) {
          return send("setFloatingCardDesktopPinned", {
            kind: String(card?.kind ?? ""),
            id: String(card?.id ?? ""),
            pinned: Boolean(pinned),
          });
        },
        requestDesktopWidget(card) {
          return send("requestDesktopWidget", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        removeDesktopWidgetAssociation(card) {
          return send("removeDesktopWidgetAssociation", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        getDesktopWidgetState(card) {
          return send("getDesktopWidgetState", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        showWindow() { return Promise.resolve(); },
        hideWindow() { return Promise.resolve(); },
        toggleWindow() { return Promise.resolve(); },
        setAlwaysOnTop() { return Promise.resolve(); },
        showDragPreview() { return Promise.resolve(); },
        hideDragPreview() { return Promise.resolve(); },
        showFloatingCard() { return Promise.resolve(false); },
        openNotificationSettings() { return send("openNotificationSettings"); },
        checkNotificationPermission(options = {}) { return send("checkNotificationPermission", options); },
        sendNotification() { return Promise.resolve(); },
        showNotification() { return Promise.resolve(); },
        scheduleNotification() { return Promise.resolve(); },
        openTextColorPanel() { return Promise.resolve(); },
        pickScreenColor() { return send("pickScreenColor"); },
        testReminderNotification() { return Promise.resolve(); },
        getHotkeyRegistrationState() { return Promise.resolve({ shortcut: "", registration: "unsupported" }); },
        registerHotkey() { return Promise.resolve(); },
        registerGlobalShortcut() { return Promise.resolve(); },
        unregisterHotkey() { return Promise.resolve(); },
        setEditableInputActive(active) {
          send("setEditableInputActive", { active: Boolean(active) });
        },
        setTextCompositionActive(active) {
          send("setTextCompositionActive", { active: Boolean(active) });
        },
        openDevTools() { return Promise.resolve(); },
        quitApplication() { return send("quitApplication"); },
        reportFrontendReady() { return send("reportFrontendReady"); },
        reportFrontendError() {},
      };

      window.floatemHost = window.floatemFloatingHost;
      window.floatemNative = window.floatemFloatingHost;
    })();
    """
    private static let bridgeBootstrapUserScript = WKUserScript(
        source: bridgeBootstrapScript,
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
    )

    let cardKind: String
    let cardID: String
    var onClose: ((String, String) -> Void)?
    var onRequestDrag: ((String, String) -> Void)?
    var onSetDesktopPinned: ((String, String, Bool) throws -> [String: Any])?
    var onRequestDesktopWidget: ((String, String) throws -> [String: Any])?
    var onRemoveDesktopWidgetAssociation: ((String, String) throws -> Void)?
    var onGetDesktopWidgetState: ((String, String) throws -> [String: Any])?
    var onFrameChange: ((NSRect) -> Void)?
    var onMove: ((NSRect) -> Void)?
    var onLoadAllData: (() throws -> [String: Any])?
    var onSaveNotes: ((Any) throws -> Void)?
    var onSaveTodos: ((Any) throws -> Void)?
    var onSaveSettings: ((Any) throws -> Void)?
    var onReadClipboardText: (() -> String)?
    var onReadClipboardRichText: (() -> [String: Any])?
    var onWriteClipboardText: ((String) -> Void)?
    var onWriteClipboardRichText: ((String, String) -> Void)?
    var onPickScreenColor: (() async throws -> String?)?
    var onOpenNotificationSettings: (() throws -> Void)?
    var onCheckNotificationPermission: ((FloatemLanguage) async throws -> Bool)?

    private var panel: FloatingPanel?
    private let webView: WKWebView
    private var isReady = false
    private var isContentReady = false
    private var hasDispatchedPayload = false
    private var payloadRevision = 0
    private var isDragPreview = false
    private var isDragPreviewVisible = false
    private var shouldFocusOnPresentation = false
    private var inactiveOpacityWorkItem: DispatchWorkItem?
    private var isDimmed = false
    private var isDestroyed = false
    private var consecutiveWebContentTerminations = 0
    private var recoveryWorkItem: DispatchWorkItem?
    private var didRecordWebViewDestruction = false
    private var isEditableInputActive = false
    private var isTextCompositionActive = false
    private var minimumContentSize = NSSize(width: 1, height: 1)
    private var guideDeliveryGate = FloatingGuideDeliveryGate()
    private var pendingGuideState: [String: Any]?
    private var pendingTheme: String?
    private var pendingPayload: Any?
    private var pendingShowFrame: NSRect?
    private(set) var isDesktopPinned = false

    init(cardKind: String, cardID: String) {
        self.cardKind = cardKind
        self.cardID = cardID

        webView = FloatingWebViewResourcePool.shared.makeWebView(
            bootstrapScript: Self.bridgeBootstrapUserScript
        )
        panel = FloatingPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 260),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )

        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(applicationFocusChanged), name: NSApplication.didResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(applicationFocusChanged), name: NSApplication.didBecomeActiveNotification, object: nil)

        if Self.debugLifecycle {
            Self.lifecycle.info("createPanel(cardId=\(cardID, privacy: .public)) kind=\(cardKind, privacy: .public)")
        }

        webView.configuration.userContentController.add(self, name: Self.bridgeName)

        webView.navigationDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.wantsLayer = true
        webView.layer?.backgroundColor = NSColor.clear.cgColor
        webView.underPageBackgroundColor = .clear
        webView.setValue(false, forKey: "drawsBackground")

        let contentView = NSView()
        contentView.wantsLayer = true
        contentView.layer?.backgroundColor = NSColor.clear.cgColor
        contentView.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            webView.topAnchor.constraint(equalTo: contentView.topAnchor),
            webView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
        ])

        // Keep manual lifetime control. AppKit's implicit release-on-close
        // path can crash while cleaning up NSWindow transform animations for
        // rapidly docked borderless panels. We explicitly nil our strong
        // reference after close() so the panel can still deallocate once
        // teardown is complete.
        panel?.isReleasedWhenClosed = false
        panel?.backgroundColor = .clear
        panel?.isOpaque = false
        panel?.alphaValue = 0.001
        panel?.acceptsMouseMovedEvents = true
        panel?.hasShadow = false
        panel?.hidesOnDeactivate = false
        panel?.isFloatingPanel = true
        panel?.lifecycleCardID = cardID
        configurePanelForGlobalOverlay()
        panel?.collectionBehavior = MainWindowController.overlayCollectionBehavior
        panel?.delegate = self
        panel?.contentView = contentView
        applyCornerMask(to: contentView)

        if Self.debugLifecycle {
            Self.lifecycle.info("webView created(cardId=\(cardID, privacy: .public))")
        }

        loadFrontend()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        inactiveOpacityWorkItem?.cancel()
        recoveryWorkItem?.cancel()
        if !didRecordWebViewDestruction {
            FloatingWebViewResourcePool.shared.recordDestruction()
        }
        guard Self.debugLifecycle else {
            return
        }

        Self.lifecycle.info("deinit FloatingCardPanelController(cardId=\(self.cardID, privacy: .public)) controller=FloatingNoteWindowController")
    }

    func updatePayload(_ payload: Any) {
        pendingPayload = payload
        payloadRevision += 1
        hasDispatchedPayload = false
        applyPendingPayloadIfPossible()
    }

    func updateTheme(_ theme: String) {
        guard pendingTheme != theme else { return }
        pendingTheme = theme
        deliverThemeIfPossible()
    }

    private func deliverThemeIfPossible() {
        guard !isDestroyed, guideDeliveryGate.canDeliver, let pendingTheme,
              let json = jsonString(for: ["theme": pendingTheme])
        else { return }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.floatingWindowThemeEventName)', { detail: (\(json)).theme }));"
        )
    }

    func reloadFrontendForUserAction() {
        guard !isDestroyed else { return }

        recoveryWorkItem?.cancel()
        consecutiveWebContentTerminations = 0
        webView.reload()
    }

    func updateGuideState(_ guide: [String: Any]?) {
        pendingGuideState = guide
        guard guideDeliveryGate.canDeliver else {
            return
        }
        emitGuideState(guide)
    }

    var currentFrame: NSRect {
        panel?.frame ?? .zero
    }

    var usesDesktopCardPanel: Bool {
        panel is DesktopCardPanel
    }

    var currentPanelCollectionBehavior: NSWindow.CollectionBehavior {
        panel?.collectionBehavior ?? []
    }

    var currentPanelLevel: NSWindow.Level? {
        panel?.level
    }

    func focusWindow() {
        guard !isDestroyed, let panel else { return }
        panel.orderFrontRegardless()
        focusWebView()
    }

    func prepareDragPreview(payload: [String: Any], frame: NSRect) {
        guard !isDestroyed, let panel else { return }
        isDragPreview = true
        panel.ignoresMouseEvents = true
        minimumContentSize = frame.size
        positionWindow(frame)
        panel.alphaValue = 0.001
        // Keep WebKit rendering while the local drag overlay is still in the main window.
        panel.orderFrontRegardless()
        updatePayload(payload)
    }

    func moveDragPreview(frame: NSRect, visible: Bool) {
        guard isDragPreview, let panel else { return }
        positionWindow(frame)
        isDragPreviewVisible = visible
        let alpha: CGFloat = isContentReady && visible ? 1 : 0.001
        if panel.alphaValue != alpha {
            panel.alphaValue = alpha
        }
    }

    func commitDragPreview(frame: NSRect) {
        guard isDragPreview, let panel else { return }
        moveDragPreview(frame: frame, visible: true)
        isDragPreview = false
        panel.ignoresMouseEvents = false
        onFrameChange?(panel.frame)
        focusWindow()
    }

    func showWindow(frame: NSRect, updateMinimumSize: Bool = true) {
        guard !isDestroyed, let panel else { return }
        if updateMinimumSize {
            minimumContentSize = frame.size
        }
        positionWindow(frame)
        shouldFocusOnPresentation = true
        panel.alphaValue = isContentReady ? 1 : 0.001
        panel.orderFrontRegardless()
        if isContentReady {
            focusPresentedWindowIfNeeded()
        }
    }

    private func positionWindow(_ frame: NSRect) {
        pendingShowFrame = frame
        if let panel, panel.frame != frame {
            panel.setFrame(frame, display: true, animate: false)
        }
    }

    private func focusPresentedWindowIfNeeded() {
        guard shouldFocusOnPresentation else { return }
        shouldFocusOnPresentation = false
        if !isDesktopPinned {
            focusWebView()
        }
    }

    func closeWindow() {
        guard !isDestroyed else { return }
        isDestroyed = true
        inactiveOpacityWorkItem?.cancel()
        inactiveOpacityWorkItem = nil
        recoveryWorkItem?.cancel()

        if Self.debugLifecycle {
            Self.lifecycle.info("destroyPanelStart(cardId=\(self.cardID, privacy: .public))")
        }

        // 1. Break callbacks FIRST — they capture weak self but we nil
        //    them explicitly so no accidental re-entry during teardown.
        onMove = nil
        onClose = nil
        onRequestDrag = nil
        onSetDesktopPinned = nil
        onRequestDesktopWidget = nil
        onRemoveDesktopWidgetAssociation = nil
        onGetDesktopWidgetState = nil
        onFrameChange = nil
        onLoadAllData = nil
        onSaveNotes = nil
        onSaveTodos = nil
        onSaveSettings = nil
        onReadClipboardText = nil
        onReadClipboardRichText = nil
        onWriteClipboardText = nil
        onWriteClipboardRichText = nil
        onPickScreenColor = nil
        onOpenNotificationSettings = nil
        onCheckNotificationPermission = nil

        guard let panel else {
            pendingPayload = nil
            isReady = false
            return
        }

        // 2. Detach WebKit delegates, remove injected bridge hooks, and
        //    shut down the content process. stopLoading() alone does not
        //    terminate the WebContent process — loading a blank page after
        //    removing handlers forces the process to wind down, which
        //    prevents zombie processes from accumulating in the shared
        //    WKProcessPool and killing the main WebView with a Script error.
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.stopLoading()
        webView.configuration.userContentController.removeAllUserScripts()

        if Self.debugLifecycle {
            Self.lifecycle.info("webView stopLoading(cardId=\(self.cardID, privacy: .public))")
        }

        // 3. Remove the script message handler.  This breaks the retain
        //    cycle: WKUserContentController → self → webView.
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Self.bridgeName)

        if Self.debugLifecycle {
            Self.lifecycle.info("removeHandlers(cardId=\(self.cardID, privacy: .public))")
        }

        webView.loadHTMLString("<html><body></body></html>", baseURL: nil)
        if !didRecordWebViewDestruction {
            didRecordWebViewDestruction = true
            FloatingWebViewResourcePool.shared.recordDestruction()
        }

        // 4. Fully tear down the view hierarchy — remove the WebView
        //    from its superview before releasing the contentView.
        webView.removeFromSuperview()
        panel.contentViewController = nil
        panel.contentView = nil

        if Self.debugLifecycle {
            Self.lifecycle.info("contentView removed(cardId=\(self.cardID, privacy: .public))")
        }

        // 5. Close and order out the panel.  isReleasedWhenClosed remains
        //    false so the panel is not double-released — the controller
        //    keeps its strong reference and the panel deallocs when the
        //    controller deinits.
        panel.delegate = nil
        panel.orderOut(nil)
        panel.close()
        self.panel = nil

        if Self.debugLifecycle {
            Self.lifecycle.info("panel closed(cardId=\(self.cardID, privacy: .public))")
        }

        // 6. Clear remaining transient state.
        pendingPayload = nil
        isReady = false
        isEditableInputActive = false
        isTextCompositionActive = false
    }

    func startWindowDrag() -> NSEvent? {
        // NSPanel.performDrag(with:) does not work for borderless
        // NSPanels — it returns immediately with 0 move events.
        // Instead, implement a manual event-tracking loop that
        // reads mouse drag events and moves the panel frame.
        let initialMouse = NSEvent.mouseLocation
        guard !isDestroyed, NSEvent.pressedMouseButtons & 1 != 0, let panel else {
            return nil
        }

        focusWebView()
        let initialOrigin = panel.frame.origin
        let eventMask: NSEvent.EventTypeMask = [.leftMouseDragged, .leftMouseUp]

        Self.diagnostics.info("startWindowDrag manual tracking initialMouse=(\(Int(initialMouse.x)),\(Int(initialMouse.y))) initialOrigin=(\(Int(initialOrigin.x)),\(Int(initialOrigin.y)))")

        var mouseUpEvent: NSEvent?

        while !isDestroyed && panel.isVisible {
            guard let event = NSApp.nextEvent(
                matching: eventMask,
                until: Date(timeIntervalSinceNow: 0.05),
                inMode: .eventTracking,
                dequeue: true
            ) else {
                if NSEvent.pressedMouseButtons & 1 == 0 { break }
                continue
            }

            switch event.type {
            case .leftMouseUp:
                mouseUpEvent = event
                Self.diagnostics.info("startWindowDrag manual tracking ended on mouseUp")
                break
            case .leftMouseDragged:
                // Use current screen-space mouse position for delta.
                let currentMouse = NSEvent.mouseLocation
                let deltaX = currentMouse.x - initialMouse.x
                let deltaY = currentMouse.y - initialMouse.y
                let newOrigin = NSPoint(
                    x: initialOrigin.x + deltaX,
                    y: initialOrigin.y + deltaY
                )
                panel.setFrameOrigin(newOrigin)
            default:
                break
            }

            // Exit after processing the mouseUp case above.
            if mouseUpEvent != nil {
                break
            }
        }

        return mouseUpEvent
    }

    func restoreWebViewInputAfterDrag(mouseUpEvent: NSEvent?) {
        guard !isDestroyed else {
            return
        }

        // The manual drag loop consumes mouseUp before WKWebView sees it.
        // Make the floating panel/web view key again before replaying the
        // release so WebKit does not require a focus-only click before the
        // next pointerDown can start another drag.
        focusWebView()

        guard let panel else { return }
        // Deliver the consumed release to this panel now. Posting it at the
        // queue tail can put an old mouseUp behind the next mouseDown.
        if let release = NSEvent.mouseEvent(
            with: .leftMouseUp,
            location: panel.convertPoint(fromScreen: NSEvent.mouseLocation),
            modifierFlags: mouseUpEvent?.modifierFlags ?? [],
            timestamp: mouseUpEvent?.timestamp ?? ProcessInfo.processInfo.systemUptime,
            windowNumber: panel.windowNumber, context: nil,
            eventNumber: mouseUpEvent?.eventNumber ?? 0, clickCount: 1, pressure: 0
        ) {
            panel.sendEvent(release)
        }
        refreshPointerAppearance()
    }

    private func refreshPointerAppearance() {
        guard let panel, panel.isKeyWindow, panel.isVisible else { return }
        panel.invalidateCursorRects(for: webView)
        if let moved = NSEvent.mouseEvent(
            with: .mouseMoved,
            location: panel.convertPoint(fromScreen: NSEvent.mouseLocation),
            modifierFlags: NSEvent.modifierFlags,
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: panel.windowNumber, context: nil,
            eventNumber: 0, clickCount: 0, pressure: 0
        ) {
            panel.sendEvent(moved)
        }
    }

    private func setEditableInputActive(_ active: Bool) {
        isEditableInputActive = active

        if !active {
            isTextCompositionActive = false
        }

        updatePanelPresentationForCurrentInteraction()
    }

    private func setTextCompositionActive(_ active: Bool) {
        isTextCompositionActive = active

        if active {
            isEditableInputActive = true
        }

        updatePanelPresentationForCurrentInteraction()
    }

    private func resizeContent(
        width: CGFloat,
        height: CGFloat,
        anchor: String = "top",
        horizontalAnchor: String = "left",
        allowBelowMinimum: Bool = false
    ) {
        guard !isDestroyed, let panel, width > 0, height > 0 else {
            return
        }

        let nextWidth = allowBelowMinimum ? width.rounded(.up) : max(width.rounded(.up), minimumContentSize.width)
        let nextHeight = allowBelowMinimum ? height.rounded(.up) : max(height.rounded(.up), minimumContentSize.height)
        let currentFrame = panel.frame

        guard abs(currentFrame.width - nextWidth) >= 1 || abs(currentFrame.height - nextHeight) >= 1 else {
            return
        }

        let shouldPinBottom = anchor == "bottom"
        let shouldPinRight = horizontalAnchor == "right"
        var nextFrame = NSRect(
            x: shouldPinRight ? currentFrame.maxX - nextWidth : currentFrame.origin.x,
            y: shouldPinBottom ? currentFrame.origin.y : currentFrame.maxY - nextHeight,
            width: nextWidth,
            height: nextHeight
        )

        if isContentReady, !isDragPreview,
           let visibleFrame = (panel.screen ?? NSScreen.screens.first { $0.frame.intersects(currentFrame) })?.visibleFrame {
            let maxX = max(visibleFrame.minX, visibleFrame.maxX - nextWidth)
            nextFrame.origin.x = min(max(nextFrame.origin.x, visibleFrame.minX), maxX)
        }

        // Keep the card's vertical anchor fixed even when the dialog window
        // grows beyond the visible screen bounds.
        panel.setFrame(
            nextFrame,
            display: true
        )
        pendingShowFrame = nextFrame
        if !isDragPreview {
            panel.orderFrontRegardless()
        }
        onFrameChange?(nextFrame)
    }

    private func currentScreenPlacement() -> [String: Any]? {
        guard let panel else {
            return nil
        }

        let cardFrame = panel.frame
        let screen = panel.screen ?? NSScreen.screens.first { screen in
            screen.frame.intersects(cardFrame)
        }
        let availableFrame = screen?.visibleFrame ?? cardFrame

        return [
            "cardFrame": [
                "left": cardFrame.minX,
                "top": cardFrame.minY,
                "width": cardFrame.width,
                "height": cardFrame.height,
            ],
            "availableFrame": [
                "left": availableFrame.minX,
                "top": availableFrame.minY,
                "width": availableFrame.width,
                "height": availableFrame.height,
            ],
        ]
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard !isDestroyed else { return }
        isReady = false
        isContentReady = false
        hasDispatchedPayload = false
        payloadRevision += 1
        guideDeliveryGate.navigationDidStart()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !isDestroyed else { return }
        isReady = true
        guideDeliveryGate.navigationDidFinish()
        deliverThemeIfPossible()
        applyPendingPayloadIfPossible()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard !isDestroyed else { return }

        consecutiveWebContentTerminations += 1
        isReady = false
        isContentReady = false
        hasDispatchedPayload = false
        payloadRevision += 1
        guideDeliveryGate.navigationDidStart()
        panel?.alphaValue = 0.001
        Self.lifecycle.error("Floating WebView content process terminated. cardId=\(self.cardID, privacy: .public) consecutiveTerminations=\(self.consecutiveWebContentTerminations)")
        scheduleWebContentRecovery(reason: "content process termination")
    }

    func recoverAfterSystemWake() {
        guard !isDestroyed else { return }

        webView.evaluateJavaScript("document.readyState") { [weak self] result, error in
            guard let self, !self.isDestroyed else {
                return
            }

            let readyState = result as? String
            guard error != nil || readyState != "complete" else {
                return
            }

            Self.lifecycle.error("Floating WebView health check failed after system wake. cardId=\(self.cardID, privacy: .public) error=\(error?.localizedDescription ?? "unexpected ready state", privacy: .public)")
            self.scheduleWebContentRecovery(reason: "wake health check")
        }
    }

    private func focusWebView() {
        guard !isDestroyed, let panel, panel.isVisible else {
            return
        }

        NSApp.activate(ignoringOtherApps: true)
        panel.orderFrontRegardless()
        panel.makeKey()
        panel.makeFirstResponder(webView)
    }

    private func configurePanelForGlobalOverlay() {
        guard let panel else { return }
        panel.animationBehavior = .none
        panel.isFloatingPanel = true
        panel.collectionBehavior = MainWindowController.overlayCollectionBehavior
        panel.level = NSWindow.Level(
            rawValue: MainWindowController.overlayPanelLevel.rawValue + 1
        )
    }

    private func configurePanelForDesktop() {
        guard let panel else { return }
        panel.isFloatingPanel = false
        panel.collectionBehavior = MainWindowController.desktopCardCollectionBehavior
        panel.level = MainWindowController.desktopCardPanelLevel
        panel.hidesOnDeactivate = false
    }

    private func replacePanel(forDesktop desktopPinned: Bool) {
        guard let oldPanel = panel else { return }
        let alreadyUsesRequestedPanel =
            desktopPinned ? oldPanel is DesktopCardPanel : !(oldPanel is DesktopCardPanel)

        if alreadyUsesRequestedPanel {
            if desktopPinned {
                configurePanelForDesktop()
            } else {
                configurePanelForGlobalOverlay()
            }
            return
        }

        inactiveOpacityWorkItem?.cancel()
        inactiveOpacityWorkItem = nil
        isDimmed = false
        let frame = oldPanel.frame
        let wasVisible = oldPanel.isVisible
        let alphaValue = oldPanel.alphaValue
        let contentView = oldPanel.contentView
        oldPanel.contentView = nil

        let replacement: FloatingPanel
        if desktopPinned {
            replacement = DesktopCardPanel(
                contentRect: frame,
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
        } else {
            replacement = FloatingPanel(
                contentRect: frame,
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
        }

        replacement.isReleasedWhenClosed = false
        replacement.backgroundColor = .clear
        replacement.isOpaque = false
        replacement.alphaValue = alphaValue
        replacement.acceptsMouseMovedEvents = true
        replacement.hasShadow = false
        replacement.hidesOnDeactivate = false
        replacement.becomesKeyOnlyIfNeeded = desktopPinned
        replacement.lifecycleCardID = cardID
        replacement.delegate = self
        replacement.contentView = contentView
        replacement.setFrame(frame, display: true)
        if let contentView {
            applyCornerMask(to: contentView)
        }

        panel = replacement
        if desktopPinned {
            configurePanelForDesktop()
        } else {
            configurePanelForGlobalOverlay()
        }

        oldPanel.delegate = nil
        oldPanel.orderOut(nil)
        oldPanel.close()

        if wasVisible {
            replacement.orderFrontRegardless()
            updateFocusOpacity()
        }
    }

    func setDesktopPinned(_ pinned: Bool) {
        guard !isDestroyed, isDesktopPinned != pinned else { return }
        isDesktopPinned = pinned
        replacePanel(forDesktop: pinned)
        guard let panel else { return }

        if isContentReady {
            panel.alphaValue = 1
            panel.orderFrontRegardless()
        }
        if !pinned && isContentReady {
            panel.makeKey()
            panel.makeFirstResponder(webView)

            // Changing from the desktop-icon level to an overlay level is
            // committed asynchronously by WindowServer. Reassert the same
            // floating panel after that commit so it cannot fall behind the
            // main Floatem panel or disappear from the current desktop.
            DispatchQueue.main.async { [weak self, weak panel] in
                guard
                    let self,
                    let panel,
                    !self.isDestroyed,
                    !self.isDesktopPinned,
                    self.panel === panel
                else {
                    return
                }
                self.configurePanelForGlobalOverlay()
                panel.alphaValue = 1
                panel.orderFrontRegardless()
                panel.makeKey()
                panel.makeFirstResponder(self.webView)
            }
        }
    }

    private func configurePanelForInteractiveInput() {
        panel?.level = Self.interactiveInputPanelLevel
    }

    private func configurePanelForTextComposition() {
        panel?.level = Self.textCompositionPanelLevel
    }

    private func updatePanelPresentationForCurrentInteraction() {
        guard let panel, panel.isVisible else {
            return
        }

        if isDesktopPinned {
            configurePanelForDesktop()
            panel.orderFrontRegardless()
            return
        }

        if isTextCompositionActive {
            configurePanelForTextComposition()
            panel.orderFrontRegardless()
            return
        }

        if isEditableInputActive {
            configurePanelForInteractiveInput()
            panel.orderFrontRegardless()
            return
        }

        configurePanelForGlobalOverlay()
        panel.orderFrontRegardless()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard
            !isDestroyed,
            message.name == Self.bridgeName,
            let body = message.body as? [String: Any],
            let method = body["method"] as? String
        else {
            return
        }

        let params = body["params"] as? [String: Any] ?? [:]
        let requestID = body["id"] as? Int ?? 0

        switch method {
        case "reportFrontendReady":
            if consecutiveWebContentTerminations > 0 {
                Self.lifecycle.notice("Floating WebView recovered. cardId=\(self.cardID, privacy: .public) consecutiveTerminations=\(self.consecutiveWebContentTerminations)")
                consecutiveWebContentTerminations = 0
            }
            guideDeliveryGate.frontendDidBecomeReady()
            deliverThemeIfPossible()
            // React reports readiness only after both floating-card listeners
            // are installed. Replaying here makes initial window creation,
            // reloads, desktop pinning, and launch-at-login dialogs consume
            // the same durable guide session instead of a best-effort event.
            applyPendingPayloadIfPossible()
            if guideDeliveryGate.canDeliver {
                emitGuideState(pendingGuideState)
            }
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "closeFloatingCard":
            let kind = params["kind"] as? String ?? cardKind
            let requestedCardID = params["id"] as? String ?? cardID
            onClose?(kind, requestedCardID)
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "startFloatingCardDrag":
            let kind = params["kind"] as? String ?? cardKind
            let requestedCardID = params["id"] as? String ?? cardID
            Self.diagnostics.info("WKScriptMessage startFloatingCardDrag kind=\(kind, privacy: .public) id=\(requestedCardID, privacy: .public) onRequestDrag=\(self.onRequestDrag != nil)")
            onRequestDrag?(kind, requestedCardID)
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "setFloatingCardDesktopPinned":
            let kind = params["kind"] as? String ?? cardKind
            let requestedCardID = params["id"] as? String ?? cardID
            let pinned = params["pinned"] as? Bool ?? false
            do {
                let result = try onSetDesktopPinned?(kind, requestedCardID, pinned) ?? [:]
                resolveBridgeRequest(id: requestID, ok: true, result: result)
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "requestDesktopWidget":
            do {
                resolveBridgeRequest(id: requestID, ok: true, result: try onRequestDesktopWidget?(cardKind, cardID) ?? [:])
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "removeDesktopWidgetAssociation":
            do {
                try onRemoveDesktopWidgetAssociation?(cardKind, cardID)
                resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "getDesktopWidgetState":
            do {
                resolveBridgeRequest(id: requestID, ok: true, result: try onGetDesktopWidgetState?(cardKind, cardID) ?? [:])
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "quitApplication":
            NSApp.terminate(nil)
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "getCapabilities":
            resolveBridgeRequest(id: requestID, ok: true, result: floatingCapabilities())
        case "loadAllData":
            do {
                resolveBridgeRequest(id: requestID, ok: true, result: try onLoadAllData?() ?? [:])
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "saveNotes":
            do {
                if !isDragPreview {
                    try onSaveNotes?(params["cards"] ?? [])
                }
                resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "saveTodos":
            do {
                if !isDragPreview {
                    try onSaveTodos?(params["todos"] ?? [])
                }
                resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "saveSettings":
            do {
                if !isDragPreview {
                    try onSaveSettings?(params["settings"] ?? [:])
                }
                resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "readClipboardText":
            resolveBridgeRequest(id: requestID, ok: true, result: onReadClipboardText?() ?? "")
        case "readClipboardRichText":
            resolveBridgeRequest(id: requestID, ok: true, result: onReadClipboardRichText?() ?? ["html": "", "text": ""])
        case "writeClipboardText":
            onWriteClipboardText?(params["text"] as? String ?? "")
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "writeClipboardRichText":
            onWriteClipboardRichText?(params["html"] as? String ?? "", params["text"] as? String ?? "")
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "pickScreenColor":
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                do {
                    if let colorHex = try await self.onPickScreenColor?() {
                        self.resolveBridgeRequest(id: requestID, ok: true, result: ["sRGBHex": colorHex])
                    } else {
                        self.resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
                    }
                } catch {
                    self.resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
                }
            }
        case "openNotificationSettings":
            do {
                try onOpenNotificationSettings?()
                resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            } catch {
                resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
            }
        case "checkNotificationPermission":
            let language = FloatemLanguage(storedValue: params["language"])
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                do {
                    let allowed = try await self.onCheckNotificationPermission?(language) ?? false
                    self.resolveBridgeRequest(id: requestID, ok: true, result: ["allowed": allowed])
                } catch {
                    self.resolveBridgeRequest(id: requestID, ok: false, result: error.localizedDescription)
                }
            }
        case "resizeFloatingCard":
            let width = params["width"] as? Double ?? 0
            let height = params["height"] as? Double ?? 0
            resizeContent(
                width: CGFloat(width),
                height: CGFloat(height),
                anchor: params["anchor"] as? String ?? "top",
                horizontalAnchor: params["horizontalAnchor"] as? String ?? "left",
                allowBelowMinimum: params["allowBelowMinimum"] as? Bool ?? false
            )
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "getFloatingCardScreenPlacement":
            resolveBridgeRequest(id: requestID, ok: true, result: currentScreenPlacement() ?? NSNull())
        case "setEditableInputActive":
            setEditableInputActive(params["active"] as? Bool ?? false)
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        case "setTextCompositionActive":
            setTextCompositionActive(params["active"] as? Bool ?? false)
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
        default:
            resolveBridgeRequest(id: requestID, ok: true, result: NSNull())
            break
        }
    }

    func windowDidBecomeKey(_ notification: Notification) {
        if !isDestroyed, !isDragPreview, let panel {
            panel.makeFirstResponder(webView)
            refreshPointerAppearance()
        }
        updateFocusOpacity()
    }

    func windowDidResignKey(_ notification: Notification) {
        updateFocusOpacity()
    }

    @objc private func applicationFocusChanged(_ notification: Notification) {
        updateFocusOpacity()
    }

    private func updateFocusOpacity() {
        guard !isDestroyed, !isDragPreview, isContentReady, let panel, panel.isVisible else { return }
        if panel.isKeyWindow && NSApp.isActive {
            inactiveOpacityWorkItem?.cancel()
            inactiveOpacityWorkItem = nil
            isDimmed = false
            animateOpacity(1, duration: 0.18)
        } else if inactiveOpacityWorkItem == nil && !isDimmed {
            let work = DispatchWorkItem { [weak self, weak panel] in
                guard let self, let panel, !self.isDestroyed, self.panel === panel,
                      !self.isDragPreview, panel.isVisible,
                      !(panel.isKeyWindow && NSApp.isActive) else { return }
                self.inactiveOpacityWorkItem = nil
                self.isDimmed = true
                self.animateOpacity(0.65, duration: 0.8)
            }
            inactiveOpacityWorkItem = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
        }
    }

    private func animateOpacity(_ alpha: CGFloat, duration: TimeInterval) {
        guard let panel else { return }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = duration
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            panel.animator().alphaValue = alpha
        }
    }

    func windowDidMove(_ notification: Notification) {
        guard let panel else {
            return
        }

        let f = panel.frame
        Self.diagnostics.info("windowDidMove frame=(\(Int(f.origin.x)),\(Int(f.origin.y)),\(Int(f.size.width))x\(Int(f.size.height))) onMove=\(self.onMove != nil)")
        onMove?(panel.frame)
        onFrameChange?(panel.frame)
    }

    private func loadFrontend() {
        guard let indexURL = Bundle.main.url(forResource: "floating", withExtension: "html", subdirectory: "web") else {
            return
        }

        webView.loadFileURL(indexURL, allowingReadAccessTo: indexURL.deletingLastPathComponent())
    }

    private func scheduleWebContentRecovery(reason: String) {
        recoveryWorkItem?.cancel()

        let attempt = max(consecutiveWebContentTerminations, 1)
        let delay = min(0.5 * pow(2, Double(attempt - 1)), 5)
        Self.lifecycle.notice("Scheduling floating WebView recovery. cardId=\(self.cardID, privacy: .public) attempt=\(attempt) delay=\(delay, format: .fixed(precision: 1))s reason=\(reason, privacy: .public)")

        let workItem = DispatchWorkItem { [weak self] in
            guard let self, !self.isDestroyed else {
                return
            }

            self.webView.reload()
        }
        recoveryWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: workItem)
    }

    private func applyPendingPayloadIfPossible() {
        guard
            !isDestroyed,
            isReady,
            guideDeliveryGate.canDeliver,
            !hasDispatchedPayload,
            let payload = pendingPayload,
            let json = jsonString(for: payload)
        else {
            return
        }

        hasDispatchedPayload = true
        let revision = payloadRevision
        webView.callAsyncJavaScript(
            """
            window.__FLOATEM_FLOATING_CARD_STATE__ = \(json);
            window.dispatchEvent(new CustomEvent('\(Self.floatingCardStateEventName)', { detail: \(json) }));
            const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await afterPaint();
            if (!document.querySelector('[data-floating-card-ready]')) {
              await new Promise((resolve) => {
                const observer = new MutationObserver(() => {
                  if (!document.querySelector('[data-floating-card-ready]')) return;
                  observer.disconnect();
                  resolve();
                });
                observer.observe(document.body, { subtree: true, attributes: true, childList: true });
              });
            }
            await document.fonts.ready;
            await afterPaint();
            return true;
            """,
            arguments: [:],
            in: nil,
            in: .page,
            completionHandler: { [weak self] result in
                guard let self, !self.isDestroyed, revision == self.payloadRevision, case .success = result else { return }
                self.isContentReady = true
                if self.guideDeliveryGate.canDeliver {
                    self.emitGuideState(self.pendingGuideState)
                }
                guard let panel = self.panel, self.pendingShowFrame != nil else { return }
                panel.alphaValue = !self.isDragPreview || self.isDragPreviewVisible ? (self.isDimmed ? 0.65 : 1) : 0.001
                self.focusPresentedWindowIfNeeded()
                self.updateFocusOpacity()
            }
        )
    }

    private func emitGuideState(_ guide: [String: Any]?) {
        let payload: Any = guide ?? NSNull()
        guard let json = jsonString(for: payload) else {
            return
        }
        let cleanupScript = guide == nil
            ? """
              requestAnimationFrame(() => {
                document.querySelectorAll('[data-floating-guide-overlay], [data-floating-guide-highlight]')
                  .forEach((node) => node.remove());
              });
              """
            : ""
        webView.evaluateJavaScript(
            """
            window.__FLOATEM_FLOATING_CARD_GUIDE__ = \(json);
            window.dispatchEvent(new CustomEvent('\(Self.floatingCardGuideEventName)', { detail: \(json) }));
            \(cleanupScript)
            """
        )
    }

    private func applyCornerMask(to contentView: NSView) {
        let radius: CGFloat = cardKind == "todo" ? 18 : 28

        [contentView.layer, webView.layer].forEach { layer in
            layer?.cornerRadius = radius
            layer?.cornerCurve = .continuous
            layer?.masksToBounds = true
        }
    }

    private func jsonString(for value: Any) -> String? {
        let canSerializeFragment = value is String || value is NSNumber || value is NSNull
        guard canSerializeFragment || JSONSerialization.isValidJSONObject(value) else {
            return nil
        }

        guard
            let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .sortedKeys]),
            let json = String(data: data, encoding: .utf8)
        else {
            return nil
        }

        return json
    }

    private func resolveBridgeRequest(id: Int, ok: Bool, result: Any) {
        guard !isDestroyed, id > 0, let json = jsonString(for: result) else {
            return
        }

        webView.evaluateJavaScript(
            "window.__floatemFloatingReceive?.(\(id), \(ok ? "true" : "false"), \(json));"
        )
    }

    private func floatingCapabilities() -> [String: Any] {
        [
            "platform": "macos",
            "runtime": "AppKit WKWebView floating",
            "capabilities": [
                "window.show": false,
                "window.hide": false,
                "window.toggle": false,
                "window.alwaysOnTop": true,
                "window.dragPreview": false,
                "window.floatingCards": true,
                "notifications.send": false,
                "notifications.schedule": false,
                "notifications.openSettings": false,
                "shortcuts.global": false,
                "settings.persist": true,
                "clipboard.read": true,
                "clipboard.write": true,
                "devtools.open": false,
                "app.quit": false,
            ],
        ]
    }
}
