/** Maps Auth.js / NextAuth `error` query params to user-facing copy. */
export function getAuthErrorMessage(error: string | undefined): string {
  if (!error) return "";
  switch (error) {
    case "CredentialsSignin":
      return "Invalid email or password.";
    case "OAuthAccountNotLinked":
      return (
        "This email is already used with a different sign-in method. " +
        "Try signing in with email and password, or use Google with an account that matches how you first signed up."
      );
    case "OAuthSignin":
    case "OAuthCallback":
    case "OAuthCreateAccount":
      return "Google sign-in failed. Please try again.";
    case "AccessDenied":
      return "Access was denied. You may have cancelled the Google prompt.";
    case "Configuration":
      return "Server configuration error. Check NEXTAUTH_URL and OAuth credentials.";
    default:
      return "Something went wrong. Please try again.";
  }
}
