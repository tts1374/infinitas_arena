import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EventCreatePage, INITIAL_EVENT_DRAFT } from "./EventCreatePage";
import { EventJoinPage } from "./EventJoinPage";

const noOp = () => undefined;
const create = {
  draft: { ...INITIAL_EVENT_DRAFT, event_name: "  大会  " },
  identityReady: true, sourceReady: false, busy: false, error: null,
  onChange: noOp, onSubmit: noOp, onBack: noOp,
} satisfies Parameters<typeof EventCreatePage>[0];
const join = {
  draft: { roomId: "example-room", joinCode: "ABCDEFGH" },
  identityReady: true, available: true, busy: false, error: null,
  onChange: noOp, onJoin: noOp, onBack: noOp,
} satisfies Parameters<typeof EventJoinPage>[0];

test("create shows recovery guidance and starts with technical details closed", () => {
  const error = {
    messageKey: "app.eventCreateFailed",
    detail: "HTTP 503: Service unavailable",
  } satisfies NonNullable<Parameters<typeof EventCreatePage>[0]["error"]>;
  const markup = renderToStaticMarkup(<EventCreatePage {...create} error={error} />);
  assert.match(markup, /role="alert">待機室を作成できませんでした。設定と通信状況を確認して、もう一度お試しください。<\/p>/);
  assert.match(markup, /<details[^>]*><summary[^>]*>トラブルの詳細<\/summary><p[^>]*>HTTP 503: Service unavailable<\/p><\/details>/);
  assert.doesNotMatch(markup, /<details[^>]*\bopen\b/);
  assert.ok(markup.includes('value="  大会  "'));
});

test("join errors retain both inputs and show available details under a closed disclosure", () => {
  const error = {
    messageKey: "eventNotice.EVENT_JOIN_REJECTED",
    detail: "Event join rejected.",
  } satisfies NonNullable<Parameters<typeof EventJoinPage>[0]["error"]>;
  const markup = renderToStaticMarkup(<EventJoinPage {...join} error={error} />);
  assert.match(markup, /role="alert">開催に参加できませんでした。開催IDと参加コードを確認してください。<\/p>/);
  assert.match(markup, /<details[^>]*><summary[^>]*>トラブルの詳細<\/summary><p[^>]*>Event join rejected\.<\/p><\/details>/);
  assert.doesNotMatch(markup, /<details[^>]*\bopen\b/);
  assert.match(markup, /value="example-room"/);
  assert.match(markup, /value="ABCDEFGH"/);
  assert.doesNotMatch(renderToStaticMarkup(<EventJoinPage {...join} error={{ messageKey: error.messageKey }} />), /<details/);
});

test("identity and source notices use the settings labels, and pending join prevents a duplicate submit", () => {
  for (const markup of [
    renderToStaticMarkup(<EventCreatePage {...create} identityReady={false} />),
    renderToStaticMarkup(<EventJoinPage {...join} identityReady={false} />),
  ]) {
    assert.match(markup, /設定画面でDJ NAMEを登録してください/);
    assert.doesNotMatch(markup, /Player ID|プレイヤーID|結果の取得元/);
  }
  const pending = renderToStaticMarkup(<EventJoinPage {...join} busy />);
  assert.match(pending, /type="submit" disabled=""[^>]*>開催へ接続中…/);
});
