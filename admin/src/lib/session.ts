const SESSION_COOKIE_NAME = "ergo_admin_session";
const OAUTH_TX_COOKIE_NAME = "ergo_oauth_tx";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 días
const OAUTH_TX_TTL_SECONDS = 60 * 10; // 10 minutos

export type OAuthProviderId = "github" | "google";

export interface SessionUser {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
  provider: OAuthProviderId;
}

export interface OAuthTransaction {
  provider: OAuthProviderId;
  state: string;
  codeVerifier: string;
  next: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlToBytes(base64url: string): Uint8Array {
  let padded = base64url.replace(/-/g, "+").replace(/_/g, "/");
  while (padded.length % 4 !== 0) {
    padded += "=";
  }
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signPayload<T>(payload: T, secret: string): Promise<string> {
  const jsonStr = JSON.stringify(payload);
  const encodedPayload = bytesToBase64Url(encoder.encode(jsonStr));
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(encodedPayload).buffer as ArrayBuffer,
  );
  const encodedSig = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${encodedPayload}.${encodedSig}`;
}

async function verifyPayload<T>(
  signedToken: string,
  secret: string,
): Promise<T | null> {
  try {
    const parts = signedToken.split(".");
    if (parts.length !== 2) return null;

    const [encodedPayload, encodedSig] = parts;
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(encodedSig);
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      encoder.encode(encodedPayload).buffer as ArrayBuffer,
    );

    if (!isValid) return null;

    const jsonStr = decoder.decode(base64UrlToBytes(encodedPayload));
    const parsed = JSON.parse(jsonStr) as T & { exp?: number };

    if (
      typeof parsed.exp !== "number" ||
      Math.floor(Date.now() / 1000) >= parsed.exp
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function generatePkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(verifier),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

function cookieBaseOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: true,
  };
}

export async function setSessionCookie(
  user: SessionUser,
  secret: string,
  cookies: any,
): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = { ...user, exp };
  const token = await signPayload(payload, secret);

  cookies.set(SESSION_COOKIE_NAME, token, {
    ...cookieBaseOptions(),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function getSessionUser(
  secret: string,
  cookies: any,
): Promise<SessionUser | null> {
  const token = cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifyPayload<SessionUser>(token, secret);
}

export function clearSessionCookie(cookies: any): void {
  cookies.delete(SESSION_COOKIE_NAME, cookieBaseOptions());
}

export async function setOAuthTxCookie(
  tx: OAuthTransaction,
  secret: string,
  cookies: any,
): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + OAUTH_TX_TTL_SECONDS;
  const payload = { ...tx, exp };
  const token = await signPayload(payload, secret);

  cookies.set(OAUTH_TX_COOKIE_NAME, token, {
    ...cookieBaseOptions(),
    maxAge: OAUTH_TX_TTL_SECONDS,
  });
}

export async function consumeOAuthTxCookie(
  secret: string,
  cookies: any,
): Promise<OAuthTransaction | null> {
  const token = cookies.get(OAUTH_TX_COOKIE_NAME)?.value;
  cookies.delete(OAUTH_TX_COOKIE_NAME, cookieBaseOptions());
  if (!token) return null;
  return verifyPayload<OAuthTransaction>(token, secret);
}
