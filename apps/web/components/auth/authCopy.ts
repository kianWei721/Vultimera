"use client"

import { createContext } from "react"
import { AUTH_MESSAGE, AUTH_UI_COPY, ERROR_MESSAGE, PASSWORD_MIN_LENGTH, RECOVERY_MESSAGE, SESSION_REASON_MESSAGE } from "@moto/shared"

export type AuthLocale = "zh-CN" | "en"
export const AuthLocaleContext = createContext<AuthLocale>("zh-CN")

export const policyPaths = ["terms", "privacy", "ai-guidelines"] as const
export type PolicyPath = typeof policyPaths[number]

// 协议从表单另开标签页，随链接传递显示语言，不传递账号或回跳参数。
export function policyHref(path: PolicyPath, locale: AuthLocale) {
  return `/${path}${locale === "en" ? "?lang=en" : ""}`
}

export const authCopy = {
  "zh-CN": AUTH_UI_COPY,
  en: {
    loginWelcome: "Welcome back",
    loginWorkspace: "Sign in to your Vultimera imaging workspace",
    loginLanguage: "Change language",
    loginHeading: "Sign in",
    loginTabPassword: "Password",
    loginTabSms: "Code sign-in",
    contactLabel: "Phone or email",
    passwordLabel: "Password",
    passwordPlaceholder: "Enter password",
    showPasswordLabel: "Show password",
    hidePasswordLabel: "Hide password",
    loginCodePlaceholder: "6-digit code",
    loginCodeSent: "If this account is eligible, check your phone or inbox for a code. It expires in 5 minutes.",
    rememberAccount: "Remember account",
    forgotPasswordButton: "Forgot password?",
    recoveryHeading: "Reset password",
    recoverySubtitle: "Verify the phone or email on your account",
    recoveryMethod: "Verification method",
    recoveryPhone: "Phone",
    recoveryEmail: "Email",
    recoveryPhoneInput: "Mainland China phone number",
    recoveryEmailInput: "Registered email address",
    recoveryCode: "6-digit code",
    recoverySend: "Send code",
    recoverySending: "Sending…",
    recoveryResend: "Resend",
    recoveryWait: (seconds: number) => `Resend in ${seconds}s`,
    recoveryHint: "Your code expires in 5 minutes. Keep it private.",
    recoverySent: "If eligible, check for your code. It expires in 5 minutes. Resending replaces your previous code.",
    recoveryVerify: "Verify code",
    recoveryChecking: "Verifying…",
    recoveryVerified: "Verified. Set a new password within 5 minutes.",
    recoveryPassword: (min: number) => `New password (${min}+ chars)`,
    recoveryConfirm: "Confirm new password",
    recoverySubmit: "Reset password",
    recoverySaving: "Resetting…",
    recoveryRestart: "Verify again",
    recoveryNewCode: "This code has already been used. Request a new code.",
    recoveryDone: "Password reset",
    recoverySuccess: "Your old sessions have ended. Sign in with your new password.",
    loginSubmit: "Sign in",
    loginSubmitting: "Signing in…",
    noAccountPrefix: "No account?",
    registerNow: "Sign up",
    registerWelcome: "Join Vultimera",
    registerWorkspace: "Create your imaging account",
    nicknameLabel: "Nickname",
    nicknamePlaceholder: "Enter a nickname",
    registerPassword: (min: number) => `Password (${min}+ chars)`,
    registerSubmit: "Create account",
    registerCodeSent: "If you can register, look for a code valid for 5 minutes. Already registered? Sign in below.",
    registerSubmitting: "Creating account…",
    existingAccountPrefix: "Already registered?",
    toLoginButton: "Sign in",
    agreementPrefix: "I agree to the",
    agreementTerms: "Terms of use",
    agreementSeparator: ", ",
    agreementPrivacy: "Privacy policy",
    agreementAnd: "and",
    agreementAiGuidelines: "AI guidelines",
    agreementSuffix: ". I understand that portraits and other sensitive data are processed to generate images.",
    footerTerms: "Terms of use",
    footerPrivacy: "Privacy policy",
    pauseLoginMotion: "Pause motion",
    playLoginMotion: "Play motion",
    humanVerifyIdle: "Click to verify you’re human",
    humanVerifyChecking: "Verifying…",
    humanVerifySuccess: "Verified",
    humanVerifyFailed: "Verification failed. Try again",
  },
} as const

// 仅在渲染时翻译，语言切换保留已有的验证状态、输入值与提示。
const notices = new Map<string, string>([
  [AUTH_UI_COPY.registerCodeRequired, "Request a sign-up code first."],
  [RECOVERY_MESSAGE.invalidContact, "Enter your registered mainland China phone number or email."],
  [RECOVERY_MESSAGE.invalidCode, "Invalid or expired code. Check the code or request another one."],
  [RECOVERY_MESSAGE.codeRequired, "Enter the 6-digit code you received."],
  [RECOVERY_MESSAGE.expired, "Verification has expired. Please verify again."],
  [RECOVERY_MESSAGE.unavailable, "Verification is unavailable. Try later or contact your administrator."],
  [RECOVERY_MESSAGE.failed, "Could not complete the request. Please try again."],
  [RECOVERY_MESSAGE.mismatch, "Passwords do not match."],
  [RECOVERY_MESSAGE.samePassword, "Choose a different password."],
  [RECOVERY_MESSAGE.tooLong, "Use at most 128 characters."],
  [ERROR_MESSAGE.INVALID_PARAM, "Check your entries and try again."],
  [AUTH_MESSAGE.nicknameRequired, "Enter your nickname."],
  [AUTH_MESSAGE.passwordTooShort, `Use at least ${PASSWORD_MIN_LENGTH} characters for your password.`],
  [AUTH_MESSAGE.agreementRequired, "Please accept the terms, privacy policy and AI guidelines."],
  [AUTH_MESSAGE.registerRedirect, "Account created. Opening your workspace…"],
  [ERROR_MESSAGE.ACCOUNT_EXISTS, "This phone number or email is already registered. Please sign in."],
  [AUTH_MESSAGE.contactRequired, "Enter your phone number or email."],
  [AUTH_MESSAGE.contactInvalid, "Enter a valid phone number or email."],
  [AUTH_MESSAGE.passwordRequired, "Enter your password."],
  [AUTH_UI_COPY.humanVerifyRequired, "Please complete the verification below."],
  [AUTH_UI_COPY.humanVerifyExpired, "Verification expired. Please verify again."],
  [ERROR_MESSAGE.INVALID_CREDENTIALS, "Incorrect account or password."],
  [ERROR_MESSAGE.RATE_LIMITED, "Too many attempts. Try again later."],
  [ERROR_MESSAGE.INTERNAL, "Service unavailable. Please try again later."],
  [SESSION_REASON_MESSAGE.superseded, "You signed in elsewhere. Sign in again to use this device."],
  [SESSION_REASON_MESSAGE.expired, "Your session expired. Sign in again."],
  [SESSION_REASON_MESSAGE.disabled, "Account disabled. Contact your administrator."],
  [SESSION_REASON_MESSAGE.missing_cookie, "Session cookie missing. Sign in again."],
  [SESSION_REASON_MESSAGE.invalid, "Your session is no longer valid. Sign in again."],
  [SESSION_REASON_MESSAGE.logged_out, "You signed out. Please sign in again."],
])

export function authNotice(locale: AuthLocale, message: string, form: "login" | "register") {
  if (locale === "zh-CN") return message
  return notices.get(message) ?? (form === "login"
    ? "Sign-in failed. Please try again later."
    : "Registration failed. Please try again later.")
}
