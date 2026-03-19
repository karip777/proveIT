import Foundation
import Combine

/// View model for the gallery
@MainActor
final class GalleryViewModel: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published private(set) var captures: [Capture] = []
    @Published private(set) var isLoading = false
    @Published private(set) var hasMore = true
    @Published private(set) var error: GalleryError?
    @Published var sortOrder: SortOrder = .newest {
        didSet {
            Task { await refresh() }
        }
    }
    
    // MARK: - Types
    
    enum SortOrder {
        case newest, oldest
    }
    
    enum GalleryError: LocalizedError {
        case loadFailed(String)
        case deleteFailed(String)
        
        var errorDescription: String? {
            switch self {
            case .loadFailed(let message):
                return message
            case .deleteFailed(let message):
                return message
            }
        }
    }
    
    // MARK: - Properties
    
    private var currentPage = 1
    private let pageSize = 30
    private let apiClient = APIClient.shared
    
    // MARK: - Methods
    
    func loadCaptures() async {
        guard !isLoading else { return }
        
        isLoading = true
        error = nil
        currentPage = 1
        
        do {
            let response = try await apiClient.request(
                .getCaptures(page: currentPage, limit: pageSize),
                responseType: CapturesResponse.self
            )
            
            captures = sortCaptures(response.captures)
            hasMore = response.hasMore
            
        } catch let apiError as APIError {
            self.error = .loadFailed(apiError.localizedDescription)
        } catch {
            self.error = .loadFailed("Failed to load captures")
        }
        
        isLoading = false
    }
    
    func loadMore() async {
        guard !isLoading, hasMore else { return }
        
        isLoading = true
        currentPage += 1
        
        do {
            let response = try await apiClient.request(
                .getCaptures(page: currentPage, limit: pageSize),
                responseType: CapturesResponse.self
            )
            
            // Deduplicate
            let existingIds = Set(captures.map(\.id))
            let newCaptures = response.captures.filter { !existingIds.contains($0.id) }
            
            captures.append(contentsOf: sortCaptures(newCaptures))
            hasMore = response.hasMore
            
        } catch {
            currentPage -= 1
            #if DEBUG
            print("Failed to load more captures: \(error)")
            #endif
        }
        
        isLoading = false
    }
    
    func refresh() async {
        currentPage = 1
        hasMore = true
        await loadCaptures()
    }
    
    /// Removes a capture from the local list (optimistic update)
    func removeCapture(_ capture: Capture) {
        captures.removeAll { $0.id == capture.id }
    }
    
    /// Deletes a capture from the server
    func deleteCapture(_ capture: Capture) async -> Bool {
        do {
            _ = try await apiClient.request(
                .deleteCapture(id: capture.id),
                responseType: EmptyResponse.self
            )
            
            // Remove from local list
            removeCapture(capture)
            return true
            
        } catch let apiError as APIError {
            self.error = .deleteFailed(apiError.localizedDescription)
            return false
        } catch {
            self.error = .deleteFailed("Failed to delete capture")
            return false
        }
    }
    
    func clearError() {
        error = nil
    }
    
    private func sortCaptures(_ captures: [Capture]) -> [Capture] {
        switch sortOrder {
        case .newest:
            return captures.sorted { $0.capturedAt > $1.capturedAt }
        case .oldest:
            return captures.sorted { $0.capturedAt < $1.capturedAt }
        }
    }
}

