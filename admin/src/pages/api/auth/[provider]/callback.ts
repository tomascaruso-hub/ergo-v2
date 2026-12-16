import type { APIRoute } from "astro";
import { getRequiredEnv } from "../../../../lib/env";
import {
  exchangeCodeForUser,
  OAuthDomainError,
} from "../../../../lib/oauth-providers";
import {
  consumeOAuthTxCookie,
  setSessionCookie,
  type OAuthProviderId,
} from "../../../../lib/session";

export const prerender = false;

export const GET: APIRoute = async ({ params, url, cookies }) => {
  const provider = params.provider as OAuthProviderId;
  if (provider !== "github" && provider !== "google") {
    return new Response("Invalid OAuth provider", { status: 400 });
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return new Response(`OAuth Authorization Error: ${oauthError}`, {
      status: 400,
    });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    return new Response("Missing authorization code or state", { status: 400 });
  }

  try {
    const secret = getRequiredEnv(undefined, "SESSION_SECRET");
    const tx = await consumeOAuthTxCookie(secret, cookies);

    if (!tx || tx.provider !== provider || tx.state !== state) {
      return new Response("Invalid or expired OAuth state transaction", {
        status: 400,
      });
    }

    const redirectUri = `${url.origin}/api/auth/${provider}/callback`;
    const user = await exchangeCodeForUser(
      provider,
      undefined,
      code,
      tx.codeVerifier,
      redirectUri,
    );

    await setSessionCookie(user, secret, cookies);

    return Response.redirect(new URL(tx.next, url.origin).toString(), 302);
  } catch (err: any) {
    if (err instanceof OAuthDomainError) {
      return new Response(`Forbidden domain: ${err.message}`, { status: 403 });
    }
    return new Response(err?.message || "Authentication failed", {
      status: 500,
    });
  }
};
