import Foundation

actor B2Reader {
    static let shared = B2Reader()
    private init() {}

    func read(_ url: URL, workingBytes: UInt64) async throws -> B2Candidate {
        let input = B2Input(workingBytes: workingBytes)
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }

            var remaining = 64 * 1024 * 1024
            while true {
                let readSizeIncludingOverflowProbe = min(256 * 1024, remaining + 1)
                guard let chunk = try file.read(upToCount: readSizeIncludingOverflowProbe), !chunk.isEmpty else {
                    break
                }
                try Task.checkCancellation()
                try input.append(chunk: chunk)
                remaining -= chunk.count
            }
            let candidate = try input.finish()
            try Task.checkCancellation()
            return candidate
        } onCancel: {
            input.cancel()
        }
    }
}

extension B2NameOrigin {
    var automaticName: AutomaticName? {
        switch self {
        case .custom: nil
        case .pixel(let number): .pixel(Int(number))
        case .reference: .reference
        }
    }
}
