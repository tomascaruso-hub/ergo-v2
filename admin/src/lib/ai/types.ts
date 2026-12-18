export const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export const ALLOWED_COLLECTIONS = ["comunidad", "oficial"] as const;
export type AllowedCollection = (typeof ALLOWED_COLLECTIONS)[number];

export const MAX_FILES = 3;
export const MAX_REQUEST_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB (incluye overhead base64)
export const MAX_PDF_BINARY_BYTES = Math.floor(2.5 * 1024 * 1024); // 2.5 MiB binario
export const MAX_PDF_BASE64_CHARS = Math.ceil(MAX_PDF_BINARY_BYTES / 3) * 4;

export const DEFAULT_DAILY_USER_LIMIT = 5;
export const DEFAULT_DAILY_GLOBAL_LIMIT = 150;

export interface TranscribeFileInput {
  mimeType: AllowedMimeType;
  dataBase64: string;
  name?: string;
}

export interface TranscribePayload {
  files: TranscribeFileInput[];
  subjectHint?: string;
  notesHint?: string;
}

export interface QuotaInfo {
  used: number;
  limit: number;
  remaining: number;
  resetAt: string; // ISO 8601 (00:00 UTC del día siguiente)
}

export type TranscribeProvider = "gemini" | "fallback";

export interface TranscribeResult {
  title: string;
  description: string;
  mdxBody: string;
  warnings: string[];
  provider: TranscribeProvider;
  quota: QuotaInfo;
}

export interface SubmitNotePayload {
  title: string;
  description: string;
  mdxBody: string;
  collection?: AllowedCollection;
  subfolder?: string;
  slug?: string;
  sidebarOrder?: number;
  draft?: boolean;
}

export interface SubmitNoteResult {
  ok: true;
  prNumber: number;
  prUrl: string;
  branch: string;
  filePath: string;
  isUpdate: boolean;
}

export type QuotaErrorCode =
  "USER_QUOTA_EXCEEDED" | "GLOBAL_QUOTA_EXCEEDED" | "QUOTA_KV_NOT_CONFIGURED";

export interface ApiErrorResponse {
  error: string;
  code?: string;
  resetAt?: string;
  details?: string[];
}
