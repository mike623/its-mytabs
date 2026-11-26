import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let defaultsKey = "MyTabsServerURL"
    private let defaultProbeURLs = [
        "http://127.0.0.1:47778",
        "http://127.0.0.1:47777",
        "http://localhost:47778",
        "http://localhost:47777",
    ]

    private var window: NSWindow!
    private var webView: WKWebView!
    private var currentServerURL: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMenuBar()
        setupWindow()
        NSApp.activate(ignoringOtherApps: true)
        connectInitialServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    // MARK: - Window & WebView

    private func setupWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1280, height: 860)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "It's MyTabs"
        window.minSize = NSSize(width: 640, height: 480)
        window.center()
        window.setFrameAutosaveName("ItsMyTabsMainWindow")
        window.delegate = self

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.userContentController.add(self, name: "mytabs")

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = self
        webView.uiDelegate = self

        window.contentView?.addSubview(webView)
        window.makeKeyAndOrderFront(nil)
    }

    // MARK: - Menu Bar

    private func setupMenuBar() {
        let mainMenu = NSMenu()

        // App menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "It's MyTabs")
        appMenu.addItem(withTitle: "About It's MyTabs", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Change Server URL…", action: #selector(promptForServerURL), keyEquivalent: ",")
        let detectItem = NSMenuItem(title: "Auto-Detect Local Server", action: #selector(autoDetectLocalServer), keyEquivalent: "d")
        detectItem.keyEquivalentModifierMask = [.command, .shift]
        appMenu.addItem(detectItem)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide It's MyTabs", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit It's MyTabs", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // Edit menu (enables Cut/Copy/Paste/Select All in inputs)
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // View menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        let hardReload = NSMenuItem(title: "Reload From Origin", action: #selector(hardReloadPage), keyEquivalent: "r")
        hardReload.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(hardReload)
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[")
        viewMenu.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]")
        viewMenu.addItem(withTitle: "Open in Default Browser", action: #selector(openInBrowser), keyEquivalent: "o")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom), keyEquivalent: "0")
        viewMenu.addItem(.separator())
        let fullScreen = NSMenuItem(title: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullScreen)
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // Window menu
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    // MARK: - Server Discovery & Loading

    private func connectInitialServer() {
        if let envURL = ProcessInfo.processInfo.environment["MYTABS_SERVER_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envURL.isEmpty,
           let parsed = normalizeURL(envURL) {
            loadServer(parsed)
            return
        }

        if let saved = UserDefaults.standard.string(forKey: defaultsKey)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !saved.isEmpty,
           let parsed = normalizeURL(saved) {
            loadServer(parsed)
            return
        }

        autoDetectLocalServer()
    }

    private func normalizeURL(_ raw: String) -> URL? {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        if !value.contains("://") {
            value = "http://" + value
        }
        guard let url = URL(string: value),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              url.host != nil else {
            return nil
        }
        return url
    }

    private func loadServer(_ url: URL) {
        currentServerURL = url
        updateWindowSubtitle(url)
        webView.load(URLRequest(url: url))
    }

    private func updateWindowSubtitle(_ url: URL?) {
        if #available(macOS 11.0, *) {
            window.subtitle = url?.absoluteString ?? ""
        } else {
            window.title = url.map { "It's MyTabs — \($0.absoluteString)" } ?? "It's MyTabs"
        }
    }

    @objc private func autoDetectLocalServer() {
        showStatusPage(
            title: "Locating It's MyTabs…",
            message: "Checking local server ports 47778 and 47777.",
            showActions: false
        )

        let candidates = defaultProbeURLs.compactMap { URL(string: $0) }
        probeNext(candidates: candidates, index: 0)
    }

    private func probeNext(candidates: [URL], index: Int) {
        guard index < candidates.count else {
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.updateWindowSubtitle(nil)
                self.showStatusPage(
                    title: "Server Not Found",
                    message: "No local It's MyTabs server responded on ports 47778 or 47777. Start your server or enter a custom / Tailscale URL.",
                    showActions: true
                )
            }
            return
        }

        let url = candidates[index]
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 1.2

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 1.2
        config.timeoutIntervalForResource = 1.5
        let session = URLSession(configuration: config)

        session.dataTask(with: request) { [weak self] _, response, error in
            session.finishTasksAndInvalidate()
            if error == nil, let http = response as? HTTPURLResponse, (100...599).contains(http.statusCode) {
                DispatchQueue.main.async {
                    self?.loadServer(url)
                }
            } else {
                self?.probeNext(candidates: candidates, index: index + 1)
            }
        }.resume()
    }

    @objc private func promptForServerURL() {
        let alert = NSAlert()
        alert.messageText = "It's MyTabs Server URL"
        alert.informativeText = "Enter your local, LAN, or Tailscale server URL. Leave blank or choose Auto-Detect to probe local ports."
        alert.alertStyle = .informational
        alert.addButton(withTitle: "Connect")
        alert.addButton(withTitle: "Auto-Detect Local")
        alert.addButton(withTitle: "Cancel")

        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 340, height: 24))
        input.placeholderString = "http://127.0.0.1:47778 or https://host.ts.net:47777"
        input.stringValue = UserDefaults.standard.string(forKey: defaultsKey) ?? currentServerURL?.absoluteString ?? ""
        alert.accessoryView = input
        alert.window.initialFirstResponder = input

        let response = alert.runModal()
        switch response {
        case .alertFirstButtonReturn:
            let raw = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if raw.isEmpty {
                UserDefaults.standard.removeObject(forKey: defaultsKey)
                autoDetectLocalServer()
            } else if let url = normalizeURL(raw) {
                UserDefaults.standard.set(url.absoluteString, forKey: defaultsKey)
                loadServer(url)
            } else {
                let err = NSAlert()
                err.messageText = "Invalid URL"
                err.informativeText = "Please enter a valid http:// or https:// URL."
                err.runModal()
            }
        case .alertSecondButtonReturn:
            UserDefaults.standard.removeObject(forKey: defaultsKey)
            autoDetectLocalServer()
        default:
            break
        }
    }

    // MARK: - Actions

    @objc private func reloadPage() {
        if let url = webView.url, url.scheme == "http" || url.scheme == "https" {
            webView.reload()
        } else if let server = currentServerURL {
            loadServer(server)
        } else {
            autoDetectLocalServer()
        }
    }

    @objc private func hardReloadPage() {
        if let url = webView.url, url.scheme == "http" || url.scheme == "https" {
            webView.reloadFromOrigin()
        } else {
            reloadPage()
        }
    }

    @objc private func goBack() {
        if webView.canGoBack { webView.goBack() }
    }

    @objc private func goForward() {
        if webView.canGoForward { webView.goForward() }
    }

    @objc private func openInBrowser() {
        let target = (webView.url?.scheme?.hasPrefix("http") == true) ? webView.url : currentServerURL
        if let url = target {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func zoomIn() {
        webView.pageZoom = min(webView.pageZoom + 0.1, 2.5)
    }

    @objc private func zoomOut() {
        webView.pageZoom = max(webView.pageZoom - 0.1, 0.5)
    }

    @objc private func resetZoom() {
        webView.pageZoom = 1.0
    }

    // MARK: - Fallback Status Page

    private func escapeHTML(_ text: String) -> String {
        text
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    private func showStatusPage(title: String, message: String, showActions: Bool) {
        let actionsHTML = showActions ? """
        <div class="actions">
            <button class="primary" onclick="window.webkit.messageHandlers.mytabs.postMessage('setURL')">Set Server URL…</button>
            <button onclick="window.webkit.messageHandlers.mytabs.postMessage('retry')">Retry</button>
            <button onclick="window.webkit.messageHandlers.mytabs.postMessage('detect')">Auto-Detect Local</button>
        </div>
        """ : ""

        let html = """
        <!doctype html>
        <html>
        <head>
        <meta charset="utf-8">
        <meta name="color-scheme" content="light dark">
        <style>
            :root { font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
            body {
                margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
                background: #14161a; color: #e6e9ef;
            }
            @media (prefers-color-scheme: light) {
                body { background: #f5f6f8; color: #1b1f24; }
                .card { background: #ffffff; border-color: #d8dee4; }
                button { background: #eef1f4; color: #1b1f24; border-color: #d0d7de; }
            }
            .card {
                max-width: 460px; padding: 28px 32px; border-radius: 14px;
                background: #1e2229; border: 1px solid #2e3440; text-align: center;
                box-shadow: 0 12px 36px rgba(0, 0, 0, 0.25);
            }
            h1 { margin: 0 0 10px; font-size: 20px; font-weight: 600; }
            p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; opacity: 0.85; word-break: break-word; }
            .actions { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
            button {
                padding: 8px 14px; border-radius: 8px; border: 1px solid #3b4252;
                background: #2a303c; color: #eceff4; font-size: 13px; cursor: pointer;
            }
            button.primary { background: #2f81f7; border-color: #2f81f7; color: #ffffff; font-weight: 500; }
            button:hover { filter: brightness(1.08); }
            .hint { margin-top: 16px; font-size: 12px; opacity: 0.6; }
        </style>
        </head>
        <body>
            <div class="card">
                <h1>\(escapeHTML(title))</h1>
                <p>\(escapeHTML(message))</p>
                \(actionsHTML)
                <div class="hint">Shortcut: ⌘, to change server URL</div>
            </div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let cmd = message.body as? String else { return }
        switch cmd {
        case "setURL":
            promptForServerURL()
        case "retry":
            reloadPage()
        case "detect":
            UserDefaults.standard.removeObject(forKey: defaultsKey)
            autoDetectLocalServer()
        default:
            break
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let title = webView.title, !title.isEmpty {
            window.title = title
        } else {
            window.title = "It's MyTabs"
        }
        if let url = webView.url, url.scheme == "http" || url.scheme == "https" {
            updateWindowSubtitle(url)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            return
        }
        let target = currentServerURL?.absoluteString ?? "the configured server"
        showStatusPage(
            title: "Cannot Reach Server",
            message: "Failed to connect to \(target) (\(nsError.localizedDescription)).",
            showActions: true
        )
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            if url.host == currentServerURL?.host {
                webView.load(navigationAction.request)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "It's MyTabs"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "It's MyTabs"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "It's MyTabs"
        alert.informativeText = prompt
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn ? input.stringValue : nil)
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
