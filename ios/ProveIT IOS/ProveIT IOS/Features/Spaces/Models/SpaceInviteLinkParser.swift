import Foundation

enum SpaceInviteLinkParser {
    static func inviteToken(from url: URL) -> String? {
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        let components: [String]

        if url.scheme?.lowercased() == "proveit", let host = url.host {
            components = [host] + pathComponents
        } else {
            components = pathComponents
        }

        guard components.count >= 3,
              components[0].lowercased() == "spaces",
              components[1].lowercased() == "invite" else {
            return nil
        }

        let token = components[2].trimmingCharacters(in: .whitespacesAndNewlines)
        return token.isEmpty ? nil : token
    }
}
