import "server-only";
import mongoose, { type Connection } from "mongoose";
import { currentRequestScope, isWorkerRuntime } from "./request-scope.mjs";
import { DatabaseUnavailableError, type ScopedConnection } from "./model-connection";

type Cache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
const globalCache = globalThis as typeof globalThis & { __iievMongo?: Cache };
const cache = globalCache.__iievMongo ?? (globalCache.__iievMongo = { conn: null, promise: null });

export { DatabaseUnavailableError } from "./model-connection";
export function isDbConfigured() {
  return Boolean(process.env.MONGODB_URI);
}
export async function connectDb(): Promise<{ connection: Connection }> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new DatabaseUnavailableError("MONGODB_URI is not set");
  const scope = currentRequestScope();
  if (scope) {
    if (scope.closed) throw new DatabaseUnavailableError("Worker request scope is closed");
    let state = scope.resources.get(mongoose) as ScopedConnection | undefined;
    if (!state) {
      mongoose.set("strictQuery", true);
      const autoIndex = process.env.NODE_ENV !== "production" || process.env.MONGODB_AUTO_INDEX === "true";
      // No default/global mongoose connection in Workers. Limit sockets per request.
      const connection = mongoose.createConnection(uri, {
        dbName: process.env.MONGODB_DB || undefined,
        maxPoolSize: Math.min(2, Math.max(1, Number(process.env.MONGODB_POOL_SIZE) || 1)),
        minPoolSize: 0,
        serverSelectionTimeoutMS: 8000,
        autoIndex,
        autoCreate: autoIndex,
      });
      const ready = connection.asPromise().catch((error: unknown) => {
        throw new DatabaseUnavailableError("Database connection failed", error);
      });
      state = { connection, ready };
      scope.resources.set(mongoose, state);
      // Destroy (not just close) removes the connection from mongoose.connections.
      scope.onClose(async () => { await connection.destroy(); });
    }
    return { connection: await state.ready };
  }
  if (isWorkerRuntime()) throw new DatabaseUnavailableError("Missing Worker request scope");
  // Normal Node.js development, seed scripts and existing integration tests.
  if (cache.conn && cache.conn.connection.readyState === 1) return cache.conn;
  // Do not reuse a previously resolved promise after a disconnected connection.
  if (cache.conn) { cache.conn = null; cache.promise = null; }
  if (!cache.promise) {
    mongoose.set("strictQuery", true);
    cache.promise = mongoose.connect(uri, {
      dbName: process.env.MONGODB_DB || undefined,
      maxPoolSize: Number(process.env.MONGODB_POOL_SIZE || 10),
      serverSelectionTimeoutMS: 8000,
      autoIndex: process.env.NODE_ENV !== "production" || process.env.MONGODB_AUTO_INDEX === "true",
    }).catch((error: unknown) => {
      cache.promise = null;
      throw new DatabaseUnavailableError("Database connection failed", error);
    });
  }
  cache.conn = await cache.promise;
  return cache.conn;
}
export async function readOrFallback<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  if (!isDbConfigured()) return fallback;
  try { await connectDb(); return await fn(); }
  catch (error) { console.error("[db] read fallback:", databaseErrorCategory(error)); return fallback; }
}

/** Fixed categories only: never log a URI, credentials, hostnames or personal data. */
export function databaseErrorCategory(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    messages.push(current.name, current.message);
    const cause = (current as Error & { cause?: unknown }).cause;
    if (cause === current) break;
    current = cause;
  }
  const text = messages.join(" ");
  if (/MONGODB_URI is not set/i.test(text)) return "missing_uri";
  if (/Missing Worker request scope|Worker request scope is closed/i.test(text)) return "missing_request_scope";
  if (/different request|different execution context|cross.request|I\/O on behalf/i.test(text)) return "cross_request_io";
  if (/authentication failed|bad auth|auth failed|AuthenticationFailed/i.test(text)) return "authentication";
  if (/not authorized|unauthorized/i.test(text)) return "authorization";
  if (/querySrv|queryTxt|ENOTFOUND|EAI_AGAIN|DNS/i.test(text)) return "dns";
  if (/TLS|SSL|certificate/i.test(text)) return "tls";
  if (/MongoParseError|invalid connection string|invalid scheme/i.test(text)) return "invalid_uri";
  if (/ECONNREFUSED|ETIMEDOUT|MongoServerSelectionError|server selection|timed out|network/i.test(text)) return "network_or_server_selection";
  if (/duplicate key|E11000/i.test(text)) return "duplicate_key";
  return "unknown";
}
