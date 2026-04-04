import Combine
import Foundation

@MainActor
final class VerifyViewModel: ObservableObject {
    enum ScreenState: Equatable {
        case lookup
        case notFound(query: String, isError: Bool)
        case detail(PublicVerification)
    }

    @Published var query = ""
    @Published private(set) var isLoading = false
    @Published private(set) var screenState: ScreenState = .lookup

    private let apiClient = APIClient.shared

    func submit() async {
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedQuery.isEmpty else { return }

        query = trimmedQuery
        isLoading = true
        defer { isLoading = false }

        do {
            let lookup = try await apiClient.request(
                .lookupVerification(query: trimmedQuery),
                responseType: VerificationLookupResponse.self
            )

            let verification = try await apiClient.request(
                .getPublicVerification(id: lookup.match.id),
                responseType: PublicVerification.self
            )

            screenState = .detail(verification)
        } catch let error as APIError {
            switch error {
            case .notFound:
                screenState = .notFound(query: trimmedQuery, isError: false)
            default:
                screenState = .notFound(query: trimmedQuery, isError: true)
            }
        } catch {
            screenState = .notFound(query: trimmedQuery, isError: true)
        }
    }

    func resetToLookup() {
        screenState = .lookup
    }
}
