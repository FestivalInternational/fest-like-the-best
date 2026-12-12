import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/index.js";

const BASE_ENV = {
  WEBHOOK_SECRET: "super-secret-hex-token-1234",
  GITHUB_DISPATCH_TOKEN: "ghp_fake_token_only_actions_write",
  MONDAY_BOARD_ID: "5946082235",
  MONDAY_STATUS_COLUMN_ID: "status",
  MONDAY_TRIGGER_LABEL: "Create Report",
  PUBLISH_ITEM_ID: "9001",
  CHECK_ITEM_ID: "9002",
  GITHUB_REPO: "FestivalInternational/fest-like-the-best",
  GITHUB_WORKFLOW: "sync-schedule.yml",
  GITHUB_REF: "main",
  SYNC_EDITION: "default",
};

function makeReq(path, body, method = "POST") {
  return new Request(`https://sync.example.workers.dev${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("GET /health reports configured status without exposing secrets", async () => {
  const res = await handleRequest(new Request("https://sync.example.workers.dev/health"), BASE_ENV);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data, { ok: true, service: "fest-schedule-sync-trigger", configured: true });
});

test("POST /hook/<wrong-secret> returns 401", async () => {
  const res = await handleRequest(makeReq("/hook/wrong-secret", { challenge: "abc" }), BASE_ENV);
  assert.equal(res.status, 401);
});

test("Monday challenge handshake echoes challenge token", async () => {
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, { challenge: "monday-verify-99" }),
    BASE_ENV,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { challenge: "monday-verify-99" });
});

test("Ignores status updates that are not 'Create Report' (prevents callback loops)", async () => {
  let fetched = false;
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, {
      event: {
        boardId: 5946082235,
        pulseId: 9001,
        columnId: "status",
        value: { label: { text: "Report Created" } },
      },
    }),
    BASE_ENV,
    async () => {
      fetched = true;
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, ignored: "status_not_trigger" });
  assert.equal(fetched, false);
});

test("Ignores other items on the same Reporting Panel board", async () => {
  let fetched = false;
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, {
      event: {
        boardId: 5946082235,
        pulseId: 5946082261, // Stylized Schedule
        columnId: "status",
        value: { label: { text: "Create Report" } },
      },
    }),
    BASE_ENV,
    async () => {
      fetched = true;
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, ignored: "item_not_configured" });
  assert.equal(fetched, false);
});

test("Dispatches GitHub Actions publish run for configured publish item", async () => {
  const calls = [];
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, {
      event: {
        boardId: 5946082235,
        pulseId: 9001,
        columnId: "status",
        value: { label: { text: "Create Report" } },
      },
    }),
    BASE_ENV,
    async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), {
    ok: true,
    dispatched: true,
    mode: "publish",
    edition: "default",
    itemId: "9001",
  });
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://api.github.com/repos/FestivalInternational/fest-like-the-best/actions/workflows/sync-schedule.yml/dispatches",
  );
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${BASE_ENV.GITHUB_DISPATCH_TOKEN}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    ref: "main",
    inputs: {
      edition: "default",
      mode: "publish",
      confirm: "true",
      monday_item_id: "9001",
    },
  });
});

test("Dispatches GitHub Actions dry-run check for configured check item", async () => {
  const calls = [];
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, {
      event: {
        boardId: 5946082235,
        pulseId: 9002,
        columnId: "status",
        value: { label: { text: "Create Report" } },
      },
    }),
    BASE_ENV,
    async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(res.status, 202);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.inputs.mode, "check");
  assert.equal(body.inputs.monday_item_id, "9002");
});

test("Returns 502 if GitHub Actions API rejects dispatch", async () => {
  const res = await handleRequest(
    makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, {
      event: {
        boardId: 5946082235,
        pulseId: 9001,
        columnId: "status",
        value: { label: { text: "Create Report" } },
      },
    }),
    BASE_ENV,
    async () => new Response("Bad credentials", { status: 401 }),
  );
  assert.equal(res.status, 502);
  const data = await res.json();
  assert.equal(data.status, 401);
});

test("Rejects oversized webhook payloads with 413", async () => {
  const big = "x".repeat(40 * 1024);
  const res = await handleRequest(makeReq(`/hook/${BASE_ENV.WEBHOOK_SECRET}`, big), BASE_ENV);
  assert.equal(res.status, 413);
});
