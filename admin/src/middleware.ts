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

    // Proteger rutas /admin/* exceptuando /admin/login
    if (path.startsWith("/admin") && path !== "/admin/login") {
      if (!user) {
        const loginUrl = new URL("/admin/login", url.origin);
        loginUrl.searchParams.set("next", path);
        return redirect(loginUrl.toString(), 302);
      }
    }

    // Si el usuario ya inició sesión e intenta ir a /admin/login, redirigir a /admin
    if (path === "/admin/login" && user) {
      return redirect("/admin", 302);
    }

    return next();
  },
);
