import type { SourceType } from "../enums/source";

// Current desktop options. SOURCE_TYPES retains the protocol and archive values.
export const SOURCE_OPTIONS = ["daken_counter_v3"] as const satisfies readonly SourceType[];

export const SOURCE_FIXED_PER_DEVICE = true;
export const SOURCE_CHANGE_ALLOWED_IN_ROOM = false;

export const SOURCE_ERROR_CODE = "SOURCE_UNAVAILABLE" as const;
