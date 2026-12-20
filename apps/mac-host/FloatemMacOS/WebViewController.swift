import AppKit
import OSLog
import WebKit


@MainActor
final class WebViewController: NSViewController, WKNavigationDelegate, WKUIDelegate {
    private static let bridgeName = "floatemHost"
    private static let panelWillOpenEventName = "floatem:panel-will-open"
    private static let shortcutInvokedEventName = "floatem:shortcut-invoked"
    private static let hotkeyRegistrationStateEventName = "floatem:hotkey-registration-state"
    private static let textColorPanelChangeEventName = "floatem:text-color-panel-change"
    private static let textColorPanelCloseEventName = "floatem:text-color-panel-close"
    private static let notesUpdatedEventName = "floatem:notes-updated"
    private static let todosUpdatedEventName = "floatem:todos-updated"
    private static let floatingCardsStateEventName = "floatem:floating-cards-state"
    private static let floatingDockZoneEnterEventName = "floatem:floating-dock-zone-enter"
    private static let floatingDockZoneLeaveEventName = "floatem:floating-dock-zone-leave"
    private nonisolated static let debugPipeline: Bool = {
        DebugFlags.isEnabled("DEBUG_FLOATING_PIPELINE")
    }()
    private static let frontendBootstrapProbeScript = """
    (() => {
      const root = document.getElementById("root");
      const html = document.documentElement;
      const bodyText = document.body?.innerText?.trim() ?? "";
      const rootText = root?.innerText?.trim() ?? "";

      return {
        bodyTextLength: bodyText.length,
        frontendState: html?.dataset.floatemFrontendState ?? "",
        hasBridge: typeof window.floatemHost === "object" && typeof window.floatemHost.loadAllData === "function",
        hasReceiver: typeof window.__floatemNativeReceive === "function",
        readyState: document.readyState,
        rootChildCount: root?.childElementCount ?? 0,
        rootTextLength: rootText.length,
      };
    })();
    """

    weak var bridgeDelegate: FloatemNativeBridgeHandling?

    private let webView: WKWebView
    private var currentLanguage: FloatemLanguage
    private let containerView = NSView()
    private let loadingOverlay = NSView()
    private let loadingTitleLabel = NSTextField(labelWithString: "Loading Floatem...")
    private let loadingDetailLabel = NSTextField(labelWithString: "Preparing the local app interface.")
    private let loadingQuitButton = NSButton(title: "Quit Floatem", target: nil, action: nil)
    private let scriptMessageProxy = ScriptMessageProxy()
    private let logger = Logger(subsystem: "com.floatem.app", category: "WebView")
    private let pipelineLogger = Logger(subsystem: "com.floatem.app", category: "Pipeline")
    private static let maximumRecoveryDelay: TimeInterval = 5
    private var consecutiveWebContentTerminations = 0
    private var recoveryWorkItem: DispatchWorkItem?
    private var frontendProbeAttemptsRemaining = 0
    private var languageObserver: NSObjectProtocol?

    private var localization: FloatemLocalization {
        currentLanguage.localization
    }

    init(storage: AppStorage, bridgeDelegate: FloatemNativeBridgeHandling?) {
        self.bridgeDelegate = bridgeDelegate
        self.currentLanguage = (try? storage.currentLanguage()) ?? .simplifiedChinese

        let userContentController = WKUserContentController()
        let configuration = WKWebViewConfiguration()
        configuration.userContentController = userContentController
        configuration.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = WKWebView(frame: .zero, configuration: configuration)

        super.init(nibName: nil, bundle: nil)

        #if FLOATEM_DEBUG_ISOLATED
        userContentController.addUserScript(
            WKUserScript(source: "window.__FLOATEM_DEBUG_BUILD__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        #endif

        scriptMessageProxy.owner = self
        installLanguageObserver()
        userContentController.add(scriptMessageProxy, name: Self.bridgeName)
        userContentController.addUserScript(
            WKUserScript(
                source: Self.bridgeBootstrapScript,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )

        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.underPageBackgroundColor = .clear
        webView.setValue(false, forKey: "drawsBackground")
        webView.allowsMagnification = false

        loadFrontend()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        nil
    }

    deinit {
        recoveryWorkItem?.cancel()
        if let languageObserver {
            NotificationCenter.default.removeObserver(languageObserver)
        }
    }

    override func loadView() {
        containerView.wantsLayer = true
        containerView.layer?.backgroundColor = Self.hostBackgroundColor.cgColor

        containerView.addSubview(webView)
        configureLoadingOverlay()
        containerView.addSubview(loadingOverlay)

        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
            webView.topAnchor.constraint(equalTo: containerView.topAnchor),
            webView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor),
            loadingOverlay.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
            loadingOverlay.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
            loadingOverlay.topAnchor.constraint(equalTo: containerView.topAnchor),
            loadingOverlay.bottomAnchor.constraint(equalTo: containerView.bottomAnchor),
        ])

        view = containerView
    }

    func setHostBackgroundColor(_ color: NSColor) {
        containerView.layer?.backgroundColor = color.cgColor
        loadingOverlay.layer?.backgroundColor = color.cgColor
    }

    func emitPanelPosition(_ point: CGPoint) {
        let payload: [String: Any] = [
            "x": Int(point.x.rounded()),
            "y": Int(point.y.rounded()),
        ]

        guard let json = jsonString(for: payload) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('floatem:panel-position', { detail: \(json) }));"
        )
    }

    func emitPanelWillOpen() {
        webView.evaluateJavaScript(
            "window.dispatchEvent(new Event('\(Self.panelWillOpenEventName)'));"
        )
    }

    func emitShortcutInvoked(_ shortcut: String) {
        guard let json = jsonString(for: ["shortcut": shortcut]) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.shortcutInvokedEventName)', { detail: \(json) }));"
        )
    }

    func emitHotkeyRegistrationState(_ state: [String: Any]) {
        guard let json = jsonString(for: state) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.hotkeyRegistrationStateEventName)', { detail: \(json) }));"
        )
    }

    func emitTextColorPanelChange(requestID: String, colorHex: String) {
        let payload: [String: Any] = [
            "color": colorHex,
            "requestId": requestID
        ]

        guard let json = jsonString(for: payload) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.textColorPanelChangeEventName)', { detail: \(json) }));"
        )
    }

    func emitTextColorPanelClose(requestID: String) {
        let payload: [String: Any] = [
            "requestId": requestID
        ]

        guard let json = jsonString(for: payload) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.textColorPanelCloseEventName)', { detail: \(json) }));"
        )
    }

    func emitTodosUpdated(_ todos: Any) {
        guard let json = jsonString(for: todos) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.todosUpdatedEventName)', { detail: \(json) }));"
        )
    }

    func emitNotesUpdated(_ notes: Any) {
        guard let json = jsonString(for: notes) else {
            return
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.notesUpdatedEventName)', { detail: \(json) }));"
        )
    }

    func emitFloatingCardGuideCompletion(kind: String, id: String, phase: String) {
        let detail = ["kind": kind, "id": id, "phase": phase]
        guard let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('floatem:floating-card-guide-completed', { detail: \(json) }));"
        )
    }

    func emitFloatingCardsState(
        noteIDs: [String],
        pinnedNoteIDs: [String] = [],
        pinnedTodoIDs: [String] = [],
        todoIDs: [String]
    ) {
        let payload: [String: Any] = [
            "noteIds": noteIDs,
            "pinnedNoteIds": pinnedNoteIDs,
            "pinnedTodoIds": pinnedTodoIDs,
            "todoIds": todoIDs,
        ]

        guard let json = jsonString(for: payload) else {
            return
        }

        if Self.debugPipeline {
            pipelineLogger.info("emitFloatingCardsState JS payload=\(json, privacy: .public)")
        }

        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.floatingCardsStateEventName)', { detail: \(json) }));"
        )
    }

    func emitFloatingDockZoneEnter(kind: String, cardID: String, source: String, screenPoint: CGPoint) {
        var payload: [String: Any] = [
            "kind": kind,
            "id": cardID,
            "source": source,
        ]

        if let clientPoint = clientPoint(forScreenPoint: screenPoint) {
            payload["clientX"] = Double(clientPoint.x)
            payload["clientY"] = Double(clientPoint.y)
        }

        guard let json = jsonString(for: payload) else {
            logger.error("[FLT:DOCK] emitFloatingDockZoneEnter FAILED: json serialization")
            return
        }

        logger.info("[FLT:DOCK] emitFloatingDockZoneEnter JS payload=\(json, privacy: .public)")
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.floatingDockZoneEnterEventName)', { detail: \(json) }));",
            completionHandler: { result, error in
                if let error {
                    self.logger.error("[FLT:DOCK] emitFloatingDockZoneEnter JS FAILED: \(error.localizedDescription, privacy: .public)")
                } else {
                    self.logger.info("[FLT:DOCK] emitFloatingDockZoneEnter JS OK result=\(String(describing: result), privacy: .public)")
                }
            }
        )
    }

    func emitFloatingDockZoneLeave(kind: String, cardID: String) {
        let payload: [String: Any] = [
            "kind": kind,
            "id": cardID,
        ]

        guard let json = jsonString(for: payload) else {
            logger.error("[FLT:DOCK] emitFloatingDockZoneLeave FAILED: json serialization")
            return
        }

        logger.info("[FLT:DOCK] emitFloatingDockZoneLeave JS payload=\(json, privacy: .public)")
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('\(Self.floatingDockZoneLeaveEventName)', { detail: \(json) }));",
            completionHandler: { result, error in
                if let error {
                    self.logger.error("[FLT:DOCK] emitFloatingDockZoneLeave JS FAILED: \(error.localizedDescription, privacy: .public)")
                } else {
                    self.logger.info("[FLT:DOCK] emitFloatingDockZoneLeave JS OK result=\(String(describing: result), privacy: .public)")
                }
            }
        )
    }

    private func clientPoint(forScreenPoint screenPoint: CGPoint) -> CGPoint? {
        guard let window = webView.window else {
            return nil
        }

        let windowPoint = window.convertPoint(fromScreen: screenPoint)
        return webView.convert(windowPoint, from: nil)
    }

    private func loadFrontend() {
        guard let indexURL = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") else {
            logger.error("Missing bundled frontend assets in Floatem.app/Contents/Resources/web.")
            showLoadingOverlay(
                title: localization.missingInterfaceTitle,
                detail: localization.missingInterfaceDetail
            )
            webView.loadHTMLString(Self.missingBundleHTML(for: currentLanguage), baseURL: nil)
            return
        }

        logger.info("Loading bundled frontend from \(indexURL.path, privacy: .public)")
        showLoadingOverlay(
            title: localization.loadingTitle,
            detail: localization.loadingDetail
        )
        webView.loadFileURL(indexURL, allowingReadAccessTo: indexURL.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        logger.info("Started provisional WebView navigation. url=\(webView.url?.absoluteString ?? "nil", privacy: .public)")
    }

    func reloadFrontendForUserAction() {
        recoveryWorkItem?.cancel()
        consecutiveWebContentTerminations = 0
        logger.notice("Reloading WebView from the status menu.")
        webView.reload()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url, shouldOpenExternally(url) else {
            decisionHandler(.allow)
            return
        }

        openExternally(url)
        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url, shouldOpenExternally(url) else {
            return nil
        }

        openExternally(url)
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        logger.info("Finished WebView navigation. url=\(webView.url?.absoluteString ?? "nil", privacy: .public)")
        beginFrontendProbe()
    }

    private func shouldOpenExternally(_ url: URL) -> Bool {
        switch url.scheme?.lowercased() {
        case "http", "https":
            true
        default:
            false
        }
    }

    private func openExternally(_ url: URL) {
        guard NSWorkspace.shared.open(url) else {
            logger.error("Unable to open external URL in the default browser. url=\(url.absoluteString, privacy: .public)")
            return
        }

        logger.info("Opened external URL in the default browser. url=\(url.absoluteString, privacy: .public)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleNavigationFailure(error, stage: "committed")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleNavigationFailure(error, stage: "provisional")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        consecutiveWebContentTerminations += 1
        logger.error("WebView content process terminated. consecutiveTerminations=\(self.consecutiveWebContentTerminations)")
        scheduleWebContentRecovery(reason: "content process termination")
    }

    /// A Mac can discard the WebContent process while sleeping without
    /// terminating this AppKit host. Verify that the page is still reachable
    /// after wake; the normal delegate callback remains the primary signal.
    func recoverAfterSystemWake() {
        logger.notice("Checking WebView health after system wake.")
        webView.evaluateJavaScript("document.readyState") { [weak self] result, error in
            guard let self else {
                return
            }

            let readyState = result as? String
            guard error != nil || readyState != "complete" else {
                self.logger.info("WebView health check passed after system wake.")
                return
            }

            self.logger.error("WebView health check failed after system wake. error=\(error?.localizedDescription ?? "unexpected ready state", privacy: .public)")
            self.scheduleWebContentRecovery(reason: "wake health check")
        }
    }

    func handle(message: WKScriptMessage) {
        guard
            let body = message.body as? [String: Any],
            let method = body["method"] as? String
        else {
            return
        }

        let id = body["id"] as? Int
        let params = body["params"] as? [String: Any] ?? [:]

        switch method {
        case "frontendReady":
            logger.info("Frontend reported that the initial UI is ready.")
            if consecutiveWebContentTerminations > 0 {
                logger.notice("WebView recovered after \(self.consecutiveWebContentTerminations) consecutive terminations.")
                consecutiveWebContentTerminations = 0
            }
            if let state = bridgeDelegate?.currentHotKeyRegistrationState() {
                emitHotkeyRegistrationState(state)
            }
            let floatingCardState = bridgeDelegate?.currentFloatingCardState() ?? [:]
            emitFloatingCardsState(
                noteIDs: floatingCardState["note"] ?? [],
                pinnedNoteIDs: floatingCardState["pinnedNote"] ?? [],
                pinnedTodoIDs: floatingCardState["pinnedTodo"] ?? [],
                todoIDs: floatingCardState["todo"] ?? []
            )
            hideLoadingOverlay()
            return
        case "setEditableInputActive":
            guard let active = params["active"] as? Bool else {
                logger.error("Bridge method 'setEditableInputActive' was missing a Boolean active flag.")
                return
            }

            bridgeDelegate?.setEditableInputActiveFromBridge(active)
            return
        case "setTextCompositionActive":
            guard let active = params["active"] as? Bool else {
                logger.error("Bridge method 'setTextCompositionActive' was missing a Boolean active flag.")
                return
            }

            bridgeDelegate?.setTextCompositionActiveFromBridge(active)
            return
        case "setWindowTheme":
            guard let theme = params["theme"] as? String else {
                logger.error("Bridge method 'setWindowTheme' was missing a theme name.")
                return
            }

            bridgeDelegate?.setWindowThemeFromBridge(theme)
            return
        case "reportFrontendError":
            let source = params["source"] as? String ?? "unknown"
            let message = params["message"] as? String ?? "Unknown frontend error."
            logger.error("Frontend reported an error from \(source, privacy: .public): \(message, privacy: .public)")
            showLoadingOverlay(
                title: localization.finishLoadingTitle,
                detail: message
            )
            return
        case "reportFrontendDebug":
            guard Self.debugPipeline else {
                return
            }

            let source = params["source"] as? String ?? "unknown"
            let message = params["message"] as? String ?? "Unknown frontend debug event."
            pipelineLogger.info("Frontend debug from \(source, privacy: .public): \(message, privacy: .public)")
            return
        default:
            logger.debug("Received bridge request from WebView. method=\(method, privacy: .public)")
            break
        }

        guard let id else {
            logger.error("Bridge method '\(method, privacy: .public)' was missing a request id.")
            return
        }

        if method == "checkNotificationPermission" {
            let language = FloatemLanguage(storedValue: params["language"])

            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                do {
                    let allowed = try await self.bridgeDelegate?.checkNotificationPermission(language: language) ?? false
                    self.sendResponse(id: id, ok: true, payload: ["allowed": allowed])
                } catch {
                    let errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                    self.sendResponse(id: id, ok: false, payload: errorMessage)
                }
            }
            return
        }

        if method == "testReminderNotification" {
            let soundEnabled = params["soundEnabled"] as? Bool ?? true
            let language = FloatemLanguage(storedValue: params["language"])

            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                do {
                    try await self.bridgeDelegate?.testReminderNotification(soundEnabled: soundEnabled, language: language)
                    self.sendResponse(id: id, ok: true, payload: NSNull())
                } catch {
                    let errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                    self.sendResponse(id: id, ok: false, payload: errorMessage)
                }
            }
            return
        }

        if method == "pickScreenColor" {
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                do {
                    if let colorHex = try await self.bridgeDelegate?.pickScreenColor() {
                        self.sendResponse(id: id, ok: true, payload: ["sRGBHex": colorHex])
                    } else {
                        self.sendResponse(id: id, ok: true, payload: NSNull())
                    }
                } catch {
                    let errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                    self.sendResponse(id: id, ok: false, payload: errorMessage)
                }
            }
            return
        }

        do {
            let result: Any

            switch method {
            case "getCapabilities":
                result = [
                    "platform": "macos",
                    "runtime": "appkit-wkwebview",
                    "capabilities": [
                        "window.show": true,
                        "window.hide": true,
                        "window.toggle": true,
                        "window.minimize": true,
                        "window.maximize": true,
                        "window.close": true,
                        "window.drag": true,
                        "window.alwaysOnTop": true,
                        "window.dragPreview": true,
                        "window.floatingCards": true,
                        "notifications.send": true,
                        "notifications.schedule": true,
                        "notifications.openSettings": true,
                        "shortcuts.global": true,
                        "settings.persist": true,
                        "clipboard.read": true,
                        "clipboard.write": true,
                        "devtools.open": true,
                        "app.quit": true,
                    ],
                    "limitations": [],
                ]
            case "loadAllData":
                result = try bridgeDelegate?.loadAllData() ?? [:]
            case "getSystemLanguage":
                result = FloatemLanguage.systemPreferred.rawValue
            case "getSystemLanguageInfo":
                result = [
                    "locale": Locale.preferredLanguages.first ?? "",
                    "recommendedLanguage": FloatemLanguage.systemPreferred.rawValue,
                ]
            case "getHotkeyRegistrationState":
                result = bridgeDelegate?.currentHotKeyRegistrationState() ?? [:]
            case "getLaunchAtLoginStatus":
                result = bridgeDelegate?.currentLaunchAtLoginStatus() ?? ["enabled": false]
            case "getBackgroundActivityStatus":
                result = bridgeDelegate?.currentBackgroundActivityStatus() ?? ["status": "unknown", "enabled": false, "activationEpoch": 0]
            case "saveNotes":
                guard let cards = params["cards"] else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected notes data from JavaScript.")
                }
                try bridgeDelegate?.saveNotes(cards)
                result = NSNull()
            case "saveTodos":
                guard let todos = params["todos"] else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected todos data from JavaScript.")
                }
                try bridgeDelegate?.saveTodos(todos)
                result = NSNull()
            case "saveSettings":
                guard let settings = params["settings"] else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected settings data from JavaScript.")
                }
                try bridgeDelegate?.saveSettings(settings)
                result = NSNull()
            case "openNotificationSettings":
                try bridgeDelegate?.openNotificationSettings()
                result = NSNull()
            case "openBackgroundActivitySettings":
                try bridgeDelegate?.openBackgroundActivitySettings()
                result = NSNull()
            case "openTextColorPanel":
                guard let requestID = params["requestId"] as? String, !requestID.isEmpty else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a text color panel request id from JavaScript.")
                }
                let colorHex = params["color"] as? String
                try bridgeDelegate?.openTextColorPanel(requestID: requestID, colorHex: colorHex)
                result = NSNull()
            case "registerHotkey", "registerGlobalShortcut":
                guard let shortcut = params["shortcut"] as? String else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a shortcut string from JavaScript.")
                }
                try bridgeDelegate?.registerHotKey(shortcut: shortcut)
                result = NSNull()
            case "unregisterHotkey":
                try bridgeDelegate?.registerHotKey(shortcut: GlobalHotKeyManager.defaultShortcut)
                result = NSNull()
            case "readClipboardText":
                result = bridgeDelegate?.readClipboardText() ?? ""
            case "readClipboardRichText":
                result = bridgeDelegate?.readClipboardRichText() ?? ["html": "", "text": ""]
            case "showWindow":
                bridgeDelegate?.showMainWindowFromBridge()
                result = NSNull()
            case "hideWindow", "hidePanelWindow":
                bridgeDelegate?.hideMainWindowFromBridge()
                result = NSNull()
            case "reloadApplication":
                bridgeDelegate?.reloadApplicationFromBridge()
                result = NSNull()
            case "toggleWindow":
                bridgeDelegate?.toggleMainWindowFromBridge()
                result = NSNull()
            case "minimizeWindow":
                bridgeDelegate?.minimizeMainWindowFromBridge()
                result = NSNull()
            case "maximizeWindow":
                bridgeDelegate?.maximizeMainWindowFromBridge()
                result = NSNull()
            case "closeWindow":
                bridgeDelegate?.closeMainWindowFromBridge()
                result = NSNull()
            case "setAlwaysOnTop":
                bridgeDelegate?.setAlwaysOnTopFromBridge(params["enabled"] as? Bool ?? true)
                result = NSNull()
            case "showDragPreview":
                guard let payload = params["payload"] else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a drag preview payload from JavaScript.")
                }
                try bridgeDelegate?.showDragPreviewFromBridge(payload)
                result = NSNull()
            case "hideDragPreview":
                bridgeDelegate?.hideDragPreviewFromBridge()
                result = NSNull()
            case "showFloatingCard":
                guard let payload = params["payload"] else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a floating card payload from JavaScript.")
                }
                result = try bridgeDelegate?.showFloatingCardFromBridge(payload) ?? false
            case "closeFloatingCard":
                guard
                    let kind = params["kind"] as? String, !kind.isEmpty,
                    let cardID = params["id"] as? String, !cardID.isEmpty
                else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a floating card reference from JavaScript.")
                }
                bridgeDelegate?.closeFloatingCardFromBridge(kind: kind, id: cardID)
                result = NSNull()
            case "startFloatingCardDrag":
                guard
                    let kind = params["kind"] as? String, !kind.isEmpty,
                    let cardID = params["id"] as? String, !cardID.isEmpty
                else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a floating card reference from JavaScript.")
                }
                try bridgeDelegate?.startFloatingCardDragFromBridge(kind: kind, id: cardID)
                result = NSNull()
            case "setFloatingCardDesktopPinned":
                guard
                    let kind = params["kind"] as? String, !kind.isEmpty,
                    let cardID = params["id"] as? String, !cardID.isEmpty
                else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a floating card reference from JavaScript.")
                }
                result = try bridgeDelegate?.setFloatingCardDesktopPinnedFromBridge(
                    kind: kind,
                    id: cardID,
                    pinned: params["pinned"] as? Bool ?? false
                ) ?? [:]
            case "setFloatingCardGuide":
                guard
                    let kind = params["kind"] as? String, !kind.isEmpty,
                    let cardID = params["id"] as? String, !cardID.isEmpty
                else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a floating card reference for its guide.")
                }
                bridgeDelegate?.setFloatingCardGuideFromBridge(
                    kind: kind,
                    id: cardID,
                    guide: params["guide"] as? [String: Any]
                )
                result = NSNull()
            case "clearFloatingCardGuides":
                bridgeDelegate?.clearFloatingCardGuidesFromBridge()
                result = NSNull()
            case "requestDesktopWidget":
                guard let kind = params["kind"] as? String, let cardID = params["id"] as? String else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a Widget entity reference.")
                }
                result = try bridgeDelegate?.requestDesktopWidgetFromBridge(kind: kind, id: cardID) ?? [:]
            case "removeDesktopWidgetAssociation":
                guard let kind = params["kind"] as? String, let cardID = params["id"] as? String else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a Widget entity reference.")
                }
                try bridgeDelegate?.removeDesktopWidgetAssociationFromBridge(kind: kind, id: cardID)
                result = NSNull()
            case "getDesktopWidgetState":
                guard let kind = params["kind"] as? String, let cardID = params["id"] as? String else {
                    throw FloatemBridgeError.invalidParameters("Floatem expected a Widget entity reference.")
                }
                result = try bridgeDelegate?.getDesktopWidgetStateFromBridge(kind: kind, id: cardID) ?? [:]
            case "quitApplication":
                bridgeDelegate?.quitApplicationFromBridge()
                result = NSNull()
            case "startWindowDrag":
                try bridgeDelegate?.startWindowDragFromBridge()
                result = NSNull()
            case "writeClipboardText":
                let text = params["text"] as? String ?? ""
                bridgeDelegate?.writeClipboardText(text)
                result = NSNull()
            case "writeClipboardRichText":
                let html = params["html"] as? String ?? ""
                let text = params["text"] as? String ?? ""
                bridgeDelegate?.writeClipboardRichText(html, plainText: text)
                result = NSNull()
            case "sendNotification", "showNotification", "scheduleNotification":
                let notificationID = params["id"] as? String
                let title = params["title"] as? String ?? "Floatem"
                let body = params["body"] as? String ?? ""
                let soundEnabled = params["soundEnabled"] as? Bool ?? true
                let scheduledAt = (params["scheduledAt"] as? Double ?? (params["scheduledAt"] as? Int).map(Double.init))
                    .map { Date(timeIntervalSince1970: $0 / 1000) }

                Task { @MainActor [weak self] in
                    guard let self else {
                        return
                    }

                    do {
                        if method == "scheduleNotification" {
                            try await self.bridgeDelegate?.scheduleNotification(
                                id: notificationID,
                                title: title,
                                body: body,
                                scheduledAt: scheduledAt,
                                soundEnabled: soundEnabled
                            )
                        } else {
                            try await self.bridgeDelegate?.sendNotification(
                                id: notificationID,
                                title: title,
                                body: body,
                                soundEnabled: soundEnabled
                            )
                        }

                        self.sendResponse(id: id, ok: true, payload: NSNull())
                    } catch {
                        let errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                        self.sendResponse(id: id, ok: false, payload: errorMessage)
                    }
                }
                return
            case "openDevTools":
                if #available(macOS 13.3, *) {
                    webView.isInspectable = true
                }
                result = NSNull()
            default:
                throw FloatemBridgeError.invalidParameters("Floatem does not support the native bridge method '\(method)'.")
            }

            sendResponse(id: id, ok: true, payload: result)
        } catch {
            let errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            sendResponse(id: id, ok: false, payload: errorMessage)
        }
    }

    private func sendResponse(id: Int, ok: Bool, payload: Any) {
        let jsonPayload: [String: Any] = ok
            ? ["id": id, "ok": true, "result": payload]
            : ["id": id, "ok": false, "error": payload]

        guard let json = jsonString(for: jsonPayload) else {
            return
        }

        webView.evaluateJavaScript("window.__floatemNativeReceive(\(json));")
    }

    private func jsonString(for value: Any) -> String? {
        guard JSONSerialization.isValidJSONObject(value) else {
            return nil
        }

        guard
            let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
            let json = String(data: data, encoding: .utf8)
        else {
            return nil
        }

        return json
    }

    private func configureLoadingOverlay() {
        loadingOverlay.translatesAutoresizingMaskIntoConstraints = false
        loadingOverlay.wantsLayer = true
        loadingOverlay.layer?.backgroundColor = Self.hostBackgroundColor.cgColor

        loadingTitleLabel.stringValue = localization.loadingTitle
        loadingTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        loadingTitleLabel.textColor = NSColor(calibratedRed: 0.12, green: 0.10, blue: 0.08, alpha: 1)
        loadingTitleLabel.font = .systemFont(ofSize: 18, weight: .semibold)
        loadingTitleLabel.alignment = .center

        loadingDetailLabel.stringValue = localization.loadingDetail
        loadingDetailLabel.translatesAutoresizingMaskIntoConstraints = false
        loadingDetailLabel.textColor = NSColor(calibratedRed: 0.38, green: 0.34, blue: 0.30, alpha: 1)
        loadingDetailLabel.font = .systemFont(ofSize: 13, weight: .medium)
        loadingDetailLabel.alignment = .center
        loadingDetailLabel.maximumNumberOfLines = 2
        loadingDetailLabel.lineBreakMode = .byWordWrapping

        loadingOverlay.addSubview(loadingTitleLabel)
        loadingOverlay.addSubview(loadingDetailLabel)
        loadingOverlay.addSubview(loadingQuitButton)

        loadingQuitButton.translatesAutoresizingMaskIntoConstraints = false
        loadingQuitButton.title = "Quit Floatem"
        loadingQuitButton.bezelStyle = .regularSquare
        loadingQuitButton.isBordered = false
        loadingQuitButton.controlSize = .regular
        loadingQuitButton.font = .systemFont(ofSize: 13, weight: .semibold)
        loadingQuitButton.target = NSApp
        loadingQuitButton.action = #selector(NSApplication.terminate(_:))
        loadingQuitButton.isHidden = true
        loadingQuitButton.wantsLayer = true
        loadingQuitButton.layer?.cornerRadius = 10
        loadingQuitButton.layer?.masksToBounds = true
        loadingQuitButton.layer?.backgroundColor = NSColor(calibratedRed: 0.86, green: 0.20, blue: 0.18, alpha: 1).cgColor
        let title = NSAttributedString(
            string: "Quit Floatem",
            attributes: [.foregroundColor: NSColor.white, .font: NSFont.systemFont(ofSize: 13, weight: .semibold)]
        )
        loadingQuitButton.attributedTitle = title
        loadingQuitButton.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        loadingQuitButton.setContentHuggingPriority(.defaultHigh, for: .vertical)

        NSLayoutConstraint.activate([
            loadingTitleLabel.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            loadingTitleLabel.centerYAnchor.constraint(equalTo: loadingOverlay.centerYAnchor, constant: -12),
            loadingTitleLabel.leadingAnchor.constraint(greaterThanOrEqualTo: loadingOverlay.leadingAnchor, constant: 32),
            loadingTitleLabel.trailingAnchor.constraint(lessThanOrEqualTo: loadingOverlay.trailingAnchor, constant: -32),
            loadingDetailLabel.topAnchor.constraint(equalTo: loadingTitleLabel.bottomAnchor, constant: 10),
            loadingDetailLabel.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            loadingDetailLabel.leadingAnchor.constraint(greaterThanOrEqualTo: loadingOverlay.leadingAnchor, constant: 32),
            loadingDetailLabel.trailingAnchor.constraint(lessThanOrEqualTo: loadingOverlay.trailingAnchor, constant: -32),
            loadingQuitButton.topAnchor.constraint(equalTo: loadingDetailLabel.bottomAnchor, constant: 20),
            loadingQuitButton.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            loadingQuitButton.widthAnchor.constraint(equalToConstant: 180),
            loadingQuitButton.heightAnchor.constraint(equalToConstant: 36),
        ])
    }

    private func showLoadingOverlay(title: String, detail: String) {
        loadingTitleLabel.stringValue = title
        loadingDetailLabel.stringValue = detail
        // Show quit button when this is an error/crash message, not during normal loading.
        loadingQuitButton.isHidden = false
        loadingOverlay.alphaValue = 1
        loadingOverlay.isHidden = false
    }

    private func hideLoadingOverlay() {
        guard !loadingOverlay.isHidden else {
            return
        }

        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.18
            loadingOverlay.animator().alphaValue = 0
        } completionHandler: {
            self.loadingOverlay.isHidden = true
            self.loadingOverlay.alphaValue = 1
        }
    }

    private func handleNavigationFailure(_ error: Error, stage: String) {
        let nsError = error as NSError
        logger.error(
            "WebView navigation failed during \(stage, privacy: .public). code=\(nsError.code) domain=\(nsError.domain, privacy: .public) description=\(nsError.localizedDescription, privacy: .public)"
        )
        showLoadingOverlay(
            title: localization.loadWindowContentTitle,
            detail: nsError.localizedDescription
        )
    }

    private func scheduleWebContentRecovery(reason: String) {
        recoveryWorkItem?.cancel()

        let attempt = max(consecutiveWebContentTerminations, 1)
        let delay = min(0.5 * pow(2, Double(attempt - 1)), Self.maximumRecoveryDelay)
        showLoadingOverlay(
            title: localization.reconnectingTitle,
            detail: localization.reconnectingDetail
        )
        logger.notice("Scheduling WebView recovery. attempt=\(attempt) delay=\(delay, format: .fixed(precision: 1))s reason=\(reason, privacy: .public)")

        let workItem = DispatchWorkItem { [weak self] in
            guard let self else {
                return
            }

            self.logger.notice("Reloading WebView for recovery. attempt=\(attempt)")
            self.webView.reload()
        }
        recoveryWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: workItem)
    }

    private func beginFrontendProbe() {
        frontendProbeAttemptsRemaining = 20
        probeFrontendReadiness()
    }

    private func probeFrontendReadiness() {
        guard frontendProbeAttemptsRemaining > 0 else {
            logger.error("Frontend probe timed out before the page reported readiness.")
            showLoadingOverlay(
                title: localization.slowStartupTitle,
                detail: localization.slowStartupDetail
            )
            return
        }

        frontendProbeAttemptsRemaining -= 1

        webView.evaluateJavaScript(Self.frontendBootstrapProbeScript) { [weak self] result, error in
            guard let self else {
                return
            }

            if let error {
                self.logger.error("Frontend probe JavaScript failed. error=\(error.localizedDescription, privacy: .public)")
                self.scheduleFrontendProbeRetry()
                return
            }

            guard let payload = result as? [String: Any] else {
                self.logger.error("Frontend probe returned an unexpected payload type.")
                self.scheduleFrontendProbeRetry()
                return
            }

            let frontendState = payload["frontendState"] as? String ?? ""
            let rootChildCount = payload["rootChildCount"] as? Int ?? 0
            let rootTextLength = payload["rootTextLength"] as? Int ?? 0
            let bodyTextLength = payload["bodyTextLength"] as? Int ?? 0
            let hasBridge = payload["hasBridge"] as? Bool ?? false
            let hasReceiver = payload["hasReceiver"] as? Bool ?? false
            let readyState = payload["readyState"] as? String ?? "unknown"

            self.logger.info(
                "Frontend probe. state=\(frontendState, privacy: .public) readyState=\(readyState, privacy: .public) rootChildren=\(rootChildCount) rootTextLength=\(rootTextLength) bodyTextLength=\(bodyTextLength) hasBridge=\(hasBridge) hasReceiver=\(hasReceiver)"
            )

            if frontendState == "ready" || rootChildCount > 0 || rootTextLength > 0 || bodyTextLength > 0 {
                self.hideLoadingOverlay()
                return
            }

            self.scheduleFrontendProbeRetry()
        }
    }

    private func scheduleFrontendProbeRetry() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            self?.probeFrontendReadiness()
        }
    }

    private func installLanguageObserver() {
        languageObserver = NotificationCenter.default.addObserver(
            forName: .floatemLanguageDidChange,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }

                self.currentLanguage = FloatemLanguage(storedValue: notification.userInfo?["language"])
            }
        }
    }

    private static let hostBackgroundColor = NSColor(
        calibratedRed: 247 / 255,
        green: 242 / 255,
        blue: 232 / 255,
        alpha: 0.98
    )

    private static let bridgeBootstrapScript: String = {
        let debugPipelineLiteral = DebugFlags.isEnabled("DEBUG_FLOATING_PIPELINE") ? "true" : "false"

        return """
    (() => {
      // Keep the native WebKit context menu out of Floatem. This prevents
      // browser actions such as Reload and Inspect Element while allowing the
      // frontend to handle the same event for a future app-specific menu.
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
      }, { capture: true });

      if (window.floatemHost) {
        return;
      }

      const FLOATEM_DEBUG_PIPELINE = \(debugPipelineLiteral);

      const inflight = new Map();
      let nextId = 1;
      let lastBridgeAction = "none";
      let lastHostEvent = "none";

      const sendWithoutReply = (method, params = {}) => {
        lastBridgeAction = `${method}:${safeStringify(params)}`;
        try {
          window.webkit.messageHandlers.floatemHost.postMessage({ method, params });
        } catch (error) {
          console.error("Floatem failed to post a bridge message without reply.", error);
        }
      };

      const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = nextId++;
        lastBridgeAction = `${method}:${safeStringify(params)}`;
        inflight.set(id, { resolve, reject });
        window.webkit.messageHandlers.floatemHost.postMessage({ id, method, params });
      });

      window.floatemHost = {
        platform: "macos",
        getCapabilities() {
          return send("getCapabilities");
        },
        loadAllData() {
          return send("loadAllData");
        },
        getSystemLanguage() {
          return send("getSystemLanguage");
        },
        getSystemLanguageInfo() {
          return send("getSystemLanguageInfo");
        },
        getLaunchAtLoginStatus() {
          return send("getLaunchAtLoginStatus");
        },
        getBackgroundActivityStatus() {
          return send("getBackgroundActivityStatus");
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
        openNotificationSettings() {
          return send("openNotificationSettings");
        },
        openBackgroundActivitySettings() {
          return send("openBackgroundActivitySettings");
        },
        checkNotificationPermission(options = {}) {
          return send("checkNotificationPermission", options);
        },
        sendNotification(request = {}) {
          return send("sendNotification", request);
        },
        showNotification(request = {}) {
          return send("showNotification", request);
        },
        scheduleNotification(request = {}) {
          return send("scheduleNotification", request);
        },
        openTextColorPanel(options = {}) {
          return send("openTextColorPanel", options);
        },
        pickScreenColor() {
          return send("pickScreenColor");
        },
        testReminderNotification(options = {}) {
          return send("testReminderNotification", options);
        },
        getHotkeyRegistrationState() {
          return send("getHotkeyRegistrationState");
        },
        readClipboardText() {
          return send("readClipboardText");
        },
        readClipboardRichText() {
          return send("readClipboardRichText");
        },
        registerHotkey(shortcut) {
          const normalized = typeof shortcut === "object" && shortcut ? shortcut.shortcut : shortcut;
          return send("registerHotkey", { shortcut: String(normalized ?? "") });
        },
        registerGlobalShortcut(shortcut) {
          const normalized = typeof shortcut === "object" && shortcut ? shortcut.shortcut : shortcut;
          return send("registerGlobalShortcut", { shortcut: String(normalized ?? "") });
        },
        unregisterHotkey() {
          return send("unregisterHotkey");
        },
        showWindow() {
          return send("showWindow");
        },
        hideWindow() {
          return send("hideWindow");
        },
        toggleWindow() {
          return send("toggleWindow");
        },
        reloadApplication() {
          return send("reloadApplication");
        },
        minimizeWindow() {
          return send("minimizeWindow");
        },
        maximizeWindow() {
          return send("maximizeWindow");
        },
        closeWindow() {
          return send("closeWindow");
        },
        setAlwaysOnTop(enabled) {
          return send("setAlwaysOnTop", { enabled: Boolean(enabled) });
        },
        showDragPreview(payload) {
          return send("showDragPreview", { payload });
        },
        hideDragPreview() {
          return send("hideDragPreview");
        },
        showFloatingCard(payload) {
          return send("showFloatingCard", { payload });
        },
        closeFloatingCard(card) {
          return send("closeFloatingCard", { kind: String(card?.kind ?? ""), id: String(card?.id ?? "") });
        },
        resizeFloatingCard() {
          return Promise.resolve();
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
        setFloatingCardGuide(card, guide) {
          return send("setFloatingCardGuide", {
            kind: String(card?.kind ?? ""),
            id: String(card?.id ?? ""),
            guide: guide ?? null,
          });
        },
        clearFloatingCardGuides() {
          return send("clearFloatingCardGuides");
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
        hidePanelWindow() {
          return send("hideWindow");
        },
        quitApplication() {
          return send("quitApplication");
        },
        startWindowDrag() {
          return send("startWindowDrag");
        },
        writeClipboardText(text) {
          return send("writeClipboardText", { text: String(text ?? "") });
        },
        writeClipboardRichText(html, text) {
          return send("writeClipboardRichText", { html: String(html ?? ""), text: String(text ?? "") });
        },
        openDevTools() {
          return send("openDevTools");
        },
        reportFrontendReady() {
          sendWithoutReply("frontendReady");
        },
        setEditableInputActive(active) {
          sendWithoutReply("setEditableInputActive", { active: Boolean(active) });
        },
        setTextCompositionActive(active) {
          sendWithoutReply("setTextCompositionActive", { active: Boolean(active) });
        },
        setWindowTheme(theme) {
          sendWithoutReply("setWindowTheme", { theme: String(theme ?? "classic") });
        },
        reportFrontendError(message, source = "javascript") {
          sendWithoutReply("reportFrontendError", { message, source });
        },
        reportFrontendDebug(message, source = "javascript.debug") {
          sendWithoutReply("reportFrontendDebug", { message, source });
        },
      };

      window.floatemNative = window.floatemHost;

      const describeActiveElement = () => {
        const element = document.activeElement;
        if (!(element instanceof HTMLElement)) {
          return "none";
        }

        const idPart = element.id ? `#${element.id}` : "";
        const classPart = typeof element.className === "string" && element.className.trim().length > 0
          ? `.${element.className.trim().split(/\\s+/).slice(0, 3).join(".")}`
          : "";
        const roleValue = element.getAttribute("role");
        const rolePart = roleValue ? `[role=${roleValue}]` : "";
        return `${element.tagName.toLowerCase()}${idPart}${classPart}${rolePart}`;
      };

      const safeStringify = (value) => {
        try {
          const stringValue = JSON.stringify(value);
          if (!stringValue) {
            return String(value);
          }

          return stringValue.length > 600 ? `${stringValue.slice(0, 600)}...` : stringValue;
        } catch {
          return String(value);
        }
      };

      const emitDebug = (source, message) => {
        if (!FLOATEM_DEBUG_PIPELINE) {
          return;
        }

        window.floatemHost.reportFrontendDebug(String(message), source);
      };

      if (FLOATEM_DEBUG_PIPELINE) {
        emitDebug("bootstrap", `url=${location.href} readyState=${document.readyState} visibility=${document.visibilityState} active=${describeActiveElement()}`);

        window.addEventListener("floatem:floating-cards-state", (event) => {
          emitDebug("event.floatingCardsState", `detail=${safeStringify(event.detail)} active=${describeActiveElement()} visibility=${document.visibilityState}`);
        });

        window.addEventListener("floatem:floating-dock-zone-enter", (event) => {
          emitDebug("event.floatingDockZoneEnter", `detail=${safeStringify(event.detail)} active=${describeActiveElement()} visibility=${document.visibilityState}`);
        });

        window.addEventListener("floatem:floating-dock-zone-leave", (event) => {
          emitDebug("event.floatingDockZoneLeave", `detail=${safeStringify(event.detail)} active=${describeActiveElement()} visibility=${document.visibilityState}`);
        });

        window.addEventListener("focus", () => {
          emitDebug("window.focus", `readyState=${document.readyState} visibility=${document.visibilityState} active=${describeActiveElement()}`);
        }, true);

        window.addEventListener("blur", () => {
          emitDebug("window.blur", `readyState=${document.readyState} visibility=${document.visibilityState} active=${describeActiveElement()}`);
        }, true);

        document.addEventListener("visibilitychange", () => {
          emitDebug("document.visibilitychange", `visibility=${document.visibilityState} readyState=${document.readyState} active=${describeActiveElement()}`);
        });
      }

      window.addEventListener("floatem:floating-cards-state", (event) => {
        lastHostEvent = `floating-cards-state:${safeStringify(event.detail)}`;
      });

      window.addEventListener("floatem:floating-dock-zone-enter", (event) => {
        lastHostEvent = `floating-dock-zone-enter:${safeStringify(event.detail)}`;
      });

      window.addEventListener("floatem:floating-dock-zone-leave", (event) => {
        lastHostEvent = `floating-dock-zone-leave:${safeStringify(event.detail)}`;
      });

      window.addEventListener("error", (event) => {
        const baseMessage = event.error?.stack || event.message || "Unknown window error";
        const locationPart =
          event.filename || event.lineno || event.colno
            ? ` @ ${event.filename || "unknown"}:${event.lineno || 0}:${event.colno || 0}`
            : "";
        const resourceTarget =
          event.target instanceof HTMLScriptElement
            ? ` script=${event.target.src || "[inline]"}`
            : event.target instanceof HTMLLinkElement
              ? ` link=${event.target.href || "[inline]"}`
              : event.target instanceof HTMLImageElement
                ? ` img=${event.target.currentSrc || event.target.src || "[inline]"}`
                : "";
        const contextPart = ` [readyState=${document.readyState} visibility=${document.visibilityState} active=${describeActiveElement()} lastBridgeAction=${lastBridgeAction} lastHostEvent=${lastHostEvent}${resourceTarget}]`;
        const message = `${baseMessage}${locationPart}${contextPart}`;
        window.floatemHost.reportFrontendError(message, "window.error");
      });

      window.addEventListener("unhandledrejection", (event) => {
        const reason = event.reason;
        let message = "Unhandled promise rejection";

        if (reason instanceof Error) {
          message = reason.stack || reason.message || message;
        } else if (typeof reason === "string") {
          message = reason;
        } else {
          try {
            message = JSON.stringify(reason) || message;
          } catch {
            message = String(reason) || message;
          }
        }

        window.floatemHost.reportFrontendError(message || "Unhandled promise rejection", "unhandledrejection");
      });

      window.__floatemNativeReceive = (message) => {
        lastHostEvent = `bridge-response:${safeStringify({ id: message.id, ok: message.ok, keys: Object.keys(message || {}) })}`;
        const record = inflight.get(message.id);
        if (!record) {
          return;
        }

        inflight.delete(message.id);

        if (message.ok) {
          record.resolve(message.result);
          return;
        }

        record.reject(new Error(message.error || "Unknown Floatem native bridge error"));
      };
    })();
    """
    }()

    private static func missingBundleHTML(for language: FloatemLanguage) -> String {
        let localization = language.localization

        return """
    <!doctype html>
    <html lang="\(language.htmlLanguageCode)">
      <head>
        <meta charset="utf-8" />
        <title>Floatem</title>
        <style>
          body {
            margin: 0;
            min-height: 100vh;
            display: grid;
            place-items: center;
            background: #f7f2e8;
            color: #1e1915;
            font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
          }

          article {
            max-width: 420px;
            padding: 24px 28px;
            border-radius: 24px;
            background: rgba(255, 255, 255, 0.92);
            box-shadow: 0 22px 48px rgba(61, 49, 34, 0.12);
          }
        </style>
      </head>
      <body>
        <article>
          <h1>\(localization.missingBundleHeading)</h1>
          <p>\(localization.missingBundleBody)</p>
        </article>
      </body>
    </html>
    """
    }
}

private final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {
    weak var owner: WebViewController?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handle(message: message)
    }
}
