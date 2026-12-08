import UIKit
import UserNotifications
import WebKit

final class MobileBridge: NSObject, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate {
    var openTodos: (() -> Void)?
    var pendingOpen = false
    private let center = UNUserNotificationCenter.current()
    private let reminderPrefix = "ruibu.todo."
    private let redirects = NoRedirects()

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.request.url
        guard message.frameInfo.isMainFrame, origin?.scheme == "ruibu", origin?.host == "app",
              let body = message.body as? [String: String], let action = body["action"] else {
            replyHandler(nil, "无效的应用请求")
            return
        }
        let data = body["data"] ?? ""
        Task { @MainActor in
            do {
                switch action {
                case "ai":
                    replyHandler(try await sendAI(data), nil)
                case "reminders":
                    let reminders = try JSONDecoder().decode([Reminder].self, from: Data(data.utf8))
                    replyHandler(try await replaceReminders(reminders), nil)
                case "remindersPermission":
                    let settings = await center.notificationSettings()
                    if settings.authorizationStatus == .notDetermined {
                        _ = try await center.requestAuthorization(options: [.alert, .sound])
                    } else if let url = URL(string: UIApplication.openSettingsURLString) {
                        await UIApplication.shared.open(url)
                    }
                    replyHandler(true, nil)
                default:
                    replyHandler(nil, "未知的应用操作")
                }
            } catch {
                replyHandler(nil, "系统操作失败")
            }
        }
    }

    private func sendAI(_ raw: String) async throws -> [String: Any] {
        guard raw.utf8.count <= 12 * 1024 * 1024,
              let data = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let provider = data["provider"] as? String,
              let endpoint = BundledWeb.endpoints[provider], let url = URL(string: endpoint),
              let key = data["key"] as? String, !key.isEmpty,
              key.rangeOfCharacter(from: .controlCharacters) == nil,
              let payload = data["payload"] as? [String: Any] else { throw URLError(.badURL) }
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if provider == "anthropic" {
            request.setValue(key, forHTTPHeaderField: "x-api-key")
            request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        } else {
            request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        }
        let (result, response) = try await URLSession.shared.data(for: request, delegate: redirects)
        guard let http = response as? HTTPURLResponse, let text = String(data: result, encoding: .utf8) else {
            throw URLError(.badServerResponse)
        }
        return ["status": http.statusCode, "body": text]
    }

    private struct Reminder: Decodable {
        let id: String
        let title: String
        let at: Double
    }

    private func replaceReminders(_ reminders: [Reminder]) async throws -> Bool {
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            return false
        }
        let due = reminders.filter { $0.at / 1000 > Date().timeIntervalSince1970 }
            .sorted { $0.at < $1.at }.prefix(64)
        let desired = Set(due.map { reminderPrefix + $0.id })
        let pending = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(reminderPrefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter { !desired.contains($0) })
        for reminder in due {
            let id = reminderPrefix + reminder.id
            let date = Date(timeIntervalSince1970: reminder.at / 1000)
            let content = UNMutableNotificationContent()
            content.title = "RUIBU 待办"
            content.body = reminder.title
            content.sound = .default
            content.userInfo = ["at": reminder.at]
            if pending.contains(where: { $0.identifier == id && $0.content.body == reminder.title &&
                ($0.content.userInfo["at"] as? Double) == reminder.at }) { continue }
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)
            try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async
        -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard response.notification.request.identifier.hasPrefix(reminderPrefix) else { return }
        await MainActor.run { openTodos?() }
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
