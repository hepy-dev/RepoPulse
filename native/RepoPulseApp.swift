import AppKit
import Foundation
import WebKit

struct RuntimeConfig: Decodable {
  let nodePath: String?
  let workspaceRoot: String?
}

struct ReadyPayload: Decodable {
  let url: String
  let port: Int
}

final class RepoPulseDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var serverProcess: Process?
  private var serverOrigin: URL?
  private var workspaceRootPath: String = ""
  private var hasLoadedServer = false
  private var stdoutBuffer = Data()
  private var stderrBuffer = Data()

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMenus()
    setupWindow()
    startLocalServer()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  func applicationWillTerminate(_ notification: Notification) {
    stopLocalServer()
  }

  private func setupMenus() {
    let mainMenu = NSMenu()

    let appItem = NSMenuItem()
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "关于 RepoPulse", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "隐藏 RepoPulse", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(withTitle: "退出 RepoPulse", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = appMenu
    mainMenu.addItem(appItem)

    let editItem = NSMenuItem()
    let editMenu = NSMenu(title: "编辑")
    editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = editMenu
    mainMenu.addItem(editItem)

    let viewItem = NSMenuItem()
    let viewMenu = NSMenu(title: "显示")
    let reloadItem = NSMenuItem(title: "重新加载", action: #selector(reloadPage), keyEquivalent: "r")
    reloadItem.target = self
    viewMenu.addItem(reloadItem)
    viewItem.submenu = viewMenu
    mainMenu.addItem(viewItem)

    let windowItem = NSMenuItem()
    let windowMenu = NSMenu(title: "窗口")
    windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowItem.submenu = windowMenu
    mainMenu.addItem(windowItem)

    NSApp.mainMenu = mainMenu
  }

  private func setupWindow() {
    let config = WKWebViewConfiguration()
    config.userContentController.add(self, name: "repopulse")
    config.preferences.setValue(true, forKey: "developerExtrasEnabled")

    let rect = NSRect(x: 0, y: 0, width: 1160, height: 780)
    window = NSWindow(
      contentRect: rect,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "RepoPulse"
    window.minSize = NSSize(width: 420, height: 540)
    window.center()
    window.setFrameAutosaveName("RepoPulseMainWindow")
    window.delegate = self

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    window.contentView?.addSubview(webView)
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc private func reloadPage() {
    webView.reload()
  }

  private func loadRuntimeConfig() -> RuntimeConfig? {
    guard let url = Bundle.main.url(forResource: "runtime-config", withExtension: "json"),
          let data = try? Data(contentsOf: url) else {
      return nil
    }
    return try? JSONDecoder().decode(RuntimeConfig.self, from: data)
  }

  private func resolveNodeExecutable(preferred: String?) -> String? {
    var candidates: [String] = []
    if let preferred, !preferred.isEmpty {
      candidates.append(preferred)
    }
    candidates.append(contentsOf: [
      "/opt/homebrew/bin/node",
      "/usr/local/bin/node",
      "/usr/bin/node",
    ])
    for path in candidates {
      if FileManager.default.isExecutableFile(atPath: path) {
        return path
      }
    }
    return nil
  }

  private func startLocalServer() {
    let runtimeConfig = loadRuntimeConfig()
    guard let nodeBin = resolveNodeExecutable(preferred: runtimeConfig?.nodePath) else {
      showErrorPage(
        title: "未找到 Node 运行时",
        detail: "请确认本机已安装 Node 22.18+ 并重新执行 npm run build:app 写入路径配置。"
      )
      return
    }

    guard let resourcesURL = Bundle.main.resourceURL else {
      showErrorPage(title: "应用资源缺失", detail: "无法定位 RepoPulse.app 内置资源目录。")
      return
    }

    let appRoot = resourcesURL.appendingPathComponent("app")
    let serverEntry = appRoot.appendingPathComponent("server/index.ts")
    let distDir = appRoot.appendingPathComponent("dist")
    let envWorkspace = ProcessInfo.processInfo.environment["REPOPULSE_WORKSPACE"]?
      .trimmingCharacters(in: .whitespacesAndNewlines)
    let workspaceRoot = (envWorkspace?.isEmpty == false ? envWorkspace : nil)
      ?? runtimeConfig?.workspaceRoot
      ?? FileManager.default.homeDirectoryForCurrentUser.path

    workspaceRootPath = (workspaceRoot as NSString).standardizingPath

    guard FileManager.default.fileExists(atPath: serverEntry.path) else {
      showErrorPage(title: "服务入口缺失", detail: "未找到 \(serverEntry.path)，请重新运行 npm run build:app。")
      return
    }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: nodeBin)
    process.arguments = [
      serverEntry.path,
      "--port", "0",
      "--host", "127.0.0.1",
      "--workspace", workspaceRootPath,
      "--static", distDir.path,
    ]
    var env = ProcessInfo.processInfo.environment
    let existingPath = env["PATH"] ?? ""
    let extraPaths = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    env["PATH"] = (extraPaths + [existingPath]).filter { !$0.isEmpty }.joined(separator: ":")
    process.environment = env

    let stdoutPipe = Pipe()
    let stderrPipe = Pipe()
    process.standardOutput = stdoutPipe
    process.standardError = stderrPipe

    stdoutPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let chunk = handle.availableData
      if chunk.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      DispatchQueue.main.async {
        self?.consumeStdout(chunk)
      }
    }

    stderrPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let chunk = handle.availableData
      if chunk.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      DispatchQueue.main.async {
        self?.stderrBuffer.append(chunk)
      }
    }

    process.terminationHandler = { [weak self] proc in
      DispatchQueue.main.async {
        guard let self else { return }
        if !self.hasLoadedServer {
          let errText = String(data: self.stderrBuffer, encoding: .utf8) ?? "退出码 \(proc.terminationStatus)"
          self.showErrorPage(title: "本地只读服务未能启动", detail: errText)
        }
      }
    }

    do {
      try process.run()
      self.serverProcess = process
    } catch {
      showErrorPage(title: "启动本地服务失败", detail: error.localizedDescription)
    }
  }

  private func consumeStdout(_ chunk: Data) {
    stdoutBuffer.append(chunk)
    guard !hasLoadedServer,
          let text = String(data: stdoutBuffer, encoding: .utf8) else {
      return
    }
    for line in text.split(separator: "\n") {
      if let range = line.range(of: "REPOPULSE_READY ") {
        let jsonStr = String(line[range.upperBound...])
        if let data = jsonStr.data(using: .utf8),
           let payload = try? JSONDecoder().decode(ReadyPayload.self, from: data),
           let url = URL(string: payload.url) {
          hasLoadedServer = true
          serverOrigin = url
          webView.load(URLRequest(url: url))
          return
        }
      }
    }
  }

  private func stopLocalServer() {
    guard let process = serverProcess, process.isRunning else { return }
    process.terminate()
    let deadline = Date().addingTimeInterval(1.0)
    while process.isRunning && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.05)
    }
    if process.isRunning {
      kill(process.processIdentifier, SIGKILL)
    }
    serverProcess = nil
  }

  private func showErrorPage(title: String, detail: String) {
    let escapedTitle = title.replacingOccurrences(of: "<", with: "&lt;")
    let escapedDetail = detail.replacingOccurrences(of: "<", with: "&lt;")
    let html = """
    <!doctype html>
    <html lang="zh-CN"><head><meta charset="utf-8"><style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f6f7; color: #1f2328; }
      @media (prefers-color-scheme: dark) { body { background: #141518; color: #f0f2f5; } .card { background: #1e2025; border-color: rgba(255,255,255,0.1); } pre { background: #101114; color: #b6bcc6; } }
      .card { max-width: 460px; padding: 24px; border-radius: 12px; background: #fff; border: 1px solid rgba(0,0,0,0.09); }
      h1 { font-size: 15px; margin: 0 0 8px; }
      pre { font-size: 12px; white-space: pre-wrap; word-break: break-word; padding: 10px 12px; border-radius: 8px; background: #f1f2f4; margin: 0; }
    </style></head><body><div class="card"><h1>\(escapedTitle)</h1><pre>\(escapedDetail)</pre></div></body></html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

  // MARK: - Native Directory Picker
  private func sendNativeCallback(requestId: String, path: String?) {
    var payload: [String: Any] = ["requestId": requestId]
    payload["path"] = path ?? NSNull()
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          let json = String(data: data, encoding: .utf8) else {
      return
    }
    webView.evaluateJavaScript(
      "window.__repopulseNativeCallback && window.__repopulseNativeCallback(\(json))",
      completionHandler: nil
    )
  }

  private func presentDirectoryPicker(requestId: String) {
    guard !requestId.isEmpty else { return }
    if window.attachedSheet != nil {
      sendNativeCallback(requestId: requestId, path: nil)
      return
    }
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = false
    panel.canCreateDirectories = false
    panel.resolvesAliases = false
    panel.title = "选择外部 Git 项目根目录"
    panel.prompt = "添加项目"
    panel.message = "仅扫描所选项目本身，不会扫描上级或同级目录"
    panel.beginSheetModal(for: window) { [weak self] response in
      guard let self else { return }
      let chosenPath = response == .OK ? panel.url?.path : nil
      self.sendNativeCallback(requestId: requestId, path: chosenPath)
    }
  }

  // MARK: - WKScriptMessageHandler
  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == "repopulse",
          let body = message.body as? [String: Any],
          let action = body["action"] as? String else {
      return
    }

    switch action {
    case "copy":
      if let text = body["text"] as? String {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
      }
    case "pickDirectory":
      let requestId = body["requestId"] as? String ?? ""
      presentDirectoryPicker(requestId: requestId)
    case "theme":
      if let theme = body["theme"] as? String {
        window.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
      }
    default:
      break
    }
  }

  // MARK: - WKNavigationDelegate
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let targetURL = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if targetURL.scheme == "about" {
      decisionHandler(.allow)
      return
    }
    if let origin = serverOrigin,
       targetURL.scheme == origin.scheme,
       targetURL.host == origin.host,
       targetURL.port == origin.port {
      decisionHandler(.allow)
      return
    }
    if targetURL.scheme == "https" || targetURL.scheme == "http" {
      NSWorkspace.shared.open(targetURL)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.cancel)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = RepoPulseDelegate()
app.delegate = delegate
app.run()
