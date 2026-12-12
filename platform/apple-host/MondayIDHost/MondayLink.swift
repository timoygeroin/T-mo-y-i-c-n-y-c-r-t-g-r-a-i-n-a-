import Foundation
import JavaScriptCore

struct MondayTurnPlan: Decodable, Sendable {
    let query: String
    let revision: Int
    let context: String
    let direct: String?
    let enabled: Bool
    let privateOnly: Bool
    fileprivate var raw = ""
    private enum CodingKeys: String, CodingKey { case query, revision, context, direct, enabled, privateOnly }
}
struct MondayLinkIssue: LocalizedError, Sendable {
    let code: String
    init(_ code: String) { self.code = code }
    var errorDescription: String? {
        switch code {
        case "pdf", "PRINT_PDF_UNVERIFIED": return "Нет проверенного PDF. Для печати нужен сам файл с проверенными строками."
        case "input", "correction": return "Проверь длину текста. Для записи в память доступно до 1 000 символов."
        case "disabled": return "Локальная память выключена в настройках."
        case "empty_search": return "Введи название, фразу или номер чата после слова «Архив»."
        case "empty_file": return "Не нашла непустую строку в текстовом файле."
        case "conflict": return "Память изменилась во время ответа. Повтори запрос."
        case "state", "readback": return "Не удалось проверить локальную память. Ответ не выдан."
        case "offline": return "Локальная модель недоступна. Запрос остался на устройстве."
        default: return "Ответ не прошёл проверку. Код \(code)."
        }
    }
}

// One writer for both chat and voice. No JS file, network or callback privileges.
actor MondayLink {
    static let shared = MondayLink()
    private let storage: URL
    private let script: URL?
    private let corpus: URL?
    private var context: JSContext?
    init(directory: URL? = nil, script: URL? = nil, corpus: URL? = nil) {
        let base = directory ?? URL.applicationSupportDirectory.appendingPathComponent("MondayLink", isDirectory: true)
        self.storage = base.appendingPathComponent("local-v1.json")
        self.script = script ?? Bundle.main.url(forResource: "MondayLink", withExtension: "js")
        self.corpus = corpus ?? Bundle.main.url(forResource: "MondayMemory", withExtension: "json")
    }
    private func invoke(_ js: JSContext, _ name: String, _ json: String) throws -> String {
        js.exception = nil
        guard let fn = js.objectForKeyedSubscript("MondayBridge"), !fn.isUndefined,
              let value = fn.call(withArguments: [name, json]), js.exception == nil,
              let result = value.toString() else { throw MondayLinkIssue("script") }
        if result.hasPrefix("{\"error\":"), let info = try? JSONDecoder().decode([String:String].self, from: Data(result.utf8)) {
            throw MondayLinkIssue(info["error"] ?? "script")
        }
        return result
    }
    private func call(_ name: String, _ json: String) throws -> String {
        if let context { return try invoke(context, name, json) }
        guard let script, let js = JSContext() else { throw MondayLinkIssue("bundle") }
        js.evaluateScript(try String(contentsOf: script, encoding: .utf8))
        guard js.exception == nil else { throw MondayLinkIssue("script") }
        if let corpus {
            _ = try invoke(js, "mount", String(contentsOf: corpus, encoding: .utf8))
        }
        self.context = js
        return try invoke(js, name, json)
    }
    private func encoded(_ value: String) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }
    private func load(_ enabled: Bool) throws -> String {
        if !enabled || !FileManager.default.fileExists(atPath: storage.path) { return try call("fresh","{}") }
        let value = try String(contentsOf: storage, encoding: .utf8)
        guard value.utf8.count < 4_000_000, (try? JSONSerialization.jsonObject(with: Data(value.utf8))) is [String:Any] else { throw MondayLinkIssue("state") }
        return value
    }
    func begin(_ query: String, enabled: Bool, pinned: String = "", prior: String = "") throws -> MondayTurnPlan {
        let request = try """
        {"state":\(load(enabled)),"query":\(encoded(query)),"enabled":\(enabled),"pinned":\(encoded(pinned)),"prior":\(encoded(prior))}
        """
        let raw = try call("start", request)
        var plan = try JSONDecoder().decode(MondayTurnPlan.self, from: Data(raw.utf8))
        plan.raw = raw
        return plan
    }
    struct Staged: Decodable { let errors: [String]; let state: String? }
    @discardableResult
    func finish(_ plan: MondayTurnPlan, answer: String, model: String) throws -> Int {
        let before = try load(plan.enabled)
        let request = try """
        {"plan":\(plan.raw),"state":\(before),"answer":\(encoded(answer)),"model":\(encoded(model))}
        """
        let result = try call("stage",request)
        let staged = try JSONDecoder().decode(Staged.self, from: Data(result.utf8))
        if let code = staged.errors.first { throw MondayLinkIssue(code) }
        guard let next = staged.state else { throw MondayLinkIssue("state") }
        guard plan.enabled else { return 0 }
        try Task.checkCancellation()
        let parent = storage.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        guard try load(true) == before else { throw MondayLinkIssue("conflict") }
        let bytes = Data(next.utf8)
        #if os(iOS)
        try bytes.write(to: storage, options: [.atomic, .completeFileProtection])
        #else
        try bytes.write(to: storage, options: .atomic)
        #endif
        guard try Data(contentsOf: storage) == bytes else { throw MondayLinkIssue("readback") }
        return plan.revision + 1
    }
    func importLastLine(_ text: String, enabled: Bool) throws -> String {
        let result = try call("last", "{\"text\":\(encoded(text))}")
        guard let line = try JSONDecoder().decode([String:String].self, from: Data(result.utf8))["line"],
              !line.isEmpty else { throw MondayLinkIssue("empty_file") }
        let plan = try begin("Запомни: " + line, enabled: enabled)
        guard let message = plan.direct else { throw MondayLinkIssue("empty_file") }
        try finish(plan, answer: message, model: "local-note")
        return line.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
