/* eslint-disable @typescript-eslint/no-require-imports */
// Read-only connection test. Supply a local .dev.vars with a valid URI.
const mongoose = require("mongoose");
(async () => {
  try {
    if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI missing");
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: process.env.MONGODB_DB || "IIEV Expo", serverSelectionTimeoutMS: 10000,
    });
    await mongoose.connection.db.admin().ping();
    console.log("MONGODB CONNECTION SUCCESSFUL");
  } catch (e) {
    const msg = String(e?.message || "");
    const category = /missing/i.test(msg) ? "missing_uri" : /auth/i.test(msg) ? "authentication_or_authorization" : /querySrv|queryTxt|ENOTFOUND|DNS/i.test(msg) ? "dns" : /TLS|SSL|certificate/i.test(msg) ? "tls" : /parse|invalid/i.test(msg) ? "invalid_uri" : "network_or_other";
    console.error("MONGODB CONNECTION FAILED:", category);
    process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
})();
