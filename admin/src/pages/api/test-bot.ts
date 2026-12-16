import type { APIRoute } from "astro";
import { getInstallationAccessToken } from "../../lib/github-bot";

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const token = await getInstallationAccessToken();
    return new Response(
      JSON.stringify({ ok: true, tokenPreview: token.slice(0, 10) + "..." }),
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
    });
  }
};
