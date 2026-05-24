# Spaces Invite Customer States

Spaces invite links use `https://proveit-app.com/spaces/invite/{token}` as the shared URL.

## App Not Installed

- The public invite page is served by the backend.
- iOS Universal Links can open the app when it is installed.
- If the app is not installed, the page falls back to the App Store listing for ProveIT.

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

## Current Local Placeholder Behavior

The app does not yet have backend-backed Spaces membership. Until that exists, an invite token creates or reuses a local `Invited Space` record keyed by the token. This preserves the link flow and app navigation contract without inventing server APIs in the iOS feature branch.
