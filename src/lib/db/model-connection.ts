// Shared by the server database connector and CLI/seed-compatible model factory.
import mongoose, { type Connection } from "mongoose";
import { currentRequestScope, isWorkerRuntime } from "./request-scope.mjs";

export class DatabaseUnavailableError extends Error {
  code = "DB_UNAVAILABLE";
  constructor(message = "Database is not configured or unreachable", cause?: unknown) {
    super(message, { cause });
    this.name = "DatabaseUnavailableError";
  }
}
export type ScopedConnection = { connection: Connection; ready: Promise<Connection> };

/** Use the same connection for all operations within one Worker invocation. */
export function activeDbConnection(): Connection {
  const scope = currentRequestScope();
  if (!scope) {
    if (isWorkerRuntime()) throw new DatabaseUnavailableError("Missing Worker request scope");
    return mongoose.connection;
  }
  const state = scope.resources.get(mongoose) as ScopedConnection | undefined;
  if (scope.closed || !state || state.connection.readyState !== 1) {
    throw new DatabaseUnavailableError("Request database connection is not ready");
  }
  return state.connection;
}

