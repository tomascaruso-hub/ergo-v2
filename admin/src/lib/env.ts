import { env as cfEnv } from "cloudflare:workers";

export interface WorkerEnv {
  SESSION_SECRET: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;

  QUOTA_KV?: KVNamespace;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  AI_DAILY_USER_LIMIT?: string;
  AI_DAILY_GLOBAL_LIMIT?: string;
  FALLBACK_API_URL?: string;
  FALLBACK_API_KEY?: string;
  FALLBACK_MODEL?: string;
  [key: string]: unknown;
}

function resolveEnv(providedEnv?: unknown): Record<string, unknown> {
  if (
    providedEnv &&
    typeof providedEnv === "object" &&
    Object.keys(providedEnv).length > 0
  ) {
    return providedEnv as Record<string, unknown>;
  }
  if (typeof cfEnv === "object" && cfEnv !== null) {
    return cfEnv as unknown as Record<string, unknown>;
  }
  if (typeof process !== "undefined" && process.env) {
    return process.env as Record<string, unknown>;
  }
  return {};
}

export function getOptionalEnv(
  env: unknown,
  key: keyof WorkerEnv,
): string | undefined {
  const targetEnv = resolveEnv(env);
  const val = targetEnv[key as string];
  return typeof val === "string" && val.length > 0 ? val : undefined;
}

export function getRequiredEnv(env: unknown, key: keyof WorkerEnv): string {
  const val = getOptionalEnv(env, key);
  if (!val) {
    throw new Error(`Missing required environment variable: ${String(key)}`);
  }
  return val;
}

export function getAllowedEmailDomains(env: unknown): string[] {
  const raw = getOptionalEnv(env, "ALLOWED_EMAIL_DOMAINS");
  if (!raw) return [];
  return raw
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}
