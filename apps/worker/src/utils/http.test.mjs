import assert from "node:assert/strict";
import test from "node:test";
import worker from "../index";
import { withCors } from "./http";

const CLIENT_ORIGINS = [
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "http://localhost:1430",
  "http://127.0.0.1:1430",
  "http://localhost:4130",
  "http://127.0.0.1:4130",
  "https://tts1374.github.io",
];
const PREFLIGHT_HEADERS = {
  "access-control-request-method": "POST",
  "access-control-request-headers": "Content-Type, ACCEPT",
};

function request(path, init) {
  return new Request(`https://worker.example${path}`, init);
}

test("Worker serves Web join status to GitHub Pages", async () => {
  const origin = "https://tts1374.github.io";
  const response = await worker.fetch(request("/api/join", { headers: { origin, accept: "application/json" } }), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("vary"), "Origin");
  assert.equal((await response.json()).recruitment_status, "expired");
});

test("Worker accepts JSON preflights from supported clients and Web frontends", async () => {
  for (const origin of CLIENT_ORIGINS) {
    const response = await worker.fetch(request("/api/rooms", {
      method: "OPTIONS",
      headers: { origin, ...PREFLIGHT_HEADERS },
    }), {});
    assert.equal(response.status, 204, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-methods"), "POST, OPTIONS");
    assert.equal(response.headers.get("access-control-allow-headers"), "content-type, accept");
    assert.equal(response.headers.get("vary"), "Origin, Access-Control-Request-Headers");
  }
});

test("Worker accepts a preflight with no requested headers", async () => {
  const origin = "http://tauri.localhost";
  const response = await worker.fetch(request("/api/matchmaking/queue/example", {
    method: "OPTIONS",
    headers: { origin, "access-control-request-method": "DELETE" },
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("access-control-allow-methods"), "GET, DELETE, OPTIONS");
  assert.equal(response.headers.get("vary"), "Origin, Access-Control-Request-Headers");
});

test("Worker uses exact origins for additional deployment configuration", async () => {
  const env = {
    CORS_ADDITIONAL_ORIGINS: " https://preview.example, http://127.0.0.1:5173 , *, null, https://*.example, https://path.example/join ",
  };
  for (const origin of ["https://preview.example", "http://127.0.0.1:5173", "http://tauri.localhost"]) {
    const response = await worker.fetch(request("/api/capabilities", { headers: { origin } }), env);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
  }
  for (const origin of [
    "https://preview.example.invalid",
    "https://tts1374.github.io.invalid",
    "https://*.example",
    "https://path.example/join",
    "*",
    "null",
    "https://unlisted.example",
  ]) {
    const response = await worker.fetch(request("/api/capabilities", { headers: { origin } }), env);
    assert.equal(response.headers.get("access-control-allow-origin"), null, origin);
    assert.equal(response.headers.get("vary"), "Origin");
  }
});

test("Worker omits CORS permission for preflights with an unsupported origin or header", async () => {
  for (const headers of [
    { origin: "https://unlisted.example", ...PREFLIGHT_HEADERS },
    { origin: "http://tauri.localhost", ...PREFLIGHT_HEADERS, "access-control-request-headers": "content-type, x-unlisted" },
  ]) {
    const response = await worker.fetch(request("/api/rooms", { method: "OPTIONS", headers }), {});
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(response.headers.get("access-control-allow-headers"), null);
    assert.equal(response.headers.get("vary"), "Origin, Access-Control-Request-Headers");
  }
});

test("requests without Origin retain their status and body without CORS permission", async () => {
  const response = await worker.fetch(request("/api/capabilities"), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("vary"), "Origin");
  assert.equal((await response.json()).host_event_accept_new, false);

  const preflight = await worker.fetch(request("/api/rooms", { method: "OPTIONS", headers: PREFLIGHT_HEADERS }), {});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  assert.equal(preflight.headers.get("vary"), "Origin, Access-Control-Request-Headers");
});

test("withCors preserves existing Vary values and error details", async () => {
  const original = new Response("Route error", {
    status: 405,
    headers: { allow: "GET, OPTIONS", vary: "Accept-Encoding, origin" },
  });
  const response = withCors(original, request("/api/join", { headers: { origin: "https://tts1374.github.io" } }), ["GET"]);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, OPTIONS");
  assert.equal(response.headers.get("vary"), "Accept-Encoding, origin");
  assert.equal(await response.text(), "Route error");
});
