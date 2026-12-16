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
  type OAuthProviderId,
} from "../../../lib/session";

export const prerender = false;

function sanitizeNextPath(path: string | null): string {
  if (!path || !path.startsWith("/") || path.startsWith("//")) {
    return "/admin";
  }
  return path;
}

export const GET: APIRoute = async ({ params, url, cookies }) => {
  const provider = params.provider as OAuthProviderId;
  if (provider !== "github" && provider !== "google") {
    return new Response("Invalid OAuth provider", { status: 400 });
  }

  try {
    const secret = getRequiredEnv(undefined, "SESSION_SECRET");

    const state = generateRandomToken(16);
    const codeVerifier = generateRandomToken(32);
    const codeChallenge = await generatePkceChallenge(codeVerifier);
    const next = sanitizeNextPath(url.searchParams.get("next"));

    await setOAuthTxCookie(
      { provider, state, codeVerifier, next },
      secret,
      cookies,
    );

    const redirectUri = `${url.origin}/api/auth/${provider}/callback`;
    const config = getProviderConfig(provider, undefined);
    const authUrl = buildAuthorizationUrl(
      config,
      redirectUri,
      state,
      codeChallenge,
    );

    return Response.redirect(authUrl, 302);
  } catch (err: any) {
    return new Response(err?.message || "OAuth init failed", { status: 500 });
  }
};
