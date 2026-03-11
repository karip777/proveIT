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
        config.timeoutIntervalForRequest = 60
        config.timeoutIntervalForResource = 300
        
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
        do {
            return try await performRequest(endpoint, responseType: responseType)
        } catch APIError.unauthorized where endpoint.requiresAuth {
            try await refreshToken()
            return try await performRequest(endpoint, responseType: responseType)
        }
    }
    
    private func performRequest<T: Decodable>(
        _ endpoint: APIEndpoint,
        responseType: T.Type
    ) async throws -> T {
        let request = try await buildRequest(for: endpoint)
        
        let (data, response) = try await session.data(for: request)
        
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        
        try validateResponse(httpResponse, data: data)
        
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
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
        do {
            return try await performUpload(endpoint, fileData: fileData, fileName: fileName,
                                           mimeType: mimeType, additionalFields: additionalFields,
                                           responseType: responseType)
        } catch APIError.unauthorized where endpoint.requiresAuth {
            try await refreshToken()
            return try await performUpload(endpoint, fileData: fileData, fileName: fileName,
                                           mimeType: mimeType, additionalFields: additionalFields,
                                           responseType: responseType)
        }
    }
    
    private func performUpload<T: Decodable>(
        _ endpoint: APIEndpoint,
        fileData: Data,
        fileName: String,
        mimeType: String,
        additionalFields: [String: String],
        responseType: T.Type
    ) async throws -> T {
        var request = try await buildRequest(for: endpoint)
        
        let boundary = UUID().uuidString
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        
        var body = Data()
        
        body.appendString("--\(boundary)\r\n")
        body.appendString("Content-Disposition: form-data; name=\"file\"; filename=\"\(fileName)\"\r\n")
        body.appendString("Content-Type: \(mimeType)\r\n\r\n")
        body.append(fileData)
        body.appendString("\r\n")
        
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
        
        return try decoder.decode(T.self, from: data)
    }
    
    private func refreshToken() async throws {
        try await AuthManager.shared.refreshSession()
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
            if let body = try? decoder.decode(ErrorResponse.self, from: data), !body.error.isEmpty {
                if body.code == "ACCOUNT_SUSPENDED" {
                    let reason = body.reason
                    Task { @MainActor in
                        AuthManager.shared.handleSuspension(reason: reason)
                    }
                }
                throw APIError.forbidden(body.error)
            }
            throw APIError.forbidden(nil)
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
