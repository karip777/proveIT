import SwiftUI

/// Gallery view showing all user captures
struct GalleryView: View {
    @StateObject private var viewModel = GalleryViewModel()
    @State private var selectedCapture: Capture?
    
    private let columns = [
        GridItem(.flexible(), spacing: 2),
        GridItem(.flexible(), spacing: 2),
        GridItem(.flexible(), spacing: 2)
    ]
    
    var body: some View {
        NavigationStack {
            Group {
                if viewModel.isLoading && viewModel.captures.isEmpty {
                    loadingView
                } else if viewModel.captures.isEmpty {
                    emptyView
                } else {
                    capturesGrid
                }
            }
            .navigationTitle("My Captures")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Menu {
                        Button {
                            viewModel.sortOrder = .newest
                        } label: {
                            Label("Newest First", systemImage: viewModel.sortOrder == .newest ? "checkmark" : "")
                        }
                        
                        Button {
                            viewModel.sortOrder = .oldest
                        } label: {
                            Label("Oldest First", systemImage: viewModel.sortOrder == .oldest ? "checkmark" : "")
                        }
                    } label: {
                        Image(systemName: "arrow.up.arrow.down")
                    }
                }
            }
            .refreshable {
                await viewModel.refresh()
            }
            .sheet(item: $selectedCapture) { capture in
                CaptureDetailView(capture: capture)
            }
        }
        .task {
            await viewModel.loadCaptures()
        }
    }
    
    // MARK: - Loading View
    
    private var loadingView: some View {
        VStack(spacing: 16) {
            ProgressView()
            Text("Loading captures...")
                .foregroundStyle(.secondary)
        }
    }
    
    // MARK: - Empty View
    
    private var emptyView: some View {
        ContentUnavailableView {
            Label("No Captures Yet", systemImage: "camera")
        } description: {
            Text("Start capturing verified moments with the camera.")
        }
    }
    
    // MARK: - Captures Grid
    
    private var capturesGrid: some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: 2) {
                ForEach(viewModel.captures) { capture in
                    CaptureGridItem(capture: capture)
                        .onTapGesture {
                            selectedCapture = capture
                        }
                }
                
                // Load more indicator
                if viewModel.hasMore {
                    Color.clear
                        .frame(height: 50)
                        .onAppear {
                            Task {
                                await viewModel.loadMore()
                            }
                        }
                }
            }
        }
    }
}

// MARK: - Capture Grid Item

struct CaptureGridItem: View {
    let capture: Capture
    
    var body: some View {
        GeometryReader { geometry in
            AsyncImage(url: URL(string: capture.fileUrl)) { phase in
                switch phase {
                case .empty:
                    Rectangle()
                        .fill(Color(.systemGray5))
                        .overlay {
                            ProgressView()
                        }
                case .success(let image):
                    image
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: geometry.size.width, height: geometry.size.width)
                        .clipped()
                case .failure:
                    Rectangle()
                        .fill(Color(.systemGray5))
                        .overlay {
                            Image(systemName: "photo")
                                .foregroundStyle(.secondary)
                        }
                @unknown default:
                    EmptyView()
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.width)
            .overlay(alignment: .bottomTrailing) {
                verificationBadge
                    .padding(6)
            }
        }
        .aspectRatio(1, contentMode: .fit)
    }
    
    @ViewBuilder
    private var verificationBadge: some View {
        switch capture.verificationStatus {
        case .verified:
            Image(systemName: "checkmark.shield.fill")
                .font(.caption)
                .foregroundColor(.green)
                .padding(4)
                .background(.ultraThinMaterial, in: Circle())
        case .pending:
            Image(systemName: "clock.fill")
                .font(.caption)
                .foregroundColor(.orange)
                .padding(4)
                .background(.ultraThinMaterial, in: Circle())
        case .failed:
            Image(systemName: "xmark.shield.fill")
                .font(.caption)
                .foregroundColor(.red)
                .padding(4)
                .background(.ultraThinMaterial, in: Circle())
        case .expired:
            EmptyView()
        }
    }
}

#Preview {
    GalleryView()
}

