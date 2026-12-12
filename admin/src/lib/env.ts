export interface WorkerEnv {
  SESSION_SECRET: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  [key: string]: unknown;
}

export function getOptionalEnv(
  env: unknown,
  key: keyof WorkerEnv,
): string | undefined {
  if (!env || typeof env !== "object") return undefined;
  const val = (env as Record<string, unknown>)[key];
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
