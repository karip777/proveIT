import Foundation

enum SpaceInviteLinkParser {
    private struct EncodedInviteCaptures: Codable {
        let captures: [SpaceSharedCapture]
    }

    static func inviteToken(from url: URL) -> String? {
        invite(from: url)?.token
    }

    static func invite(from url: URL) -> SpaceInvitePayload? {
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
        guard !token.isEmpty else { return nil }

        return SpaceInvitePayload(
            token: token,
            sharedCaptures: sharedCaptures(from: url)
        )
    }

    static func encodedSharedCapturesQueryValue(_ captures: [SpaceSharedCapture]) -> String? {
        guard !captures.isEmpty,
              let data = try? JSONEncoder().encode(EncodedInviteCaptures(captures: captures)) else {
            return nil
        }

        return data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func sharedCaptures(from url: URL) -> [SpaceSharedCapture] {
        guard let encodedValue = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?
            .first(where: { $0.name == "c" })?
            .value,
              let data = Data(base64URLEncoded: encodedValue),
              let payload = try? JSONDecoder().decode(EncodedInviteCaptures.self, from: data) else {
            return []
        }

        return payload.captures
    }
}

private extension Data {
    init?(base64URLEncoded value: String) {
        var base64 = value
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")

        let padding = base64.count % 4
        if padding > 0 {
            base64 += String(repeating: "=", count: 4 - padding)
        }

        self.init(base64Encoded: base64)
    }
}
