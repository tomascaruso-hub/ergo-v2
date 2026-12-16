import type { APIRoute } from "astro";
import { getOptionalEnv } from "../../../lib/env";
import { getSessionUser } from "../../../lib/session";

export const prerender = false;

export const GET: APIRoute = async ({ cookies }) => {
  const secret = getOptionalEnv(undefined, "SESSION_SECRET");
  console.log("DEPLOY CHECK");
  if (!secret) {
    return new Response(
      JSON.stringify({
        authenticated: false,
        error: "Session secret not configured",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  const user = await getSessionUser(secret, cookies);

  if (!user) {
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ authenticated: true, user }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
