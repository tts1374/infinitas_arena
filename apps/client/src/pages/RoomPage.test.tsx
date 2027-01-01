import assert from "node:assert/strict";
import test from "node:test";
import type { RoomStateSnapshot, SongUnlockSettings } from "@infinitas/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { getVisualScenario } from "../dev/visual-scenarios";
import { i18n } from "../i18n";
import { roomStore } from "../stores/room-store";
import { sourceStore } from "../stores/source-store";
import { settingsStore } from "../stores/settings-store";
import { RoomPage } from "./RoomPage";

function renderScenario(
  id: string,
  update: (snapshot: RoomStateSnapshot) => RoomStateSnapshot,
  withRoundResults = true,
  guest = false,
): string {
  const previous = roomStore.getState();
  const scenario = getVisualScenario(id);
  assert.ok(scenario);
  const snapshot = update(scenario.room.snapshot);
  try {
    roomStore.setState({
      ...previous,
      ...scenario.room,
      snapshot,
      resultReady: withRoundResults ? scenario.room.resultReady : null,
      connectionPlayerId: guest ? snapshot.players.find(player => player.player_id !== snapshot.host_player_id)?.player_id ?? null : snapshot.host_player_id,
    });
    return renderToStaticMarkup(<RoomPage />);
  } finally {
    roomStore.setState(previous);
  }
}

test("ARENA と BPL のチャットログと吹き出しは選択言語で受信フレーズを表示する", async (t) => {
  const postedAt = "2026-12-24T12:00:00.000Z";
  t.mock.method(Date, "now", () => Date.parse(postedAt));
  t.after(async () => { await i18n.changeLanguage("ja"); });

  for (const [locale, expected] of [["ja", "ありがとうよろしく"], ["en", "Thanks Good luck"], ["ko", "고마워요 잘 부탁해"]]) {
    await i18n.changeLanguage(locale);
    for (const id of ["arena-lobby", "bpl-lobby"]) {
      const markup = renderScenario(id, (snapshot) => ({
        ...snapshot,
        players: snapshot.players.map((player) => player.player_id === snapshot.host_player_id
          ? { ...player, display_name: "SENDER" }
          : player),
        quick_chat_messages: [{
          message_id: "received",
          player_id: snapshot.host_player_id,
          phrase_ids: ["a-002", "ya-001"],
          message: "ありがとうよろしく",
          posted_at: postedAt,
        }],
      }));
      assert.ok(markup.includes(`>SENDER: ${expected}<`), `${id} ${locale}: log`);
      assert.ok(markup.includes(`>${expected}<div `), `${id} ${locale}: bubble`);
    }
  }
});

test("ARENA と BPL の確定結果はサーバーが返した非レート理由を選択言語で表示する", async (t) => {
  t.after(() => i18n.changeLanguage("ja"));
  for (const [locale, expected] of [
    ["ja", "非公開ルームのため、この対戦はレートに反映されません。"],
    ["en", "This private match does not affect your rating."],
    ["ko", "비공개 방에서 열린 대전이므로 레이팅에 반영되지 않습니다."],
  ] as const) {
    await i18n.changeLanguage(locale);
    for (const id of ["arena-result", "bpl-final"]) {
      const markup = renderScenario(id, snapshot => snapshot);
      assert.ok(markup.includes(expected), `${locale}: ${id}`);
      assert.doesNotMatch(markup, /private_room/);
    }
  }
});

test("ゲームパッドが有効なルームだけに初期フォーカス、インラインチャットと割り当てガイドを表示する", () => {
  const previous = settingsStore.getState();
  try {
    settingsStore.setState({ ...previous, draft: { ...previous.draft, gamepadEnabled: false } });
    const off = renderScenario("arena-lobby", snapshot => snapshot);
    assert.doesNotMatch(off, /gp-(guide-bar|focused|chat-inline)/);
    assert.match(off, /fixed bottom-6 right-6.*クイックチャットを開く/);

    settingsStore.setState({ ...previous, draft: { ...previous.draft, gamepadEnabled: true,
      gamepadBindings: { ...previous.draft.gamepadBindings, confirm: { code: "leftShoulder", label: "L1" } },
    } });
    const host = renderScenario("arena-lobby", snapshot => snapshot);
    assert.match(host, /gp-focused[^>]*>.*START MATCH.*gp-pad-badge/);
    assert.match(host, /gp-chat-inline.*クイックチャットを開く/);
    assert.match(host, /gp-guide-bar.*<kbd>L1<\/kbd>試合開始/);
    const guest = renderScenario("arena-lobby", snapshot => snapshot, true, true);
    assert.match(guest, /gp-focused[^>]*>(?:READY UP|CANCEL READY)/);
    assert.match(guest, /<kbd>L1<\/kbd>READY 切替/);

    const selecting = renderScenario("arena-picking", snapshot => snapshot);
    assert.match(selecting, /daken-cursor-card[^>]*gp-focused/);
    assert.match(selecting, /gp-guide-bar.*状態を再取得/);
    const submitted = renderScenario("arena-picking", snapshot => ({
      ...snapshot,
      picks: [...snapshot.picks, { ...snapshot.picks[0]!, player_id: snapshot.host_player_id }],
    }));
    assert.match(submitted, /gp-chat-drawer gp-focused/);
    assert.match(submitted, /提出済み待機.*行切替.*<kbd>L1・→<\/kbd>コメント欄へ/);
    const closed = renderScenario("room-closed", snapshot => snapshot);
    assert.match(closed, /gp-focused[^>]*>ロビー一覧へ戻る/);
  } finally {
    settingsStore.setState(previous);
  }
});

test("どちらの演奏中状態でも通常フォーカスを消し、パッドのロック解除操作を表示しない", () => {
  const settings = settingsStore.getState();
  const source = sourceStore.getState();
  try {
    settingsStore.setState({ ...settings, draft: { ...settings.draft, gamepadEnabled: true } });
    for (const id of ["arena-playing", "arena-picking"]) {
      sourceStore.setState({ ...source, connectionStatus: "RUNNING", dakenScreenMode: id === "arena-playing" ? "select" : "play" });
      const markup = renderScenario(id, snapshot => snapshot);
      assert.match(markup, /gp-guide-locked.*演奏中自動ロック.*通常入力を自動ロック中/);
      assert.doesNotMatch(markup, /gp-focused|ロック解除|手動ロック/);
    }
  } finally {
    sourceStore.setState(source);
    settingsStore.setState(settings);
  }
});

const readyUnlocks = {
  bit_unlocked: true,
  djp_unlocked: true,
  allow_leggendaria: true,
  owned_pack_ids: [29, 42],
} satisfies SongUnlockSettings;

const unsetUnlocks = {
  bit_unlocked: false,
  djp_unlocked: false,
  allow_leggendaria: false,
  owned_pack_ids: [],
} satisfies SongUnlockSettings;

for (const id of ["arena-lobby", "bpl-lobby"]) {
  test(`${id} は共通条件と未設定メンバーのバッジだけを表示する`, () => {
    const markup = renderScenario(id, (snapshot) => ({
      ...snapshot,
      players: snapshot.players.map((player, index) => ({
        ...player,
        song_unlocks: index === 0 ? readyUnlocks : unsetUnlocks,
      })),
    }));
    assert.match(markup, /共通解禁条件.*BIT OFF.*共通パック 0/);
    assert.match(markup, /未設定のメンバー（\d人）がいるため選曲範囲が狭くなっています/);
    assert.match(markup, /解禁未設定/);
    assert.doesNotMatch(markup, /29,\s*42|inf_pack_id|song_unlocks/);
  });
}

test("ARENA の共通解禁条件と未設定表示は切断中のプレイヤーを除外し、再接続時に戻す", () => {
  const renderLobby = (reconnected: boolean) => renderScenario("arena-lobby", (snapshot) => ({
    ...snapshot,
    players: snapshot.players.map((player, index) => ({
      ...player,
      connected: index !== 3 || reconnected,
      song_unlocks: index === 3 ? unsetUnlocks : readyUnlocks,
    })),
  }));

  const disconnected = renderLobby(false);
  assert.ok(disconnected.includes(">ARENA_PRO<"), "切断中もプレイヤーカードは残る");
  assert.ok(/共通解禁条件.*BIT ON.*DJP ON.*LEGGENDARIA ON.*共通パック 2/.test(disconnected), "接続中の3人で共通条件を計算する");
  assert.ok(!/解禁未設定|未設定のメンバー/.test(disconnected), "切断中のプレイヤーを警告とバッジに含めない");

  const reconnected = renderLobby(true);
  assert.ok(/共通解禁条件.*BIT OFF.*DJP OFF.*LEGGENDARIA OFF.*共通パック 0/.test(reconnected), "再接続したプレイヤーを共通条件に含める");
  assert.ok(reconnected.includes("未設定のメンバー（1人）"));
  assert.equal(reconnected.match(/>解禁未設定</g)?.length, 1);
});

test("ロビーで一部の解禁条件だけが OFF の場合は通常表示にする", () => {
  const markup = renderScenario("arena-lobby", (snapshot) => ({
    ...snapshot,
    players: snapshot.players.map((player, index) => ({
      ...player,
      song_unlocks: { ...readyUnlocks, allow_leggendaria: index === 0 },
    })),
  }));
  assert.match(markup, /共通解禁条件.*LEGGENDARIA OFF.*共通パック 2/);
  assert.doesNotMatch(markup, /解禁未設定|選曲範囲が狭く|設定を変更するには/);
});

test("選曲中と自分の選曲完了後の両方で確定済みの共通条件を表示する", () => {
  for (const id of ["arena-picking", "arena-cut-in"]) {
    const markup = renderScenario(id, (snapshot) => ({
      ...snapshot,
      match_song_unlock_filter: {
        include_bit: false,
        include_djp: true,
        include_leggendaria: true,
        common_pack_ids: [29, 42],
      },
    }));
    assert.equal(markup.match(/共通解禁条件（確定）/g)?.length, 1, id);
    assert.match(markup, /BIT OFF.*DJP ON.*共通パック 2/, id);
    assert.match(markup, /BIT解禁曲は候補から除外されています/, id);
    assert.doesNotMatch(markup, /解禁未設定|29,\s*42|match_song_unlock_filter/, id);
  }
});

test("ARENA のライブスコアは開始待ち、確定、スキップ、タイムアウトを区別する", () => {
  const labels = ["開始待ち", "✓ 確定", "スキップ", "タイムアウト"];
  const markup = renderScenario("arena-playing", (snapshot) => {
    const currentRound = snapshot.current_round;
    const entry = currentRound?.confirmed[0];
    const [, skipped, timeout] = snapshot.players;
    assert.ok(currentRound && entry && skipped && timeout);
    const confirmed = [
      entry,
      { ...entry, player_id: skipped.player_id, status: "SKIPPED", metric_value: 0 },
      { ...entry, player_id: timeout.player_id, status: "TIMEOUT", metric_value: 0 },
    ] satisfies typeof currentRound.confirmed;
    return { ...snapshot, current_round: { ...currentRound, confirmed } };
  });
  for (const label of labels) assert.ok(markup.includes(`>${label}<`), label);
  assert.match(markup, /aria-label="EX SCORE ライブスコア"/);
  assert.match(markup, /IN PLAY/);
  assert.doesNotMatch(markup, />(?:UNCONFIRMED|PLAYED|SKIPPED|TIMEOUT)</);
});

test("BPL は選曲の残り時間とプレイヤーの結果名を表示する", (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-24T12:00:00.000Z"));
  const markup = renderScenario("bpl-playing", (snapshot) => {
    const currentRound = snapshot.current_round;
    assert.ok(currentRound);
    return {
      ...snapshot,
      current_round: { ...currentRound, round_started_at: new Date(Date.now() - 39_000).toISOString() },
      settings: { ...snapshot.settings, win_metric: "MISSCOUNT" },
    };
  });
  assert.match(markup, /MUSIC SELECT.*>6<span>sec<.*開始まであと少し/);
  assert.match(markup, /aria-label="BP ライブスコア".*>✓ 確定<.*>開始待ち</);
  assert.doesNotMatch(markup, /TIME SYNC BEEP|>(?:UNCONFIRMED|PLAYED|MISS COUNT)</);
});

for (const [id, heading] of [["arena-result", "MATCH FINALIZED"], ["bpl-final", "FINAL RESULT"]] as const) {
  test(`${id} の最終結果ヘッダーは終了理由を日本語で表示する`, () => {
    const cases = [[null, "全ラウンドが完了しました"], ["HOST_ABORTED", "ホストが対戦を中断しました"]] as const;
    for (const [close_reason, label] of cases) {
      const markup = renderScenario(id, (snapshot) => ({ ...snapshot, close_reason }), false);
      assert.ok(markup.includes(label), "最終結果に終了理由がある");
      assert.ok(markup.includes(`>${heading}<`));
      assert.doesNotMatch(markup, /ALL_ROUNDS_COMPLETED|HOST_ABORTED/);
    }
  });
}
