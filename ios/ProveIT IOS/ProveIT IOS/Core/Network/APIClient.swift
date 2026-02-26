import Foundation

/// Main API client for network requests
final class APIClient: Sendable {
    
    // MARK: - Singleton
    
    static let shared = APIClient()
    
    // MARK: - Properties
    
    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    
    // MARK: - Initialization
    
    private init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        
        self.session = URLSession(configuration: config)
        
        self.decoder = JSONDecoder()
        self.decoder.keyDecodingStrategy = .convertFromSnakeCase
        self.decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let dateString = try container.decode(String.self)
            
            // Try ISO8601 with fractional seconds first (server format)
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = formatter.date(from: dateString) {
                return date
            }
            
            // Fallback to standard ISO8601 without fractional seconds
            formatter.formatOptions = [.withInternetDateTime]
            if let date = formatter.date(from: dateString) {
                return date
            }
            
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Cannot decode date: \(dateString)"
            )
        }
        
        self.encoder = JSONEncoder()
        self.encoder.keyEncodingStrategy = .convertToSnakeCase
        self.encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            try container.encode(formatter.string(from: date))
        }
    }
    
    // MARK: - Public Methods
    
    func request<T: Decodable>(
        _ endpoint: APIEndpoint,
        responseType: T.Type
    ) async throws -> T {
        let request = try await buildRequest(for: endpoint)
        
        print("🌐 APIClient: \(request.httpMethod ?? "GET") \(request.url?.absoluteString ?? "nil")")
        
        let (data, response) = try await session.data(for: request)
        
        guard let httpResponse = response as? HTTPURLResponse else {
            print("🌐 APIClient: Invalid response (not HTTP)")
            throw APIError.invalidResponse
        }
        
        print("🌐 APIClient: Response status \(httpResponse.statusCode)")
        
        try validateResponse(httpResponse, data: data)
        
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            print("🌐 APIClient: Decoding error: \(error)")
            print("🌐 APIClient: Response data: \(String(data: data, encoding: .utf8) ?? "nil")")
            throw APIError.decodingFailed(error)
        }
    }
    
    func upload<T: Decodable>(
        _ endpoint: APIEndpoint,
        fileData: Data,
        fileName: String,
        mimeType: String,
        additionalFields: [String: String] = [:],
        responseType: T.Type,
        onProgress: ((Double) -> Void)? = nil
    ) async throws -> T {
        var request = try await buildRequest(for: endpoint)
        
        let boundary = UUID().uuidString
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        
        var body = Data()
        
        // Add file
        body.appendString("--\(boundary)\r\n")
        body.appendString("Content-Disposition: form-data; name=\"file\"; filename=\"\(fileName)\"\r\n")
        body.appendString("Content-Type: \(mimeType)\r\n\r\n")
        body.append(fileData)
        body.appendString("\r\n")
        
        // Add additional fields
        for (key, value) in additionalFields {
            body.appendString("--\(boundary)\r\n")
            body.appendString("Content-Disposition: form-data; name=\"\(key)\"\r\n\r\n")
            body.appendString(value)
            body.appendString("\r\n")
        }
        
        body.appendString("--\(boundary)--\r\n")
        
        request.httpBody = body
        
        let (data, response) = try await session.data(for: request)
        
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        
        try validateResponse(httpResponse, data: data)
        
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            print("Upload decode error: \(error)")
            print("Response data: \(String(data: data, encoding: .utf8) ?? "nil")")
            throw APIError.decodingFailed(error)
        }
    }
    
    // MARK: - Private Methods
    
    private func buildRequest(for endpoint: APIEndpoint) async throws -> URLRequest {
        guard let url = URL(string: AppConfiguration.baseURL + endpoint.path) else {
            throw APIError.invalidURL
        }
        
        var request = URLRequest(url: url)
        request.httpMethod = endpoint.method.rawValue
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("ProveIT-iOS/\(AppConfiguration.appVersion)", forHTTPHeaderField: "User-Agent")
        
        // Add auth token if available - must access MainActor property properly
        if endpoint.requiresAuth {
            let token = await MainActor.run { AuthManager.shared.accessToken }
            if let token = token {
                request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                print("🔐 Auth token attached to request")
            } else {
                print("⚠️ No auth token available for authenticated request")
            }
        }
        
        // Add body if present
        if let body = endpoint.body {
            request.httpBody = try encoder.encode(body)
        }
        
        return request
    }
    
    private func validateResponse(_ response: HTTPURLResponse, data: Data) throws {
        switch response.statusCode {
        case 200...299:
            return
        case 401:
            throw APIError.unauthorized
        case 403:
            throw APIError.forbidden
        case 404:
            throw APIError.notFound
        case 409:
            let message = (try? decoder.decode(ErrorResponse.self, from: data))?.error ?? "Conflict"
            throw APIError.conflict(message)
        case 422:
            if let error = try? decoder.decode(ValidationError.self, from: data) {
                throw APIError.validationFailed(error.errors)
            }
            throw APIError.validationFailed([:])
        case 429:
            if let body = try? decoder.decode(ErrorResponse.self, from: data) {
                throw APIError.conflict(body.error)
            }
            throw APIError.rateLimited
        case 500...599:
            throw APIError.serverError(response.statusCode)
        default:
            throw APIError.unknown(response.statusCode)
        }
    }
}

// MARK: - Data Extension

private extension Data {
    mutating func appendString(_ string: String) {
        if let data = string.data(using: .utf8) {
            append(data)
        }
    }
}
