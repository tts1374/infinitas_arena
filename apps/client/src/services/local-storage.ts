import { buildScopedStorageKey } from "../runtime/runtime-config";

export type JsonStorageFailure =
  | { status: "malformed" }
  | { status: "error"; reason: "unavailable" | "QuotaExceededError" | "SecurityError" | "Error" };

export type JsonReadResult<TValue> =
  | { status: "value"; value: TValue }
  | { status: "missing" }
  | JsonStorageFailure;

export type JsonWriteResult = { status: "saved" } | JsonStorageFailure;

function reportFailure(operation: "read" | "write", key: string, failure: JsonStorageFailure): JsonStorageFailure {
  const reason = failure.status === "malformed" ? failure.status : failure.reason;
  console.warn(`[local-storage] ${operation} failed (${reason})`, key);
  return failure;
}

function storageError(error: unknown): JsonStorageFailure {
  const name = error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException)
    ? error.name
    : null;
  return { status: "error", reason: name === "QuotaExceededError" || name === "SecurityError" ? name : "Error" };
}

export function readJsonResult<TValue>(key: string): JsonReadResult<TValue> {
  if (typeof window === "undefined") {
    return { status: "missing" };
  }

  const storageKey = buildScopedStorageKey(key);
  let rawValue: string | null;
  try {
    rawValue = window.localStorage.getItem(storageKey);
  } catch (error) {
    return reportFailure("read", storageKey, storageError(error));
  }
  if (rawValue === null) {
    return { status: "missing" };
  }

  try {
    return { status: "value", value: JSON.parse(rawValue) as TValue };
  } catch {
    return reportFailure("read", storageKey, { status: "malformed" });
  }
}

export function writeJson(
  key: string,
  value: unknown,
  initialReadFailure: JsonStorageFailure | null = null,
): JsonWriteResult {
  const storageKey = buildScopedStorageKey(key);
  // A value derived from defaults must not replace an archive we failed to load.
  if (initialReadFailure !== null) {
    return reportFailure("write", storageKey, initialReadFailure);
  }
  if (typeof window === "undefined") {
    return reportFailure("write", storageKey, { status: "error", reason: "unavailable" });
  }

  try {
    const storage = window.localStorage;
    const rawValue = storage.getItem(storageKey);
    if (rawValue !== null) {
      try {
        JSON.parse(rawValue);
      } catch {
        return reportFailure("write", storageKey, { status: "malformed" });
      }
    }
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      return reportFailure("write", storageKey, { status: "error", reason: "Error" });
    }
    storage.setItem(storageKey, serialized);
    return { status: "saved" };
  } catch (error) {
    return reportFailure("write", storageKey, storageError(error));
  }
}
