import { getAllowedEmailDomains, getOptionalEnv, getRequiredEnv } from "./env";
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
  constructor(email: string) {
    super(`Domain for email "${email}" is not allowed.`);
    this.name = "OAuthDomainError";
  }
}

export function getProviderConfig(
  provider: OAuthProviderId,
  env: unknown,
): OAuthProviderConfig {
  const prefix = provider.toUpperCase();
  const clientId = getRequiredEnv(env, `${prefix}_CLIENT_ID` as any);
  const clientSecret = getRequiredEnv(env, `${prefix}_CLIENT_SECRET` as any);

  if (provider === "github") {
    return {
      id: "github",
      clientId,
      clientSecret,
      authUrl: "https://github.com/login/oauth/authorize",
      tokenUrl: "https://github.com/login/oauth/access_token",
      userInfoUrl: "https://api.github.com/user",
      scopes: ["read:user", "user:email"],
    };
  }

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

export function buildAuthorizationUrl(
  config: OAuthProviderConfig,
  redirectUri: string,
  state: string,
  codeChallenge: string,
): string {
  const url = new URL(config.authUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");

  return url.toString();
}

export function assertAllowedEmail(email: string, env: unknown): void {
  const allowedDomains = getAllowedEmailDomains(env);
  if (allowedDomains.length === 0) return; // Si no se configuran dominios, se permite cualquiera

  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain || !allowedDomains.includes(domain)) {
    throw new OAuthDomainError(email);
  }
}

export async function exchangeCodeForUser(
  provider: OAuthProviderId,
  env: unknown,
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<SessionUser> {
  const config = getProviderConfig(provider, env);

  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code_verifier: codeVerifier,
  });

  const tokenRes = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: tokenBody.toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(
      `Failed to exchange token with provider ${provider}: ${tokenRes.status}`,
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    error?: string;
  };
  if (!tokenData.access_token) {
    throw new Error(
      `OAuth provider response missing access_token: ${JSON.stringify(tokenData)}`,
    );
  }

  const userRes = await fetch(config.userInfoUrl, {
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      "User-Agent": "Ergo-Admin-Worker",
    },
  });

  if (!userRes.ok) {
    throw new Error(`Failed to fetch user profile from ${provider}`);
  }

  const profile = (await userRes.json()) as Record<string, any>;
  let email = profile.email as string | undefined;

  // Si es GitHub y el email primario no es público, se consulta el endpoint de emails
  if (provider === "github" && !email) {
    const emailsRes = await fetch("https://api.github.com/user/emails", {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        "User-Agent": "Ergo-Admin-Worker",
      },
    });
    if (emailsRes.ok) {
      const emails = (await emailsRes.json()) as Array<{
        email: string;
        primary: boolean;
        verified: boolean;
      }>;
      const primary = emails.find((e) => e.primary && e.verified) || emails[0];
      email = primary?.email;
    }
  }

  if (!email) {
    throw new Error(`No verified email address found for ${provider} user.`);
  }

  assertAllowedEmail(email, env);

  return {
    sub: String(profile.id || profile.sub),
    email,
    name: profile.name || profile.login || email,
    picture: profile.avatar_url || profile.picture,
    provider,
  };
}
