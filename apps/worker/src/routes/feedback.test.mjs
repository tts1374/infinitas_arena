import assert from "node:assert/strict";
import test from "node:test";
import { handlePostFeedback } from "./feedback";

function buildValidFeedbackRequest() {
  return new Request("https://worker.example/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cf-connecting-ip": "203.0.113.10",
    },
    body: JSON.stringify({
      category: "other",
      title: "テスト送信",
      body: {
        content: "動作確認メッセージ",
      },
      client: {
        appVersion: "1.5.0",
        platform: "windows",
        screen: "settings",
        sentAt: "2026-12-24T00:00:00.000Z",
      },
    }),
  });
}

test("handlePostFeedback logs unexpected errors and returns a generic 500 message", async () => {
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };

  try {
    const response = await handlePostFeedback(buildValidFeedbackRequest(), {
      FEEDBACK_KV: {
        get: async () => {
          throw new Error("KV namespace secret-detail failure");
        },
        put: async () => {},
      },
    });

    assert.equal(response.status, 500);
    const body = await response.json();
    assert.deepEqual(body, {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error.",
      },
    });
    assert.equal(JSON.stringify(body).includes("secret-detail"), false);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].includes("feedback_unexpected_error"), true);
    assert.equal(logged[0].includes("KV namespace secret-detail failure"), true);
  } finally {
    console.error = originalConsoleError;
  }
});

test("handlePostFeedback preserves explicit FeedbackApiError responses without error logging", async () => {
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };

  try {
    const request = new Request("https://worker.example/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ category: "invalid" }),
    });
    const response = await handlePostFeedback(request, {});

    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "VALIDATION_ERROR");
    assert.equal(body.error.message, "category is invalid");
    assert.equal(logged.length, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test("handlePostFeedback returns a generic 500 for an opaque rejection from KV", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const response = await handlePostFeedback(buildValidFeedbackRequest(), {
    FEEDBACK_KV: {
      get: async () => {
        throw Object.create(null);
      },
    },
  });

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "Internal server error." },
  });
  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(log.mock.calls[0].arguments[0]), {
    event: "feedback_unexpected_error",
    error: { type: "object" },
  });
});
