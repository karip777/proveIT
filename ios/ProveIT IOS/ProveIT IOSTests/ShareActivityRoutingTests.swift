import XCTest
import UIKit
@testable import ProveIT_IOS

final class ShareActivityRoutingTests: XCTestCase {
    func testInstagramActivitiesSuppressCaption() {
        XCTAssertTrue(
            ShareActivityRouting.suppressesCaption(
                for: UIActivity.ActivityType("com.burbn.instagram.shareextension")
            )
        )
    }
    
    func testNonInstagramActivitiesKeepCaption() {
        XCTAssertFalse(
            ShareActivityRouting.suppressesCaption(
                for: UIActivity.ActivityType("net.whatsapp.WhatsApp.ShareExtension")
            )
        )
        XCTAssertFalse(
            ShareActivityRouting.suppressesCaption(
                for: UIActivity.ActivityType("com.facebook.Messenger.ShareExtension")
            )
        )
        XCTAssertFalse(ShareActivityRouting.suppressesCaption(for: nil))
    }
}
