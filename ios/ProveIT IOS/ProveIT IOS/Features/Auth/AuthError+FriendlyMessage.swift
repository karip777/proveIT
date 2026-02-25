import Supabase

extension AuthError {
    /// User-facing message derived from the Supabase error code.
    var friendlyMessage: String {
        switch errorCode {
        case .invalidCredentials:
            return "Incorrect email or password."
        case .emailNotConfirmed:
            return "Please confirm your email before signing in. Check your inbox."
        case .userNotFound:
            return "No account found with that email. Try signing up instead."
        case .userAlreadyExists, .emailExists:
            return "An account with this email already exists. Try signing in."
        case .weakPassword:
            return "Password is too weak. Use at least 8 characters with a mix of letters and numbers."
        case .overRequestRateLimit, .overEmailSendRateLimit:
            return "Too many attempts. Please wait a moment and try again."
        case .userBanned:
            return "This account has been suspended."
        case .signupDisabled:
            return "Sign-up is currently disabled."
        case .validationFailed:
            return "Please enter a valid email address."
        default:
            return message
        }
    }
}
