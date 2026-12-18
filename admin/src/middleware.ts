import { defineMiddleware } from "astro:middleware";
import { getOptionalEnv } from "./lib/env";
import { getSessionUser, type SessionUser } from "./lib/session";

declare global {
  namespace App {
    interface Locals {
      user?: SessionUser | null;
    }
  }
}

export const onRequest = defineMiddleware(
  async ({ url, cookies, locals, redirect }, next) => {
    const secret = getOptionalEnv(undefined, "SESSION_SECRET");
    const user = secret ? await getSessionUser(secret, cookies) : null;
    locals.user = user;

    const path = url.pathname;

    if (!user) {
      // retornar 401 JSON si es un endpoint API protegido
      if (
        path === "/api/transcribe" ||
        path === "/api/quota" ||
        path === "/api/submit-note"
      ) {
        return new Response(
          JSON.stringify({
            error: "UNAUTHORIZED",
            message: "Debe iniciar sesión.",
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }

      // redirigir a login si intenta acceder a páginas protegidas
      if (
        (path.startsWith("/admin") && path !== "/admin/login") ||
        path === "/importar"
      ) {
        const loginUrl = new URL("/admin/login", url.origin);
        loginUrl.searchParams.set("next", path);
        return redirect(loginUrl.toString(), 302);
      }
    }

    if (path === "/admin/login" && user) {
      return redirect("/admin", 302);
    }

    return next();
  },
);
