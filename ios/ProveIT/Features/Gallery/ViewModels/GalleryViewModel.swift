import Foundation

/// View model for the gallery
@MainActor
final class GalleryViewModel: ObservableObject {
    
    // MARK: - Published Properties
    
    @Published private(set) var captures: [Capture] = []
    @Published private(set) var isLoading = false
    @Published private(set) var hasMore = true
    @Published var sortOrder: SortOrder = .newest {
        didSet {
            Task { await refresh() }
        }
    }
    
    // MARK: - Types
    
    enum SortOrder {
        case newest, oldest
    }
    
    // MARK: - Properties
    
    private var currentPage = 1
    private let pageSize = 30
    private let apiClient = APIClient.shared
    
    // MARK: - Methods
    
    func loadCaptures() async {
        guard !isLoading else { return }
        
        isLoading = true
        currentPage = 1
        
        do {
            let response = try await apiClient.request(
                .getCaptures(page: currentPage, limit: pageSize),
                responseType: CapturesResponse.self
            )
            
            captures = sortCaptures(response.captures)
            hasMore = response.hasMore
            
        } catch {
            print("Failed to load captures: \(error)")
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
            
            let newCaptures = sortCaptures(response.captures)
            captures.append(contentsOf: newCaptures)
            hasMore = response.hasMore
            
        } catch {
            print("Failed to load more captures: \(error)")
            currentPage -= 1
        }
        
        isLoading = false
    }
    
    func refresh() async {
        currentPage = 1
        hasMore = true
        await loadCaptures()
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

