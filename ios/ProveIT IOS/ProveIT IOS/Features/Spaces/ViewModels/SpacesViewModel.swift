import Combine
import Foundation

protocol SpaceStoring {
    var changes: AnyPublisher<Void, Never> { get }

    func loadSpaces() -> [UserSpace]
    func saveSpaces(_ spaces: [UserSpace])
}

extension SpaceStoring {
    var changes: AnyPublisher<Void, Never> {
        Empty().eraseToAnyPublisher()
    }
}

final class LocalSpaceStore: SpaceStoring {
    static let shared = LocalSpaceStore()

    private let userDefaults: UserDefaults
    private let storageKey = "proveit.spaces"
    private let changesSubject = PassthroughSubject<Void, Never>()

    var changes: AnyPublisher<Void, Never> {
        changesSubject.eraseToAnyPublisher()
    }

    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
    }

    func loadSpaces() -> [UserSpace] {
        guard let data = userDefaults.data(forKey: storageKey) else { return [] }
        return (try? JSONDecoder().decode([UserSpace].self, from: data)) ?? []
    }

    func saveSpaces(_ spaces: [UserSpace]) {
        guard let data = try? JSONEncoder().encode(spaces) else { return }
        userDefaults.set(data, forKey: storageKey)
        changesSubject.send()
    }
}

@MainActor
final class SpacesViewModel: ObservableObject {
    @Published private(set) var spaces: [UserSpace]

    private let store: SpaceStoring
    private var cancellables: Set<AnyCancellable> = []

    convenience init() {
        self.init(store: LocalSpaceStore.shared)
    }

    init(store: SpaceStoring) {
        self.store = store
        self.spaces = store.loadSpaces()
        store.changes
            .sink { [weak self] in
                self?.reloadSpaces()
            }
            .store(in: &cancellables)
    }

    func createSpace(name: String) -> UserSpace? {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else { return nil }

        let space = UserSpace(name: trimmedName)
        spaces.insert(space, at: 0)
        persist()
        return space
    }

    func space(withID id: UserSpace.ID) -> UserSpace? {
        spaces.first { $0.id == id }
    }

    func inviteURL(for space: UserSpace) -> URL {
        URL(string: "https://proveit-app.com/spaces/invite/\(space.inviteToken)")!
    }

    @discardableResult
    func acceptInvite(token: String) -> UserSpace {
        if let existing = spaces.first(where: { $0.inviteToken == token }) {
            return existing
        }

        let space = UserSpace(name: "Invited Space", inviteToken: token)
        spaces.insert(space, at: 0)
        persist()
        return space
    }

    @discardableResult
    func toggleFrozen(spaceID: UserSpace.ID) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }) else { return nil }
        spaces[index].isFrozen.toggle()
        persist()
        return spaces[index]
    }

    func containsCapture(_ captureID: String, in spaceID: UserSpace.ID) -> Bool {
        space(withID: spaceID)?.captureIDs.contains(captureID) == true
    }

    @discardableResult
    func addCapture(_ captureID: String, to spaceID: UserSpace.ID) -> UserSpace? {
        guard let index = spaces.firstIndex(where: { $0.id == spaceID }),
              !spaces[index].isFrozen else {
            return nil
        }

        guard !spaces[index].captureIDs.contains(captureID) else {
            return spaces[index]
        }

        spaces[index].captureIDs.insert(captureID, at: 0)
        persist()
        return spaces[index]
    }

    private func persist() {
        store.saveSpaces(spaces)
    }

    private func reloadSpaces() {
        spaces = store.loadSpaces()
    }
}
