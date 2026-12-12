import Foundation

@main
struct LinkSmoke {
    static func main() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let script = URL(fileURLWithPath: CommandLine.arguments[1])
        let data = root.appendingPathComponent("synthetic.json")
        try Data(#"{"schema":1,"catalog":[],"docs":[],"threads":[{"id":"t","title":"Synthetic","num":"0077","source":"demo"}],"rows":[[0,"a","2001-01-01","Violet train",1],[0,"b","2001-01-02","Discarded branch",0]]}"#.utf8).write(to:data)
        let link = MondayLink(directory:root,script:script,corpus:data)
        let first = try await link.begin("Hi",enabled:true)
        precondition(first.revision == 0 && first.context.isEmpty)
        try await link.finish(first, answer:"Hello!", model:"test-A")
        do {
            try await link.finish(first, answer:"stale", model:"test-B")
            fatalError("Stale answer released")
        } catch let e as MondayLinkIssue { precondition(e.code == "conflict") }
        let value = try await link.importLastLine("old\r\n2020-02-03 NEW-42\r\n \n",enabled:true)
        precondition(value == "2020-02-03 NEW-42")
        let restarted = MondayLink(directory:root,script:script,corpus:data)
        let latest = try await restarted.begin("latest entry",enabled:true)
        precondition(latest.direct == value && latest.revision == 2)
        try await restarted.finish(latest,answer:value,model:"local-note")
        let next = try await restarted.begin("Continue",enabled:true)
        precondition(next.context.contains(value) && next.context.contains("Hello!"))
        do {
            try await restarted.finish(next,answer:"The PDF is ready.",model:"test-B")
            fatalError("Unverified PDF allowed")
        } catch let e as MondayLinkIssue { precondition(e.code == "PRINT_PDF_UNVERIFIED") }
        try await restarted.finish(next,answer:"Continuing.",model:"test-B")
        let archived = try await restarted.begin("archive: 0077",enabled:true)
        precondition(archived.direct?.contains("Violet train") == true && archived.privateOnly)
        let noMemory = try await restarted.begin("Continue",enabled:false,pinned:"do not include")
        precondition(noMemory.context.isEmpty && noMemory.revision == 0)
        try await restarted.finish(noMemory,answer:"OK",model:"test-C")
        let end = try await restarted.begin("Hi",enabled:true)
        precondition(end.revision == 4 && end.context.isEmpty)
        try Data("broken".utf8).write(to:root.appendingPathComponent("local-v1.json"))
        do {
            _ = try await restarted.begin("Hi",enabled:true)
            fatalError("Corrupt state accepted")
        } catch let e as MondayLinkIssue { precondition(e.code == "state") }
        print("MondayLink macOS JavaScriptCore tests passed, synthetic data only")
    }
}
