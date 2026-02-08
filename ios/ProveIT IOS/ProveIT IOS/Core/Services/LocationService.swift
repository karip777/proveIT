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
        locationManager.requestWhenInUseAuthorization()
    }
    
    /// Get current location (one-time)
    func getCurrentLocation() async -> CaptureLocation? {
        guard AppConfiguration.Features.locationTracking else { return nil }
        
        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            return await withCheckedContinuation { continuation in
                self.locationContinuation = continuation
                self.isUpdating = true
                self.locationManager.requestLocation()
            }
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
            self.currentLocation = captureLocation
            self.isUpdating = false
            self.locationContinuation?.resume(returning: captureLocation)
            self.locationContinuation = nil
        }
    }
    
    nonisolated func locationManager(
        _ manager: CLLocationManager,
        didFailWithError error: Error
    ) {
        Task { @MainActor in
            self.isUpdating = false
            self.locationContinuation?.resume(returning: nil)
            self.locationContinuation = nil
        }
    }
    
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            self.authorizationStatus = manager.authorizationStatus
        }
    }
}

