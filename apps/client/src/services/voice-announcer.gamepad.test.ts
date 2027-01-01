import assert from "node:assert/strict";
import test from "node:test";
import { settingsStore } from "../stores/settings-store";
import { playRoomPadFeedback } from "./voice-announcer";

test("ゲームパッド操作音4種は演出SEのオン・オフに関係なくマスター音量だけを使う", async (t) => {
  const previous = settingsStore.getState();
  const starts: number[] = [];
  const frequencies: number[] = [];
  const peaks: number[] = [];
  class TestAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    createOscillator() {
      return {
        frequency: {
          setValueAtTime(hertz: number) { frequencies.push(hertz); },
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start(at: number) { starts.push(at); },
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(value: number) { if (value > 0) peaks.push(value); },
        },
        connect() {},
      };
    }
  }
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: TestAudioContext } });
  t.after(() => {
    settingsStore.setState(previous);
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const sound = (enabled: boolean, muted: boolean, volume: number, presentation: boolean) =>
    settingsStore.setState({ ...previous, saved: { ...previous.saved,
      voiceEnabled: enabled, voiceMuted: muted, voiceVolume: volume, enablePresentationSe: presentation,
    } });

  sound(true, false, 50, false);
  for (const kind of ["stage", "confirm", "cancel", "error"] as const) await playRoomPadFeedback(kind);
  assert.equal(starts.length, 4);
  assert.equal(new Set(frequencies).size, 4);
  assert.deepEqual(peaks, Array(4).fill(0.09));

  sound(true, false, 100, true);
  await playRoomPadFeedback("confirm");
  assert.equal(peaks.at(-1), 0.18);
  for (const [enabled, muted, volume] of [[false, false, 100], [true, true, 100], [true, false, 0]] as const) {
    sound(enabled, muted, volume, false);
    await playRoomPadFeedback("error");
  }
  assert.equal(starts.length, 5);
});
