# Spaces Invite Customer States

Spaces invite links are shared as `https://proveit-app.com/spaces/invite/{token}`. That is the supported iOS Universal Links shape: messaging apps can detect it as a normal link, iOS can open the installed app through the associated-domain entitlement and AASA file, and the same URL can fall back to the App Store when the app is not installed.

## App Not Installed

- The public invite page is served by the backend at `https://proveit-app.com/spaces/invite/{token}`.
- If the app is not installed, iOS opens the page in the browser.
- The page redirects to the App Store listing for ProveIT and also shows a manual download button.

## App Installed, No Session Yet

- The invite URL is parsed by the app.
- The app starts the same anonymous "Get Started" path automatically.
- The invited space is added as a local placeholder and the app opens Spaces.
- The user can view the invited space, but the top-right action remains `Activate Spaces`.
- Tapping `Activate Spaces` shows the same verified-account-required alert as Profile.

## App Installed, Anonymous Session

- The invite URL opens Spaces directly.
- The invited space is added as a local placeholder and selected.
- The user can view the invited space.
- The top-right `Activate Spaces` action remains blocked until the user creates a fully verified account.

## App Installed, Created Account, Spaces Not Activated

- The invite URL opens Spaces directly.
- The invited space is added as a local placeholder and selected.
- The top-right action is `Activate Spaces`.
- Tapping it opens the Spaces terms screen; accepting activates Spaces.

## App Installed, Created Account, Spaces Activated

- The invite URL opens Spaces directly.
- The invited space is added as a local placeholder and selected.
- The top-right action is `New Space`.
- The user can create additional Spaces.

## Capture Detail, No Spaces Tab

- Users who have not activated Spaces and have not accepted a Space invite do not see the Spaces tab.
- Capture detail never exposes `Add to Space` in this state, regardless of whether the capture is local, verifying, or verified.

## Capture Detail, Spaces Tab With No Spaces

- Users can reach the Spaces tab after activation or an invite.
- If there are no local Space records, capture detail still hides `Add to Space` because there is no destination.

## Capture Detail, Active Or Invited Spaces

- Capture detail shows `Add to Space` for local captures before verification and verified captures after verification.
- Tapping `Add to Space` presents the user's available Spaces and marks Spaces that already contain that capture.
- Selecting an unfrozen Space stores the capture ID on the Space and the Space detail view shows the capture.
- Frozen Spaces are visible in the picker but cannot receive new captures until they are unfrozen.

## Space Creator

- Locally created Spaces are marked with creator permissions.
- Creators see Space detail actions for `Invite` and `Freeze` / `Unfreeze`.
- Invite links include a compact snapshot of the Space's verified capture references so invited users can see public verified captures on first open.

## Invited Participant

- Accepted invite Spaces are marked as participant access.
- Participants can view the Space and its public verified capture references.
- Participants do not see the Space detail actions section, so they cannot invite, freeze, or unfreeze that Space.

## Shared Verified Captures

- Adding a local, unverified capture stores the local capture ID on the Space.
- When that capture becomes verified, the Space records its public verification ID as a shared capture reference.
- Shared invite links carry those verified references so a newly invited anonymous or signed-in participant can open the Space and see the verified captures even without the original local file.
- Shared capture rows open the public verification page for the capture.

## Profile, Spaces Activated

- Profile shows `Open Spaces` as a normal list row with the same visual weight as the surrounding profile actions.
- The row opens the Spaces tab without repeating terms acceptance.

## Current Local Placeholder Behavior

The app does not yet have backend-backed Spaces membership. Until that exists, an invite token creates or reuses a local `Invited Space` record keyed by the token and carries public verified capture references in the shared link. This preserves the link flow, role behavior, first-view verified capture visibility, and app navigation contract without inventing a partial server membership API in the iOS feature branch.

## Invite Link Implementation Notes

- The app keeps parsing `proveit://spaces/invite/{token}` for backwards compatibility and for the web fallback page's explicit open action.
- New shared links must use `https://proveit-app.com/spaces/invite/{token}` because custom URL schemes are not reliably linkified by messaging apps such as WhatsApp.
- iOS delivers Universal Links through `NSUserActivityTypeBrowsingWeb`, so the SwiftUI app handles both `onOpenURL` and `onContinueUserActivity`.
