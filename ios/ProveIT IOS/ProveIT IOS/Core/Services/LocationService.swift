import Foundation
import CoreLocation
import Combine

/// Service for location tracking during capture
@MainActor
final class LocationService: NSObject, ObservableObject {
    
    // MARK: - Singleton
    
    static let shared = LocationService()
    
    // MARK: - Published Properties
    
    @Published private(set) var currentLocation: CaptureLocation?
    @Published private(set) var authorizationStatus: CLAuthorizationStatus = .notDetermined
    @Published private(set) var isUpdating: Bool = false
    
    // MARK: - Properties
    
    private let locationManager: CLLocationManager
    private var locationContinuation: CheckedContinuation<CaptureLocation?, Never>?
    private var authorizationContinuation: CheckedContinuation<CLAuthorizationStatus, Never>?
    private var locationRequestTask: Task<CaptureLocation?, Never>?
    
    // MARK: - Initialization
    
    override private init() {
        self.locationManager = CLLocationManager()
        super.init()
        
        locationManager.delegate = self
        locationManager.desiredAccuracy = kCLLocationAccuracyBest
        authorizationStatus = locationManager.authorizationStatus
    }
    
    // MARK: - Public Methods
    
    /// Request location permission
    func requestPermission() {
        guard AppConfiguration.Features.locationTracking else { return }
        guard authorizationStatus == .notDetermined else { return }
        locationManager.requestWhenInUseAuthorization()
    }

    /// Request location permission and resume after the system prompt resolves.
    func requestPermissionIfNeeded() async -> CLAuthorizationStatus {
        guard AppConfiguration.Features.locationTracking else { return .denied }

        authorizationStatus = locationManager.authorizationStatus
        guard authorizationStatus == .notDetermined else { return authorizationStatus }

        return await withCheckedContinuation { continuation in
            authorizationContinuation = continuation
            locationManager.requestWhenInUseAuthorization()
        }
    }
    
    private static let locationTimeoutSeconds: UInt64 = 10
    
    /// Warm a one-shot location request without blocking the caller.
    func prefetchCurrentLocationIfNeeded() {
        guard AppConfiguration.Features.locationTracking else { return }
        guard currentLocation == nil else { return }
        guard locationRequestTask == nil else { return }
        
        Task { [weak self] in
            _ = await self?.getCurrentLocation()
        }
    }

    /// Get current location (one-time, with timeout)
    func getCurrentLocation() async -> CaptureLocation? {
        guard AppConfiguration.Features.locationTracking else { return nil }
        
        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            if let locationRequestTask {
                return await locationRequestTask.value
            }
            
            let requestTask = Task { @MainActor [weak self] () -> CaptureLocation? in
                guard let self else { return nil }
                
                return await withTaskGroup(of: CaptureLocation?.self) { group in
                    group.addTask { @MainActor [weak self] in
                        guard let self else { return nil }
                        
                        return await withCheckedContinuation { continuation in
                            self.locationContinuation = continuation
                            self.isUpdating = true
                            self.locationManager.requestLocation()
                        }
                    }
                    group.addTask {
                        try? await Task.sleep(nanoseconds: Self.locationTimeoutSeconds * 1_000_000_000)
                        return nil
                    }
                    
                    let result = await group.next() ?? nil
                    group.cancelAll()
                    await self.completeLocationRequest(with: result)
                    return result
                }
            }
            
            locationRequestTask = requestTask
            let result = await requestTask.value
            locationRequestTask = nil
            return result
        default:
            return nil
        }
    }
    
    /// Check if location is available
    var isLocationAvailable: Bool {
        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            return true
        default:
            return false
        }
    }
    
    private func completeLocationRequest(with location: CaptureLocation?) {
        if let location {
            currentLocation = location
        }
        isUpdating = false
        locationContinuation?.resume(returning: location)
        locationContinuation = nil
    }
}

// MARK: - CLLocationManagerDelegate

extension LocationService: CLLocationManagerDelegate {
    
    nonisolated func locationManager(
        _ manager: CLLocationManager,
        didUpdateLocations locations: [CLLocation]
    ) {
        guard let location = locations.last else { return }
        
        let captureLocation = CaptureLocation(
            latitude: location.coordinate.latitude,
            longitude: location.coordinate.longitude
        )
        
        Task { @MainActor in
            self.completeLocationRequest(with: captureLocation)
        }
    }
    
    nonisolated func locationManager(
        _ manager: CLLocationManager,
        didFailWithError error: Error
    ) {
        Task { @MainActor in
            self.completeLocationRequest(with: nil)
        }
    }
    
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            self.authorizationStatus = manager.authorizationStatus
            self.authorizationContinuation?.resume(returning: manager.authorizationStatus)
            self.authorizationContinuation = nil
        }
    }
}
