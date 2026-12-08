import SwiftUI
import WebKit
import UniformTypeIdentifiers
import UserNotifications

@main
struct RuibuApp: App {
    var body: some Scene {
        WindowGroup {
            RuibuView()
                .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}

struct RuibuView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> RuibuController { RuibuController() }
    func updateUIViewController(_ controller: RuibuController, context: Context) {}
}

final class RuibuController: UIViewController, WKNavigationDelegate, WKDownloadDelegate {
    static let home = URL(string: "ruibu://app/index.html")!
    private let bridge = MobileBridge()
    private lazy var web: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.setURLSchemeHandler(BundledWeb(), forURLScheme: "ruibu")
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "ruibu")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.bounces = false
        return view
    }()
    private var exports: [ObjectIdentifier: URL] = [:]

    override func loadView() {
        view = web
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        bridge.openTodos = { [weak self] in self?.openTodos() }
        UNUserNotificationCenter.current().delegate = bridge
        NotificationCenter.default.addObserver(self, selector: #selector(resume),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        web.load(URLRequest(url: Self.home))
    }

    @objc private func resume() {
        web.evaluateJavaScript("window.dispatchEvent(new Event('ruibu-reminders-resume'))", completionHandler: nil)
    }

    private func openTodos() {
        if web.isLoading || web.url == nil {
            bridge.pendingOpen = true
            return
        }
        web.evaluateJavaScript("""
            window.__ruibuOpenTodos = true;
            window.dispatchEvent(new Event('ruibu-open-todos'));
            """, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if bridge.pendingOpen {
            bridge.pendingOpen = false
            openTodos()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.shouldPerformDownload && url?.scheme == "blob" && action.sourceFrame.isMainFrame {
            decisionHandler(.download)
        } else if url?.scheme == Self.home.scheme && url?.host == Self.home.host {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated, let url, ["http", "https"].contains(url.scheme ?? "") {
                UIApplication.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !name.isEmpty, name != ".", name != ".." else {
            completionHandler(nil)
            return
        }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent(name)
            exports[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = exports.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let exporter = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        exporter.popoverPresentationController?.sourceView = view
        exporter.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY,
                                                                    width: 1, height: 1)
        exporter.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        present(exporter, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = exports.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        web.evaluateJavaScript("window.UI?.toast('文件导出失败，请重试')", completionHandler: nil)
    }
}

final class BundledWeb: NSObject, WKURLSchemeHandler {
    private static let folder = Bundle.main.resourceURL!.appendingPathComponent("Web", isDirectory: true)
    static let endpoints: [String: String] = {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("ai-endpoints.json")),
              let endpoints = try? JSONDecoder().decode([String: String].self, from: data) else { return [:] }
        return endpoints
    }()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == RuibuController.home.host,
              task.request.httpMethod == "GET" else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let file = Self.folder.appendingPathComponent(url.path.isEmpty ? "index.html" : String(url.path.dropFirst()))
            .standardizedFileURL
        guard file.path.hasPrefix(Self.folder.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let mime = file.pathExtension == "js" ? "application/javascript"
            : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: nil)
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
