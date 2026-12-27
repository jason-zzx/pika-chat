import "server-only";

import { sql } from "drizzle-orm";

import pkg from "../../../package.json";

import { getDb } from "@/server/db/client";
import { isDemoMode } from "@/server/env";

export const MOBILE_API_VERSION = 1;

export async function checkHealth(): Promise<{
  ok: true;
  version: string;
  mobileApi: number;
  demo: boolean;
}> {
  const db = getDb();
  db.get(sql`select 1`);
  return {
    ok: true,
    version: pkg.version,
    mobileApi: MOBILE_API_VERSION,
    demo: isDemoMode(),
  };
}
