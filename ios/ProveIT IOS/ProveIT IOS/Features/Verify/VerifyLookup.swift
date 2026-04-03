import Foundation

enum VerifyLookup {
    static func url(rawQuery: String, appBaseUrl: String = AppConfiguration.appBaseURL) -> URL? {
        let query = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return nil }

        guard var components = URLComponents(string: appBaseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))) else {
            return nil
        }

        let existingSegments = components.path
            .split(separator: "/")
            .map(String.init)
        components.path = "/" + (existingSegments + ["lookup"]).joined(separator: "/")
        components.queryItems = [
            URLQueryItem(name: "q", value: query)
        ]
        return components.url
    }
}
