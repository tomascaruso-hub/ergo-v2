import type { WorkerEnv } from "../env";
import { getOptionalEnv } from "../env";
import type { QuotaInfo } from "./types";
import { DEFAULT_DAILY_GLOBAL_LIMIT, DEFAULT_DAILY_USER_LIMIT } from "./types";

const encoder = new TextEncoder();

async function hashUserEmail(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(normalized),
  );
  const hashArray = Array.from(new Uint8Array(buffer));
  return hashArray
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getUtcDayString(): { dayStr: string; resetAtIso: string } {
  const now = new Date();
  const dayStr = now.toISOString().slice(0, 10); // YYYY-MM-DD

  const tomorrow = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  return { dayStr, resetAtIso: tomorrow.toISOString() };
}

function getLimits(env: unknown): { userLimit: number; globalLimit: number } {
  const rawUser = getOptionalEnv(env, "AI_DAILY_USER_LIMIT");
  const rawGlobal = getOptionalEnv(env, "AI_DAILY_GLOBAL_LIMIT");

  const userLimit = rawUser ? parseInt(rawUser, 10) : DEFAULT_DAILY_USER_LIMIT;
  const globalLimit = rawGlobal
    ? parseInt(rawGlobal, 10)
    : DEFAULT_DAILY_GLOBAL_LIMIT;

  return {
    userLimit: Number.isNaN(userLimit) ? DEFAULT_DAILY_USER_LIMIT : userLimit,
    globalLimit: Number.isNaN(globalLimit)
      ? DEFAULT_DAILY_GLOBAL_LIMIT
      : globalLimit,
  };
}

export type QuotaCheckResult =
  | { ok: true; quota: QuotaInfo }
  | {
      ok: false;
      error: "USER_QUOTA_EXCEEDED" | "GLOBAL_QUOTA_EXCEEDED";
      resetAt: string;
      quota: QuotaInfo;
    };

export async function getUserQuotaInfo(
  env: unknown,
  userEmail: string,
): Promise<QuotaInfo> {
  const targetEnv = (env || {}) as WorkerEnv;
  const kv = targetEnv.QUOTA_KV;
  const { userLimit } = getLimits(env);
  const { dayStr, resetAtIso } = getUtcDayString();

  if (!kv) {
    return {
      used: 0,
      limit: userLimit,
      remaining: userLimit,
      resetAt: resetAtIso,
    };
  }

  const userHash = await hashUserEmail(userEmail);
  const userKey = `quota:u:${userHash}:${dayStr}`;
  const rawUsed = await kv.get(userKey);
  const used = rawUsed ? parseInt(rawUsed, 10) : 0;
  const remaining = Math.max(0, userLimit - used);

  return {
    used,
    limit: userLimit,
    remaining,
    resetAt: resetAtIso,
  };
}

export async function checkAndIncrementQuota(
  env: unknown,
  userEmail: string,
): Promise<QuotaCheckResult> {
  const targetEnv = (env || {}) as WorkerEnv;
  const kv = targetEnv.QUOTA_KV;
  const { userLimit, globalLimit } = getLimits(env);
  const { dayStr, resetAtIso } = getUtcDayString();

  if (!kv) {
    console.warn(
      "QUOTA_KV no está configurado. Bypass de cuota activo en entorno local.",
    );
    const dummyQuota: QuotaInfo = {
      used: 0,
      limit: userLimit,
      remaining: userLimit,
      resetAt: resetAtIso,
    };
    return { ok: true, quota: dummyQuota };
  }

  const userHash = await hashUserEmail(userEmail);
  const userKey = `quota:u:${userHash}:${dayStr}`;
  const globalKey = `quota:g:${dayStr}`;

  const [rawUserUsed, rawGlobalUsed] = await Promise.all([
    kv.get(userKey),
    kv.get(globalKey),
  ]);

  const userUsed = rawUserUsed ? parseInt(rawUserUsed, 10) : 0;
  const globalUsed = rawGlobalUsed ? parseInt(rawGlobalUsed, 10) : 0;

  const currentQuotaInfo: QuotaInfo = {
    used: userUsed,
    limit: userLimit,
    remaining: Math.max(0, userLimit - userUsed),
    resetAt: resetAtIso,
  };

  if (userUsed >= userLimit) {
    return {
      ok: false,
      error: "USER_QUOTA_EXCEEDED",
      resetAt: resetAtIso,
      quota: currentQuotaInfo,
    };
  }

  if (globalUsed >= globalLimit) {
    return {
      ok: false,
      error: "GLOBAL_QUOTA_EXCEEDED",
      resetAt: resetAtIso,
      quota: currentQuotaInfo,
    };
  }

  // Incrementar en KV con expiración en 24 horas (86400 s)
  const newUserUsed = userUsed + 1;
  const newGlobalUsed = globalUsed + 1;

  await Promise.all([
    kv.put(userKey, newUserUsed.toString(), { expirationTtl: 86400 }),
    kv.put(globalKey, newGlobalUsed.toString(), { expirationTtl: 86400 }),
  ]);

  return {
    ok: true,
    quota: {
      used: newUserUsed,
      limit: userLimit,
      remaining: Math.max(0, userLimit - newUserUsed),
      resetAt: resetAtIso,
    },
  };
}
