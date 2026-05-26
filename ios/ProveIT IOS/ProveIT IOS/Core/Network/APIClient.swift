import Foundation
import CommonCrypto

/// Main API client for network requests
final class APIClient: Sendable {
    
    // MARK: - Singleton
    
    static let shared = APIClient()
    private static let standardRequestTimeout: TimeInterval = 60
    private static let uploadRequestTimeout: TimeInterval = 300
    
    // MARK: - Properties
    
    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    private let pinningDelegate = CertificatePinningDelegate()
    
    // MARK: - Initialization
    
    private init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = Self.standardRequestTimeout
        config.timeoutIntervalForResource = Self.uploadRequestTimeout
        
        self.session = URLSession(configuration: config, delegate: pinningDelegate, delegateQueue: nil)
        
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
        return try decodeResponse(data, as: T.self)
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
        request.timeoutInterval = Self.uploadRequestTimeout
        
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
        return try decodeResponse(data, as: T.self)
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
                throw APIError.conflict(body.error, body)
            }
            throw APIError.rateLimited
        case 500...599:
            throw APIError.serverError(response.statusCode)
        default:
            throw APIError.unknown(response.statusCode)
        }
    }

    private func decodeResponse<T: Decodable>(_ data: Data, as type: T.Type) throws -> T {
        let payload = data.isEmpty ? Data("{}".utf8) : data

        do {
            return try decoder.decode(T.self, from: payload)
        } catch {
            throw APIError.decodingFailed(error)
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

// MARK: - Pinned URL Session (shared for image loading)

/// A URLSession with certificate pinning enabled, shared for non-API network requests
/// (e.g., image loading). Uses the same pinning delegate as APIClient.
enum PinnedSession {
    static let shared: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        return URLSession(configuration: config, delegate: CertificatePinningDelegate(), delegateQueue: nil)
    }()
}

// MARK: - TLS Certificate Pinning

/// Validates the server's TLS public key against known SPKI SHA-256 hashes.
/// Pins the intermediate and root CAs so leaf certificate rotation is transparent.
/// Only enforced on physical devices for the production API host.
final class CertificatePinningDelegate: NSObject, URLSessionDelegate, Sendable {
    
    private static let pinnedHost = "proveit-app.com"
    
    private static let pinnedPublicKeyHashes: Set<String> = [
        "KEqb8/13mk+Wtd9edMdbZ3FSAKm7GwUILX5TeCCbBRo=", // leaf (proveit-app.com)
        "DxH4tt40L+eduF6szpY6TONlxhZhBd+pJ9wbHlQ2fuw=", // intermediate (Amazon RSA 2048 M01)
        "++MBgDH5WGvL9Bcn5Be30cRcL0f5O+NyoXuWtQdX1aI=", // root (Amazon Root CA 1)
    ]
    
    /// RSA AlgorithmIdentifier: SEQUENCE { OID rsaEncryption, NULL }
    private static let rsaAlgorithmIdentifier = Data([
        0x30, 0x0D,
        0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x01,
        0x05, 0x00,
    ])
    /// EC P-256 AlgorithmIdentifier: SEQUENCE { OID ecPublicKey, OID prime256v1 }
    private static let ecP256AlgorithmIdentifier = Data([
        0x30, 0x13,
        0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01,
        0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07,
    ])
    
    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              challenge.protectionSpace.host == Self.pinnedHost,
              let serverTrust = challenge.protectionSpace.serverTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        
        #if targetEnvironment(simulator)
        completionHandler(.performDefaultHandling, nil)
        return
        #else
        guard let certificateChain = SecTrustCopyCertificateChain(serverTrust) as? [SecCertificate] else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        
        for certificate in certificateChain {
            if let hash = spkiHashBase64(for: certificate),
               Self.pinnedPublicKeyHashes.contains(hash) {
                completionHandler(.useCredential, URLCredential(trust: serverTrust))
                return
            }
        }
        
        completionHandler(.cancelAuthenticationChallenge, nil)
        #endif
    }
    
    /// Computes the SHA-256 hash of the SubjectPublicKeyInfo (SPKI) for a certificate.
    /// Dynamically constructs the ASN.1 SPKI wrapper so it works for any key size.
    private func spkiHashBase64(for certificate: SecCertificate) -> String? {
        guard let publicKey = SecCertificateCopyKey(certificate),
              let attributes = SecKeyCopyAttributes(publicKey) as? [String: Any],
              let keyType = attributes[kSecAttrKeyType as String] as? String else {
            return nil
        }
        
        var error: Unmanaged<CFError>?
        guard let rawKeyData = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
            return nil
        }
        
        let algorithmIdentifier: Data
        if keyType == (kSecAttrKeyTypeRSA as String) {
            algorithmIdentifier = Self.rsaAlgorithmIdentifier
        } else if keyType == (kSecAttrKeyTypeECSECPrimeRandom as String) {
            algorithmIdentifier = Self.ecP256AlgorithmIdentifier
        } else {
            return nil
        }
        
        // BIT STRING = 0x00 (no unused bits) + raw key bytes
        var bitStringPayload = Data([0x00])
        bitStringPayload.append(rawKeyData)
        let bitString = Self.derTLV(tag: 0x03, content: bitStringPayload)
        
        // Outer SEQUENCE = AlgorithmIdentifier + BIT STRING
        var spkiContent = algorithmIdentifier
        spkiContent.append(bitString)
        let spki = Self.derTLV(tag: 0x30, content: spkiContent)
        
        var hash = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        spki.withUnsafeBytes { _ = CC_SHA256($0.baseAddress, CC_LONG(spki.count), &hash) }
        return Data(hash).base64EncodedString()
    }
    
    /// Encodes a DER Tag-Length-Value triplet with proper length encoding.
    private static func derTLV(tag: UInt8, content: Data) -> Data {
        var result = Data([tag])
        let length = content.count
        if length < 0x80 {
            result.append(UInt8(length))
        } else if length < 0x100 {
            result.append(contentsOf: [0x81, UInt8(length)])
        } else {
            result.append(contentsOf: [0x82, UInt8((length >> 8) & 0xFF), UInt8(length & 0xFF)])
        }
        result.append(content)
        return result
    }
}
