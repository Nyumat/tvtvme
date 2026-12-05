import "server-only";

import {
  drizzle,
  PostgresJsDatabase,
  type PostgresJsDatabase as PostgresJsDatabaseInstance,
} from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn(
    "⚠️  DATABASE_URL is not set. Using dummy connection string for build.",
  );
}

type AppDatabase = PostgresJsDatabaseInstance & { $client: Sql };

type DbGlobal = typeof globalThis & {
  __tvtvmeSql?: Sql;
  __tvtvmeDb?: AppDatabase;
};

const resolvedConnectionString =
  connectionString || "postgres://postgres:postgres@localhost:5432/tvtvme";

const usesNeonPooler = resolvedConnectionString.includes("-pooler.");

const createSql = (): Sql =>
  postgres(resolvedConnectionString, {
    // Home loads several authenticated API routes in parallel.
    max: process.env.NODE_ENV === "production" ? 10 : 5,
    // Required for Neon pooler endpoints (transaction mode).
    prepare: usesNeonPooler ? false : undefined,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    // Neon TLS can miss a 5s handshake while the live guide is opening streams.
    connect_timeout: 10,
  });

const globalStore = globalThis as DbGlobal;

let realDb: AppDatabase | undefined;

const getRealDb = (): AppDatabase => {
  if (realDb) {
    return realDb;
  }
  if (globalStore.__tvtvmeDb) {
    realDb = globalStore.__tvtvmeDb;
    return realDb;
  }

  const sql = globalStore.__tvtvmeSql ?? createSql();
  const database = drizzle(sql);
  realDb = database;
  if (process.env.NODE_ENV !== "production") {
    globalStore.__tvtvmeSql = sql;
    globalStore.__tvtvmeDb = database;
  }
  return database;
};

// postgres.js calls Math.random() once per pooled connection at construction.
// Cache Components rejects that during prerender, so importing this module
// must not open the pool. Auth.js checks `instanceof` at startup and must
// still see a Postgres database before the first query.
export const db: AppDatabase = new Proxy(
  Object.create(PostgresJsDatabase.prototype) as AppDatabase,
  {
    get(_target, prop) {
      const real = getRealDb();
      const value = Reflect.get(real, prop, real);
      // $client is a callable postgres.js handle with its own methods.
      // Binding it would drop .end, .begin, and .unsafe.
      if (typeof value === "function" && !Object.hasOwn(real, prop)) {
        return value.bind(real);
      }
      return value;
    },
  },
);
