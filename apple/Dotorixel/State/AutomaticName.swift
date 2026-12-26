import Foundation

enum AutomaticName: Equatable {
    case title(Int)
    case pixel(Int)
    case reference

    var resource: LocalizedStringResource {
        switch self {
        case .title(let number): "Untitled \(number)"
        case .reference: "Reference"
        case .pixel(let number): "Layer \(number)"
        }
    }

    func display(in locale: Locale) -> String {
        var localized = resource
        localized.locale = locale
        return String(localized: localized)
    }

    /// Compare generated candidates in every supported language. A literal
    /// can block a number without ever acquiring automatic provenance.
    static func availableNumber(
        startingAt first: Int, avoiding names: Set<String>, for makeName: (Int) -> AutomaticName
    ) -> Int {
        let locales = ["en", "ko", "ja"].map { Locale(identifier: $0) }
        var number = first
        while locales.contains(where: { names.contains(makeName(number).display(in: $0)) }) {
            number += 1
        }
        return number
    }
}
