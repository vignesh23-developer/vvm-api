const SENSITIVE =
  /([?&](?:code|state|token|accessToken|refreshToken|publicToken|otp|password|googleId|email|phone|phoneNumber|firebaseToken)=)[^&#]*/gi;

export const redactUrl = (url?: string): string =>
  (url ?? '').replace(SENSITIVE, '$1[redacted]');
