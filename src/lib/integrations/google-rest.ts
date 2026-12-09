import "server-only";
import { sign } from "node:crypto";
import { currentRequestScope } from "@/lib/db/request-scope.mjs";

type Credentials = { client_email: string; private_key: string };
type Token = { access_token?: string; expires_in?: number };
type GoogleRequest = { url: string; method: string; data?: unknown; timeout?: number };
const tokenKey = Symbol.for("iiev.google.sheets.token.v2");
const endpoint = "https://oauth2.googleapis.com/token";
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

async function readJson<T>(response: Response, operation: string): Promise<T> {
  // Native fetch normally decompresses HTTP responses. Handle raw gzip too.
  let bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  let data: unknown;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch {
    throw new Error(`${operation}: HTTP ${response.status}; non-JSON response`);
  }
  if (!response.ok) {
    // Log only machine-readable status, never request payloads or credentials.
    const e = data as { error?: string | { status?: string; code?: number } } | null;
    const code = typeof e?.error === "string" ? e.error : e?.error?.status;
    const safe = typeof code === "string" && /^[a-zA-Z0-9_]{1,80}$/.test(code) ? ` (${code})` : "";
    throw new Error(`${operation}: HTTP ${response.status}${safe}`);
  }
  return data as T;
}

async function fetchToken(creds: Credentials): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const assertion = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: creds.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: endpoint, iat: now, exp: now + 3600 })}`;
  const signature = sign("RSA-SHA256", Buffer.from(assertion), creds.private_key.replace(/\\n/g, "\n")).toString("base64url");
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${assertion}.${signature}` }),
  });
  const token = await readJson<Token>(response, "Google OAuth");
  if (!token?.access_token) throw new Error("Google OAuth: missing access token");
  return token.access_token;
}

export function googleSheetsClient(creds: Credentials) {
  return {
    async request<T = unknown>(options: GoogleRequest): Promise<{ data: T }> {
      if (new URL(options.url).origin !== "https://sheets.googleapis.com") throw new Error("Unexpected Google Sheets origin");
      const scope = currentRequestScope();
      let token = scope?.resources.get(tokenKey) as Promise<string> | undefined;
      if (!token) {
        token = fetchToken(creds);
        scope?.resources.set(tokenKey, token);
      }
      let accessToken: string;
      try { accessToken = await token; } catch (error) {
        if (scope?.resources.get(tokenKey) === token) scope.resources.delete(tokenKey);
        throw error;
      }
      const response = await fetch(options.url, {
        method: options.method, redirect: "error", signal: AbortSignal.timeout(Math.min(options.timeout ?? 10_000, 10_000)),
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...(options.data === undefined ? {} : { "Content-Type": "application/json" }) },
        body: options.data === undefined ? undefined : JSON.stringify(options.data),
      });
      if (response.status === 401 && scope?.resources.get(tokenKey) === token) scope.resources.delete(tokenKey);
      return { data: await readJson<T>(response, "Google Sheets") };
    },
  };
}
