import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EventEntryPage } from "./EventEntryPage";
import { EventCreatePage, INITIAL_EVENT_DRAFT } from "./EventCreatePage";
import { EventJoinPage } from "./EventJoinPage";

const entry = { available: true, creationAvailable: true, hasEvent: false, normalActive: false, onJoin: () => undefined, onCreate: () => undefined, onReturn: () => undefined, onHistory: () => undefined } satisfies Parameters<typeof EventEntryPage>[0];
test("dedicated entry separates create and join, and an existing event exposes the return path", () => {
  const markup = renderToStaticMarkup(<EventEntryPage {...entry} />);
  assert.match(markup, /開催へ参加/);
  assert.match(markup, /待機室を作成/);
  assert.match(markup, /開催IDと参加コード/);
  assert.match(markup, /<h1[^>]*>合同・大会<\/h1>/);
  assert.match(markup, /この端末の開催履歴/);
  const inRoom = renderToStaticMarkup(<EventEntryPage {...entry} hasEvent />);
  assert.match(inRoom, /現在の開催へ戻る/);
  assert.doesNotMatch(inRoom, /待機室を作成/);
});

test("event entry distinguishes normal participation, update required, and creation paused", () => {
  const normal = renderToStaticMarkup(<EventEntryPage {...entry} normalActive />);
  assert.equal((normal.match(/ disabled=""/g) ?? []).length, 2);
  assert.match(normal, /通常対戦から退出/);
  const incompatible = renderToStaticMarkup(<EventEntryPage {...entry} available={false} creationAvailable={false} />);
  assert.equal((incompatible.match(/ disabled=""/g) ?? []).length, 2);
  assert.match(incompatible, /アプリを最新版に更新してください/);
  assert.match(incompatible, /通常対戦の受付状況/);
  const paused = renderToStaticMarkup(<EventEntryPage {...entry} creationAvailable={false} />);
  assert.equal((paused.match(/ disabled=""/g) ?? []).length, 1);
  assert.match(paused, /招待済みの開催には参加できます/);
});
test("dedicated Host requires identity; playing Host additionally requires a source", () => {
  const props = { draft: INITIAL_EVENT_DRAFT, onChange: () => undefined, busy: false, error: null, identityReady: true, sourceReady: false, onSubmit: () => undefined, onBack: () => undefined } satisfies Parameters<typeof EventCreatePage>[0];
  const dedicated = renderToStaticMarkup(<EventCreatePage {...props} />);
  assert.doesNotMatch(dedicated, /disabled=""/);
  const playing = renderToStaticMarkup(<EventCreatePage {...props} draft={{ ...INITIAL_EVENT_DRAFT, host_plays: true }} />);
  assert.match(playing, /設定画面で連携ツールを設定/);
  assert.match(playing, /disabled=""/);
});

test("event creation explains participation, automatic codes, and tournament roster in plain language", () => {
  const props = { draft: { ...INITIAL_EVENT_DRAFT, event_type: "TOURNAMENT" as const }, onChange: () => undefined, busy: false, error: null, identityReady: true, sourceReady: true, onSubmit: () => undefined, onBack: () => undefined } satisfies Parameters<typeof EventCreatePage>[0];
  const markup = renderToStaticMarkup(<EventCreatePage {...props} />);
  assert.match(markup, /進行だけ担当する（プレーしない）/);
  assert.match(markup, /参加コード（空欄なら自動生成）/);
  assert.match(markup, /開始時の参加人数で順位の配点/);
  assert.match(markup, /開始後は新しい参加者を追加できません/);
  assert.match(markup, /<option value="SCORE"[^>]*>EX SCORE<\/option>/);
  assert.match(markup, /<option value="MISSCOUNT"[^>]*>BP<\/option>/);
  assert.doesNotMatch(markup, /固定N|PRIVATE|専任Host/);
});

test("event creation always shows both participation options with exactly the current draft selected", () => {
  const props = { draft: INITIAL_EVENT_DRAFT, onChange: () => undefined, busy: false, error: null, identityReady: true, sourceReady: true, onSubmit: () => undefined, onBack: () => undefined } satisfies Parameters<typeof EventCreatePage>[0];
  assert.equal(INITIAL_EVENT_DRAFT.host_plays, false);
  for (const hostPlays of [false, true]) {
    const markup = renderToStaticMarkup(<EventCreatePage {...props} draft={{ ...INITIAL_EVENT_DRAFT, host_plays: hostPlays }} />);
    assert.match(markup, /<fieldset[^>]*><legend[^>]*>自分の参加<\/legend>/);
    assert.match(markup, /自分もプレーする/);
    assert.match(markup, /進行だけ担当する（プレーしない）/);
    assert.doesNotMatch(markup, /role="switch"/);
    const radios = markup.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    assert.equal(radios.length, 2);
    assert.equal(radios.filter(radio => radio.includes('checked=""')).length, 1);
    const play = radios.find(radio => radio.includes('value="play"'));
    const hostOnly = radios.find(radio => radio.includes('value="host-only"'));
    assert.ok(play); assert.ok(hostOnly);
    assert.equal(play.includes('checked=""'), hostPlays);
    assert.equal(hostOnly.includes('checked=""'), !hostPlays);
  }
});
test("join displays caller-owned draft and rejects incomplete ID/code", () => {
  const props = { draft: { roomId: "room", joinCode: "ABCDEFGH" }, onChange: () => undefined, identityReady: true, available: true, busy: false, error: null, onJoin: () => undefined, onBack: () => undefined } satisfies Parameters<typeof EventJoinPage>[0];
  const valid = renderToStaticMarkup(<EventJoinPage {...props} />);
  assert.match(valid, /開催ID/);
  assert.match(valid, /value="room"/);
  assert.match(valid, /value="ABCDEFGH"/);
  assert.doesNotMatch(valid, /disabled=""/);
  assert.match(renderToStaticMarkup(<EventJoinPage {...props} draft={{ roomId: "room", joinCode: "ABC" }} />), /disabled=""/);
});

test("join recommends updating the app for an incompatible snapshot and keeps diagnostics collapsed", () => {
  const props = {
    draft: { roomId: "room", joinCode: "ABCDEFGH" },
    onChange: () => undefined,
    identityReady: true,
    available: true,
    busy: false,
    error: { messageKey: "eventNotice.PROTOCOL_MISMATCH", detail: "PROTOCOL_MISMATCH\nUnsupported event snapshot." },
    onJoin: () => undefined,
    onBack: () => undefined,
  } satisfies Parameters<typeof EventJoinPage>[0];
  const markup = renderToStaticMarkup(<EventJoinPage {...props} />);
  assert.match(markup, /アプリを最新版に更新してから、開催へ接続し直してください/);
  assert.doesNotMatch(markup, /開催に接続できませんでした/);
  assert.match(markup, /<details[^>]*>[\s\S]*Unsupported event snapshot\.[\s\S]*<\/details>/);
  assert.doesNotMatch(markup, /<details[^>]*\sopen/);
});
