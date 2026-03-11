import Foundation

/// API error types
enum APIError: LocalizedError {
    case invalidURL
    case invalidResponse
    case unauthorized
    case forbidden(String?)
    case notFound
    case conflict(String)
    case validationFailed([String: [String]])
    case rateLimited
    case serverError(Int)
    case networkError(Error)
    case decodingFailed(Error)
    case unknown(Int)
    
    var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "Invalid URL"
        case .invalidResponse:
            return "Invalid response from server"
        case .unauthorized:
            return "Session expired. Please log in again."
        case .forbidden(let message):
            return message ?? "You don't have permission to perform this action"
        case .notFound:
            return "Resource not found"
        case .conflict(let message):
            return message
        case .validationFailed(let errors):
            let messages = errors.flatMap { $0.value }.joined(separator: ", ")
            return messages.isEmpty ? "Validation failed" : messages
        case .rateLimited:
            return "Too many requests. Please try again later."
        case .serverError(let code):
            return "Server error (\(code)). Please try again later."
        case .networkError(let error):
            return "Network error: \(error.localizedDescription)"
        case .decodingFailed:
            return "Failed to process server response"
        case .unknown(let code):
            return "Unknown error (\(code))"
        }
    }
}

/// Generic error response from server: `{ "error": "message" }`
struct ErrorResponse: Decodable {
    let error: String
    let code: String?
    let reason: String?

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        error = try container.decode(String.self, forKey: .error)
        code = try container.decodeIfPresent(String.self, forKey: .code)
        reason = try container.decodeIfPresent(String.self, forKey: .reason)
    }

    private enum CodingKeys: String, CodingKey {
        case error, code, reason
    }
}

/// Validation error response from server
struct ValidationError: Decodable {
    let errors: [String: [String]]
}

