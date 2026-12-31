export const GAMEPAD_ACTIONS = ["confirm", "cancel", "refresh", "skip"] as const;
export type GamepadAction = typeof GAMEPAD_ACTIONS[number];

export const FACE_CODES = ["south", "east", "west", "north"] as const;
const MAPPED_CODES = new Set<string>([
  ...FACE_CODES,
  "back", "guide", "start", "leftStick", "rightStick", "leftShoulder", "rightShoulder",
  "misc1", "paddle1", "paddle2", "paddle3", "paddle4", "touchpad",
]);

export interface GamepadBinding {
  code: string;
  label: string;
}

export type GamepadBindings = Record<GamepadAction, GamepadBinding>;

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  confirm: { code: "south", label: "A ボタン" },
  cancel: { code: "east", label: "B ボタン" },
  refresh: { code: "north", label: "Y ボタン" },
  skip: { code: "west", label: "X ボタン" },
};

export interface GamepadSettingsValues {
  gamepadEnabled: boolean;
  gamepadDeviceId: string | null;
  gamepadDeviceName: string | null;
  gamepadBindings: GamepadBindings;
}

type RawGamepadSettings = Partial<Record<keyof GamepadSettingsValues, unknown>>;

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readBinding(raw: unknown): GamepadBinding | null {
  if (typeof raw !== "object" || raw === null || !("code" in raw) || !("label" in raw)) return null;
  const { code, label } = raw;
  const validCode = typeof code === "string" && (MAPPED_CODES.has(code) ||
    (/^button:(0|[1-9]\d{0,2})$/.test(code) && Number(code.slice(7)) <= 255));
  const displayLabel = nonEmptyString(label);
  return validCode && displayLabel !== null ? { code, label: displayLabel } : null;
}

function normalizeBindings(raw: unknown): GamepadBindings {
  if (typeof raw !== "object" || raw === null) return DEFAULT_GAMEPAD_BINDINGS;
  const input = raw as Partial<Record<GamepadAction, unknown>>;
  const bindings: GamepadBindings = { ...DEFAULT_GAMEPAD_BINDINGS };
  const used = new Set<string>();
  const missing: GamepadAction[] = [];
  for (const action of GAMEPAD_ACTIONS) {
    const binding = readBinding(input[action]);
    if (binding === null || used.has(binding.code)) {
      missing.push(action);
    } else {
      bindings[action] = binding;
      used.add(binding.code);
    }
  }
  // Fill available defaults first so a partial assignment changes as few
  // action positions as possible.
  const displaced = missing.filter(action => {
    const code = bindings[action].code;
    if (used.has(code)) return true;
    used.add(code);
    return false;
  });
  const freeDefaults = Object.values(DEFAULT_GAMEPAD_BINDINGS).filter(binding => !used.has(binding.code));
  for (const [index, action] of displaced.entries()) {
    bindings[action] = freeDefaults[index]!;
  }
  return bindings;
}

export function normalizeGamepadSettings(raw: RawGamepadSettings | null): GamepadSettingsValues {
  const gamepadDeviceId = nonEmptyString(raw?.gamepadDeviceId);
  return {
    gamepadEnabled: raw?.gamepadEnabled === true,
    gamepadDeviceId,
    gamepadDeviceName: gamepadDeviceId === null ? null : nonEmptyString(raw?.gamepadDeviceName),
    gamepadBindings: normalizeBindings(raw?.gamepadBindings),
  };
}

export type GamepadDirection = "up" | "down" | "left" | "right";

export interface GamepadButton extends GamepadBinding {
  direction: GamepadDirection | null;
}

export function assignGamepadButton(
  bindings: GamepadBindings,
  action: GamepadAction,
  button: GamepadButton,
): GamepadBindings | null {
  if (button.direction !== null) return null;
  const binding = readBinding(button);
  if (binding === null) return null;
  const duplicate = GAMEPAD_ACTIONS.find(other => other !== action && bindings[other].code === binding.code);
  return {
    ...bindings,
    ...(duplicate ? { [duplicate]: bindings[action] } : {}),
    [action]: binding,
  };
}
