import AuthenticationServices
import UIKit
import WebKit

/// Shows the MafiKO web release from the app bundle. The page policy allows only the configured sign-in project.
/// Changing the scheme or host would orphan the user's ledger.
private let scheme = "mafiko", host = "app"

@main final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool { true }
}

@objc(SceneDelegate) final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WebController()
        window.makeKeyAndVisible()
        self.window = window
    }
}

final class LocalFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web/www").standardizedFileURL
    private let headers: [String: String] = {
        let file = Bundle.main.resourceURL!.appendingPathComponent("web/headers.json")
        // Refuse to run without the content security policy.
        return try! JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))
    }()
    private let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "json": "application/json",
        "webmanifest": "application/manifest+json", "svg": "image/svg+xml", "png": "image/png", "webp": "image/webp", "woff2": "font/woff2"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!
        let path = url.path.isEmpty || url.path == "/" ? "/index.html" : url.path
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        var status = 404, body = Data(), fields = ["Content-Type": "text/plain"]
        if url.host == host, file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) {
            status = 200; body = data; fields = headers
            fields["Content-Type"] = types[file.pathExtension] ?? "application/octet-stream"
            if file.pathExtension == "html", var text = String(data: data, encoding: .utf8), let head = text.range(of: "<head>") {
                text.insert(contentsOf: "<script src=\"/native-bridge.js\"></script>", at: head.upperBound)
                body = Data(text.utf8)
            }
        }
        fields["Content-Length"] = String(body.count)
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: fields)!)
        task.didReceive(body)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// WKUserContentController keeps its handlers alive; this avoids a retain cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WebController?
    init(_ target: WebController) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { target?.receive(message) }
}

final class WebController: UIViewController, WKUIDelegate, WKNavigationDelegate, ASWebAuthenticationPresentationContextProviding {
    private var signInSession: ASWebAuthenticationSession?
    private var web: WKWebView!
    private var dark = false
    override var preferredStatusBarStyle: UIStatusBarStyle { dark ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalFiles(), forURLScheme: scheme)
        config.userContentController.add(WeakHandler(self), name: "mafiko")
        #if SMOKE
        if let file = Bundle.main.url(forResource: "provider", withExtension: "js"), let source = try? String(contentsOf: file, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        #endif
        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.scrollView.contentInsetAdjustmentBehavior = .never // Pages use env(safe-area-inset-*).
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.uiDelegate = self
        web.navigationDelegate = self
        paint(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.043, green: 0.082, blue: 0.094, alpha: 1) : UIColor(red: 0.937, green: 0.953, blue: 0.953, alpha: 1) }, dark: traitCollection.userInterfaceStyle == .dark)
        view.addSubview(web)
        #if SMOKE
        Smoke.start(web)
        #else
        web.load(URLRequest(url: URL(string: "\(scheme)://\(host)/index.html")!))
        #endif
    }

    private func paint(_ color: UIColor, dark: Bool) {
        view.backgroundColor = color
        web.backgroundColor = color
        web.underPageBackgroundColor = color
        self.dark = dark
        setNeedsStatusBarAppearanceUpdate()
    }

    fileprivate func receive(_ message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type == "theme", let text = body["color"] as? String, let value = UInt32(text.dropFirst(), radix: 16) {
            paint(UIColor(red: CGFloat(value >> 16 & 255) / 255, green: CGFloat(value >> 8 & 255) / 255, blue: CGFloat(value & 255) / 255, alpha: 1), dark: body["dark"] as? Bool ?? false)
        }
        if type == "signIn", let text = body["url"] as? String, let url = URL(string: text) { signIn(url) }
        if type == "save", let name = body["name"] as? String, let text = body["data"] as? String { save(name, Data(base64Encoded: text)) }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { view.window! }
    /// The system sheet shows Google in Safari and returns only to this app.
    private func signIn(_ url: URL) {
        guard url.scheme == "https", url.host?.range(of: "^[a-z0-9]{20}\\.supabase\\.co$", options: .regularExpression) != nil, url.path == "/auth/v1/authorize" else { return }
        #if SMOKE
        returned(Smoke.answer(url))
        #else
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "vn.kuvko.mafiko") { [weak self] answer, _ in
            if let answer { self?.returned(answer) }
        }
        session.presentationContextProvider = self
        signInSession = session
        session.start()
        #endif
    }
    private func returned(_ url: URL) {
        web.callAsyncJavaScript("window.mafikoReturned(url)", arguments: ["url": url.absoluteString], in: nil, in: .page)
    }

    private func save(_ name: String, _ data: Data?) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let file = folder.appendingPathComponent(name.components(separatedBy: CharacterSet(charactersIn: "/\\:")).joined(separator: "-"))
        do {
            guard let data else { throw CocoaError(.fileWriteUnknown) }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            present(message("CHƯA LƯU FILE / File NOT saved") {}, animated: true)
            return
        }
        #if SMOKE
        Smoke.saved(name, data!)
        #endif
        present(UIDocumentPickerViewController(forExporting: [file], asCopy: true), animated: true)
    }

    private func message(_ text: String, done: @escaping () -> Void) -> UIAlertController {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() })
        return alert
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard presentedViewController == nil else { completionHandler(); return }
        present(message(text, done: completionHandler), animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        #if SMOKE
        completionHandler(true)
        #else
        guard presentedViewController == nil else { completionHandler(false); return }
        let alert = message(text) { completionHandler(true) }
        alert.addAction(UIAlertAction(title: Locale.preferredLanguages.first?.hasPrefix("vi") == true ? "Hủy" : "Cancel", style: .cancel) { _ in completionHandler(false) })
        present(alert, animated: true)
        #endif
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        openOutside(action.request.url)
        return nil
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if url?.scheme == scheme { decisionHandler(.allow); return }
        openOutside(url)
        decisionHandler(.cancel)
    }
    private func openOutside(_ url: URL?) { if let url, url.scheme == "https" { UIApplication.shared.open(url) } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

#if SMOKE
/// Compiled only into the simulator test build: runs the shared synthetic steps and records the results.
@MainActor enum Smoke {
    private static var results: [[String: Any]] = []
    private static let phase = ProcessInfo.processInfo.environment["SMOKE_PHASE"] ?? "1"
    static func saved(_ name: String, _ data: Data) {
        let ledger = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        results.append(["step": "native save", "ok": (ledger?["accounts"] as? [Any])?.count == 1, "value": "\(name) \(data.count) bytes"])
        write(false)
    }
    /// Stands in for the browser sheet: returns the state with a synthetic code.
    static func answer(_ url: URL) -> URL {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let target = items.first { $0.name == "redirect_to" }?.value ?? ""
        return URL(string: target + "&code=synthetic-code-1234567890")!
    }
    private static func write(_ done: Bool) {
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("smoke-\(phase).json")
        try? JSONSerialization.data(withJSONObject: ["done": done, "results": results], options: [.prettyPrinted, .sortedKeys]).write(to: file)
    }
    static func start(_ web: WKWebView) {
        Task { @MainActor in
            let file = Bundle.main.url(forResource: "smoke", withExtension: "json")!
            let steps = try! JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [[String: String]]
            for step in steps where step["phase"] == phase {
                web.load(URLRequest(url: URL(string: "\(scheme)://\(host)/\(step["page"]!)")!))
                repeat { try? await Task.sleep(nanoseconds: 200_000_000) } while web.isLoading
                try? await Task.sleep(nanoseconds: 1_000_000_000) // A first visit may move on to the sign-in page.
                do {
                    let value = try await web.callAsyncJavaScript(step["script"]!, arguments: [:], in: nil, contentWorld: .page)
                    results.append(["step": step["name"]!, "ok": true, "value": value ?? ""])
                } catch { results.append(["step": step["name"]!, "ok": false, "value": "\((error as NSError).userInfo)"]) }
                write(false)
                // Time for the screenshot loop, or for the app itself to open the next page.
                try? await Task.sleep(nanoseconds: (UInt64(step["settle"] ?? "") ?? 2) * 1_000_000_000 + 500_000_000)
            }
            write(true)
        }
    }
}
#endif
