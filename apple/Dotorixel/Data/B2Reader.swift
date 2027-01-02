import Foundation

/// Serial intake for private B2 candidates. The caller supplies the core's
/// working budget after reserving room for the workspace and FFI transfers.
actor B2Reader {
    static let shared = B2Reader()
    private init() {}

    func read(_ url: URL, workingBytes: UInt64 = .max) async throws -> B2Candidate {
        let input = B2Input(workingBytes: workingBytes)
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }

            // Never trust a reported length. Probe one excess byte at the cap.
            var remaining = 64 * 1024 * 1024
            while let chunk = try file.read(upToCount: min(256 * 1024, remaining + 1)), !chunk.isEmpty {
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
