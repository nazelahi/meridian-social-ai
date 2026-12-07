// Meridian Social AI — Apple Intelligence (Foundation Models) sidecar.
// Speaks newline-delimited JSON over stdin/stdout so the Node backend can use
// the on-device model without any network or API key.
//
// Protocol (one JSON object per line, both directions):
//   -> {"id":1,"cmd":"availability"}
//   <- {"id":1,"ok":true,"available":true,"model":"system"}
//   -> {"id":2,"cmd":"generate","system":"...","prompt":"..."}
//   <- {"id":2,"ok":true,"text":"..."}
//   <- {"id":2,"ok":false,"error":"..."}

import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

func jsonLine(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

#if canImport(FoundationModels)

func availabilityPayload() -> [String: Any] {
    let model = SystemLanguageModel.default
    switch model.availability {
    case .available:
        return ["available": true, "model": "apple-foundation"]
    case .unavailable(let reason):
        return ["available": false, "reason": String(describing: reason)]
    @unknown default:
        return ["available": false, "reason": "unknown"]
    }
}

func generate(session systemPrompt: String?, prompt: String) async throws -> String {
    let instructions = systemPrompt.flatMap { $0.isEmpty ? nil : $0 }
    let session: LanguageModelSession
    if let instructions {
        session = LanguageModelSession(instructions: instructions)
    } else {
        session = LanguageModelSession()
    }
    let response = try await session.respond(to: prompt)
    return response.content
}

#else

func availabilityPayload() -> [String: Any] {
    ["available": false, "reason": "FoundationModels framework not present in this OS"]
}

func generate(session systemPrompt: String?, prompt: String) async throws -> String {
    throw NSError(domain: "apple-intelligence", code: 1, userInfo: [NSLocalizedDescriptionKey: "FoundationModels not available"])
}

#endif

func handle(line: String) async {
    guard let data = line.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let id = obj["id"] else {
        jsonLine(["ok": false, "error": "malformed request"])
        return
    }

    let cmd = obj["cmd"] as? String ?? ""
    switch cmd {
    case "availability":
        var payload = availabilityPayload()
        payload["id"] = id
        payload["ok"] = true
        jsonLine(payload)

    case "generate":
        let prompt = obj["prompt"] as? String ?? ""
        let system = obj["system"] as? String
        do {
            let text = try await generate(session: system, prompt: prompt)
            jsonLine(["id": id, "ok": true, "text": text])
        } catch {
            jsonLine(["id": id, "ok": false, "error": String(describing: error)])
        }

    case "shutdown":
        jsonLine(["id": id, "ok": true])
        exit(0)

    default:
        jsonLine(["id": id, "ok": false, "error": "unknown command: \(cmd)"])
    }
}

// Sequential request loop: read one line, answer it, repeat.
Task {
    while let line = readLine(strippingNewline: true) {
        await handle(line: line)
    }
    exit(0)
}
dispatchMain()
