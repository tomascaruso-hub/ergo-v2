import { getRequiredEnv } from "./env";

const encoder = new TextEncoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function pemToDer(pem: string): { bytes: Uint8Array; isPkcs1: boolean } {
  const cleanPem = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");

  const binary = atob(cleanPem);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const isPkcs1 = pem.includes("BEGIN RSA PRIVATE KEY");
  return { bytes, isPkcs1 };
}

function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const algoId = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
    0x01, 0x05, 0x00,
  ]);
  const version = new Uint8Array([0x02, 0x01, 0x00]);

  const octetLen = pkcs1.length;
  let octetHeader: number[];
  if (octetLen < 128) {
    octetHeader = [0x04, octetLen];
  } else if (octetLen <= 255) {
    octetHeader = [0x04, 0x81, octetLen];
  } else {
    octetHeader = [0x04, 0x82, octetLen >> 8, octetLen & 0xff];
  }

  const innerLen =
    version.length + algoId.length + octetHeader.length + pkcs1.length;

  let seqHeader: number[];
  if (innerLen < 128) {
    seqHeader = [0x30, innerLen];
  } else if (innerLen <= 255) {
    seqHeader = [0x30, 0x81, innerLen];
  } else {
    seqHeader = [0x30, 0x82, innerLen >> 8, innerLen & 0xff];
  }

  const pkcs8 = new Uint8Array(seqHeader.length + innerLen);
  let offset = 0;
  pkcs8.set(seqHeader, offset);
  offset += seqHeader.length;
  pkcs8.set(version, offset);
  offset += version.length;
  pkcs8.set(algoId, offset);
  offset += algoId.length;
  pkcs8.set(octetHeader, offset);
  offset += octetHeader.length;
  pkcs8.set(pkcs1, offset);

  return pkcs8;
}

async function importPrivateKey(pemKey: string): Promise<CryptoKey> {
  const { bytes, isPkcs1 } = pemToDer(pemKey);
  const pkcs8Bytes = isPkcs1 ? pkcs1ToPkcs8(bytes) : bytes;

  return crypto.subtle.importKey(
    "pkcs8",
    pkcs8Bytes.buffer as ArrayBuffer,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["sign"],
  );
}

export async function createGitHubAppJwt(
  appId: string,
  privateKeyPem: string,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iat: nowSec - 60,
    exp: nowSec + 600,
    iss: appId,
  };

  const encodedHeader = bytesToBase64Url(
    encoder.encode(JSON.stringify(header)),
  );
  const encodedPayload = bytesToBase64Url(
    encoder.encode(JSON.stringify(payload)),
  );
  const unsignedToken = `${encodedHeader}.${encodedPayload}`;

  const key = await importPrivateKey(privateKeyPem);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(unsignedToken).buffer as ArrayBuffer,
  );

  const encodedSignature = bytesToBase64Url(new Uint8Array(signature));
  return `${unsignedToken}.${encodedSignature}`;
}

export async function getInstallationAccessToken(
  env?: unknown,
): Promise<string> {
  const appId = getRequiredEnv(env, "GITHUB_BOT_APP_ID" as any);
  const installationId = getRequiredEnv(
    env,
    "GITHUB_BOT_INSTALLATION_ID" as any,
  );
  const privateKeyPem = getRequiredEnv(env, "GITHUB_BOT_PRIVATE_KEY" as any);

  const jwt = await createGitHubAppJwt(appId, privateKeyPem);

  const res = await fetch(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "Ergo-Admin-Bot",
      },
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Failed to get installation access token (${res.status}): ${text}`,
    );
  }

  const data = (await res.json()) as { token: string };
  return data.token;
}
