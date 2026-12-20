import "server-only";

import { getSystemErrorMap } from "node:util";

import Database from "better-sqlite3";

import { AppError } from "@/server/errors";

export function errorLogFields(error: unknown) {
  if (error instanceof AppError) return { messageKey: error.messageKey };
  if (!(error instanceof Error)) return {};
  const errorName = error.name;
  for (let source: unknown = error; source instanceof Error; source = source.cause) {
    if (source instanceof Database.SqliteError) return { errorName, errorCode: source.code };
    if ("errno" in source && typeof source.errno === "number") {
      const errorCode = getSystemErrorMap().get(source.errno)?.[0];
      if (errorCode) return { errorName, errorCode };
    }
  }
  return { errorName };
}

export function httpErrorStatus(status: number | undefined) {
  return status !== undefined && status >= 400 && status < 600 ? status : undefined;
}
