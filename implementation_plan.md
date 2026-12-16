# Plan de Implementación — Fase 2.3: Login multi-proveedor + Bot de GitHub App (`admin/`)

## Goal Description

Implementar el puente de identidad gratuito en `admin/` (`https://ergo-v2.ergonotes.workers.dev`) manteniendo **$0 de costo operativo** y sin tocar Keystatic:

1. **Iteración 1 (actual):** Login OAuth 2.0 con **Google** (`@gmail.com` y `@mi.unc.edu.ar`) usando `fetch` nativo y cookies `HttpOnly` firmadas con HMAC-SHA256 + PKCE `S256` vía `crypto.subtle`.
2. **Iteración 2:** `admin/src/middleware.ts` + `admin/src/env.d.ts` (deja pasar `/keystatic*`, `/api/keystatic/*`, `/api/auth/*`, `/login`, y exige sesión válida en `/importar`, `/moderacion` y `/api/aportes*`).
3. **Iteración 3:** Segunda GitHub App dedicada + `admin/src/lib/github-bot.ts` (`RSASSA-PKCS1-v1_5` con clave PKCS#8 vía `crypto.subtle` → Installation Token → rama `aporte/*` → commit con `author` del estudiante y `committer` del bot → Pull Request a `master`).

---

## Estado actual (Paso 0 completado)

- [x] `admin/.gitignore` protege `.dev.vars` y `.dev.vars.*`.
- [x] `admin/.dev.vars` configurado con `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTH_SESSION_SECRET` y `ALLOWED_EMAIL_DOMAINS`.
- [x] `admin/wrangler.jsonc` tiene `compatibility_date` configurado.
- [x] `admin/node_modules`, `admin/worker-configuration.d.ts` y `admin/keystatic.config.ts` actualizados en local.

---

## Proposed Changes — Iteración 1 (Crear estos 7 archivos)

### 1. Lectura tipada de entorno (`cloudflare:workers`)

#### [NEW] [env.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/lib/env.ts)

```ts
import { env as workerEnv } from "cloudflare:workers";

export interface WorkerEnv {
  AUTH_SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  // Reservado para iteraciones siguientes:
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  MICROSOFT_TENANT_ID?: string;
  GITHUB_BOT_APP_ID?: string;
  GITHUB_BOT_INSTALLATION_ID?: string;
  GITHUB_BOT_PRIVATE_KEY?: string;
}

const typedEnv = workerEnv as unknown as WorkerEnv;

export function getOptionalEnv(key: keyof WorkerEnv): string | undefined {
  const val = typedEnv[key];
  return typeof val === "string" && val.trim().length > 0
    ? val.trim()
    : undefined;
}

export function getRequiredEnv(key: keyof WorkerEnv): string {
  const val = getOptionalEnv(key);
  if (!val) {
    throw new Error(`Falta configurar la variable de entorno: ${key}`);
  }
  return val;
}

export function getAllowedEmailDomains(): string[] {
  const raw = getOptionalEnv("ALLOWED_EMAIL_DOMAINS");
  if (!raw) return [];
  return raw
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}
```

---

### 2. Cookies firmadas (HMAC-SHA256) y PKCE con Web Crypto API

#### [NEW] [session.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/lib/session.ts)

```ts
import type { AstroCookies } from "astro";

export const SESSION_COOKIE_NAME = "ergo_session";
export const OAUTH_TX_COOKIE_NAME = "ergo_oauth_tx";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 días
const OAUTH_TX_TTL_SECONDS = 60 * 10; // 10 minutos

export type OAuthProviderId = "google" | "microsoft";

export interface SessionUser {
  sub: string;
  email: string;
  name: string;
  picture?: string;
  provider: OAuthProviderId;
  exp: number;
}

export interface OAuthTransaction {
  state: string;
  codeVerifier: string;
  provider: OAuthProviderId;
  next: string;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded =
    str.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((str.length + 3) % 4);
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

export async function signPayload<T extends object>(
  payload: T,
  secret: string,
): Promise<string> {
  const encodedPayload = bytesToBase64Url(
    encoder.encode(JSON.stringify(payload)),
  );
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(encodedPayload),
  );
  const encodedSig = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${encodedPayload}.${encodedSig}`;
}

export async function verifyPayload<T extends { exp?: number }>(
  token: string,
  secret: string,
): Promise<T | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(encodedSig);
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      encoder.encode(encodedPayload),
    );
    if (!isValid) return null;

    const jsonStr = decoder.decode(base64UrlToBytes(encodedPayload));
    const parsed = JSON.parse(jsonStr) as T;

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp === "number" && parsed.exp < nowSec) {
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

function cookieBaseOptions(url: URL) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: url.protocol === "https:",
  };
}

export async function setSessionCookie(
  cookies: AstroCookies,
  user: Omit<SessionUser, "exp">,
  secret: string,
  url: URL,
): Promise<void> {
  const payload: SessionUser = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const token = await signPayload(payload, secret);
  cookies.set(SESSION_COOKIE_NAME, token, {
    ...cookieBaseOptions(url),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function getSessionUser(
  cookies: AstroCookies,
  secret: string,
): Promise<SessionUser | null> {
  const token = cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifyPayload<SessionUser>(token, secret);
}

export function clearSessionCookie(cookies: AstroCookies, url: URL): void {
  cookies.delete(SESSION_COOKIE_NAME, cookieBaseOptions(url));
}

export async function setOAuthTxCookie(
  cookies: AstroCookies,
  tx: Omit<OAuthTransaction, "exp">,
  secret: string,
  url: URL,
): Promise<void> {
  const payload: OAuthTransaction = {
    ...tx,
    exp: Math.floor(Date.now() / 1000) + OAUTH_TX_TTL_SECONDS,
  };
  const token = await signPayload(payload, secret);
  cookies.set(OAUTH_TX_COOKIE_NAME, token, {
    ...cookieBaseOptions(url),
    maxAge: OAUTH_TX_TTL_SECONDS,
  });
}

export async function consumeOAuthTxCookie(
  cookies: AstroCookies,
  secret: string,
  url: URL,
): Promise<OAuthTransaction | null> {
  const token = cookies.get(OAUTH_TX_COOKIE_NAME)?.value;
  cookies.delete(OAUTH_TX_COOKIE_NAME, cookieBaseOptions(url));
  if (!token) return null;
  return verifyPayload<OAuthTransaction>(token, secret);
}
```

---

### 3. Proveedores OAuth y filtro de dominios

#### [NEW] [oauth-providers.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/lib/oauth-providers.ts)

```ts
import { getAllowedEmailDomains, getOptionalEnv } from "./env";
import type { OAuthProviderId, SessionUser } from "./session";

export interface OAuthProviderConfig {
  id: OAuthProviderId;
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string[];
}

export class OAuthDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthDomainError";
  }
}

export function getProviderConfig(
  providerId: string,
): OAuthProviderConfig | null {
  if (providerId === "google") {
    const clientId = getOptionalEnv("GOOGLE_CLIENT_ID");
    const clientSecret = getOptionalEnv("GOOGLE_CLIENT_SECRET");
    if (!clientId || !clientSecret) return null;

    return {
      id: "google",
      clientId,
      clientSecret,
      authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      userInfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
      scopes: ["openid", "email", "profile"],
    };
  }

  // Listo para sumar 'microsoft' cuando se necesite
  return null;
}

export function buildAuthorizationUrl(
  provider: OAuthProviderConfig,
  params: {
    redirectUri: string;
    state: string;
    codeChallenge: string;
  },
): string {
  const authUrl = new URL(provider.authUrl);
  authUrl.searchParams.set("client_id", provider.clientId);
  authUrl.searchParams.set("redirect_uri", params.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", provider.scopes.join(" "));
  authUrl.searchParams.set("state", params.state);
  authUrl.searchParams.set("code_challenge", params.codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");
  return authUrl.toString();
}

function assertAllowedEmail(email: string, emailVerified: boolean): void {
  if (!emailVerified) {
    throw new OAuthDomainError("El correo de la cuenta no está verificado.");
  }

  const allowedDomains = getAllowedEmailDomains();
  if (allowedDomains.length === 0) return;

  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain || !allowedDomains.includes(domain)) {
    throw new OAuthDomainError(
      `Dominio no habilitado (${domain ?? "desconocido"}). Permitidos: ${allowedDomains.join(", ")}.`,
    );
  }
}

export async function exchangeCodeForUser(
  provider: OAuthProviderConfig,
  params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  },
): Promise<Omit<SessionUser, "exp">> {
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: provider.clientId,
    client_secret: provider.clientSecret,
    code_verifier: params.codeVerifier,
  });

  const tokenRes = await fetch(provider.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(`Error al intercambiar token OAuth (${tokenRes.status})`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error("Respuesta OAuth sin access_token");
  }

  const userRes = await fetch(provider.userInfoUrl, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userRes.ok) {
    throw new Error(`Error al obtener perfil OAuth (${userRes.status})`);
  }

  const profile = (await userRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!profile.sub || !profile.email) {
    throw new Error(
      "El perfil devuelto por el proveedor no incluye sub o email",
    );
  }

  assertAllowedEmail(profile.email, Boolean(profile.email_verified));

  return {
    sub: profile.sub,
    email: profile.email.toLowerCase(),
    name: profile.name?.trim() || profile.email.split("@")[0],
    picture: profile.picture,
    provider: provider.id,
  };
}
```

---

### 4. Rutas de autenticación (`/api/auth/*`)

#### [NEW] [\[provider\].ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/pages/api/auth/%5Bprovider%5D.ts)

```ts
import type { APIRoute } from "astro";
import { getRequiredEnv } from "../../../lib/env";
import {
  buildAuthorizationUrl,
  getProviderConfig,
} from "../../../lib/oauth-providers";
import {
  generatePkceChallenge,
  generateRandomToken,
  setOAuthTxCookie,
} from "../../../lib/session";

export const prerender = false;

function sanitizeNextPath(rawNext: string | null): string {
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return "/api/auth/me";
  }
  return rawNext;
}

export const GET: APIRoute = async ({ params, url, cookies, redirect }) => {
  const provider = getProviderConfig(params.provider ?? "");
  if (!provider) {
    return new Response("Proveedor OAuth no disponible o sin configurar.", {
      status: 404,
    });
  }

  const secret = getRequiredEnv("AUTH_SESSION_SECRET");
  const state = generateRandomToken(24);
  const codeVerifier = generateRandomToken(32);
  const codeChallenge = await generatePkceChallenge(codeVerifier);
  const next = sanitizeNextPath(url.searchParams.get("next"));

  await setOAuthTxCookie(
    cookies,
    { state, codeVerifier, provider: provider.id, next },
    secret,
    url,
  );

  const redirectUri = new URL(
    `/api/auth/${provider.id}/callback`,
    url.origin,
  ).toString();
  const authUrl = buildAuthorizationUrl(provider, {
    redirectUri,
    state,
    codeChallenge,
  });

  return redirect(authUrl, 302);
};
```

#### [NEW] [callback.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/pages/api/auth/%5Bprovider%5D/callback.ts)

```ts
import type { APIRoute } from "astro";
import { getRequiredEnv } from "../../../../lib/env";
import {
  exchangeCodeForUser,
  getProviderConfig,
  OAuthDomainError,
} from "../../../../lib/oauth-providers";
import {
  consumeOAuthTxCookie,
  setSessionCookie,
} from "../../../../lib/session";

export const prerender = false;

export const GET: APIRoute = async ({ params, url, cookies, redirect }) => {
  const provider = getProviderConfig(params.provider ?? "");
  if (!provider) {
    return new Response("Proveedor OAuth inválido.", { status: 404 });
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return new Response(`Autenticación cancelada o denegada (${oauthError}).`, {
      status: 400,
    });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    return new Response("Faltan parámetros code o state.", { status: 400 });
  }

  const secret = getRequiredEnv("AUTH_SESSION_SECRET");
  const tx = await consumeOAuthTxCookie(cookies, secret, url);
  if (!tx || tx.provider !== provider.id || tx.state !== state) {
    return new Response(
      "Sesión OAuth inválida o expirada. Intentá iniciar sesión de nuevo.",
      {
        status: 400,
      },
    );
  }

  try {
    const redirectUri = new URL(
      `/api/auth/${provider.id}/callback`,
      url.origin,
    ).toString();
    const user = await exchangeCodeForUser(provider, {
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri,
    });

    await setSessionCookie(cookies, user, secret, url);
    return redirect(tx.next, 302);
  } catch (err) {
    if (err instanceof OAuthDomainError) {
      return new Response(err.message, { status: 403 });
    }
    console.error("OAuth callback error:", err);
    return new Response("Error interno al completar el inicio de sesión.", {
      status: 500,
    });
  }
};
```

#### [NEW] [me.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/pages/api/auth/me.ts)

```ts
import type { APIRoute } from "astro";
import { getRequiredEnv } from "../../../lib/env";
import { getSessionUser } from "../../../lib/session";

export const prerender = false;

export const GET: APIRoute = async ({ cookies }) => {
  const secret = getRequiredEnv("AUTH_SESSION_SECRET");
  const user = await getSessionUser(cookies, secret);

  if (!user) {
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ authenticated: true, user }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
```

#### [NEW] [logout.ts](file:///home/tomasccc/Proyectos/ergo/ergo-v2/ergo-v2/admin/src/pages/api/auth/logout.ts)

```ts
import type { APIRoute } from "astro";
import { clearSessionCookie } from "../../../lib/session";

export const prerender = false;

export const POST: APIRoute = async ({ cookies, url }) => {
  clearSessionCookie(cookies, url);
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
```

---

## Verification Plan — Iteración 1

### Automated Checks

```bash
cd admin && npm run build
```

### Manual Verification

1. Levantar el servidor local dentro de `admin/`:
   ```bash
   cd admin && npx astro dev
   ```
2. Probar en el navegador:
   - `http://localhost:4321/api/auth/me` → responde `401` (`{"authenticated":false}`).
   - `http://localhost:4321/api/auth/google` → redirige a Google, iniciás sesión con `@gmail.com` o `@mi.unc.edu.ar` y vuelve a `/api/auth/me` con `200` + cookie `ergo_session` `HttpOnly`.
   - `http://localhost:4321/keystatic` → sigue abriendo normal.

---

## Próximas iteraciones (cuando valides la Iteración 1)

- **Iteración 2:** `admin/src/env.d.ts`, `admin/src/middleware.ts` (bypass `/keystatic*`, `/api/keystatic*`, `/api/auth/*`, `/login`; sesión requerida en `/importar*`, `/moderacion*`, `/api/aportes*`) y `admin/src/pages/login.astro`.
- **Iteración 3:** Segunda GitHub App (`ergo-aportes-bot`) + conversión PKCS#1 → PKCS#8 + `admin/src/lib/github-bot.ts`.
