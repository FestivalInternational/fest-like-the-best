import { timingSafeEqual } from "node:crypto";

const MAX_BODY_BYTES = 32 * 1024;
const MAX_CHALLENGE_LEN = 256;
const VALID_EDITIONS = new Set(["default", "2026", "2027"]);

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function parseIdList(raw) {
  return new Set(
    String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s)),
  );
}

/**
 * Constant-time token check: hash both values with SHA-256 first so differing lengths
 * never short-circuit or leak secret length via timing.
 */
async function verifySecret(provided, expected) {
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(provided))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(expected))),
  ]);
  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
}

/**
 * Read a bounded request body so oversized payloads cannot exhaust Worker memory.
 */
async function readBoundedText(request, maxBytes) {
  const contentLength = request.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    return { error: "payload_too_large" };
  }
  if (!request.body) return { text: "" };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { error: "payload_too_large" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(combined) };
}

function extractStatusLabel(event) {
  if (!event || typeof event !== "object") return "";
  const val = event.value;
  if (val && typeof val === "object") {
    if (val.label && typeof val.label === "object" && typeof val.label.text === "string") {
      return val.label.text.trim();
    }
    if (typeof val.label === "string") {
      return val.label.trim();
    }
  }
  return "";
}

export async function handleRequest(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);

  if (url.pathname === "/health") {
    if (request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }
    return jsonResponse({
      ok: true,
      service: "fest-schedule-sync-trigger",
      configured: Boolean(
        env.WEBHOOK_SECRET &&
          env.GITHUB_DISPATCH_TOKEN &&
          (parseIdList(env.PUBLISH_ITEM_ID).size > 0 || parseIdList(env.CHECK_ITEM_ID).size > 0),
      ),
    });
  }

  if (!url.pathname.startsWith("/hook/")) {
    return jsonResponse({ error: "Not found" }, 404);
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  if (!env.WEBHOOK_SECRET) {
    console.error(JSON.stringify({ event: "config_error", detail: "WEBHOOK_SECRET is not set" }));
    return jsonResponse({ error: "Webhook relay is not configured" }, 500);
  }

  const providedSecret = url.pathname.slice("/hook/".length);
  if (!providedSecret || providedSecret.includes("/") || !(await verifySecret(providedSecret, env.WEBHOOK_SECRET))) {
    console.log(JSON.stringify({ event: "auth_rejected", method: request.method }));
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const bodyResult = await readBoundedText(request, MAX_BODY_BYTES);
  if (bodyResult.error === "payload_too_large") {
    return jsonResponse({ error: "Payload too large" }, 413);
  }

  let payload;
  try {
    payload = JSON.parse(bodyResult.text || "{}");
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return jsonResponse({ error: "Expected JSON object" }, 400);
  }

  // Monday.com sends a one-time challenge handshake when registering a webhook URL.
  if (typeof payload.challenge === "string" && payload.challenge.length > 0 && payload.challenge.length <= MAX_CHALLENGE_LEN) {
    console.log(JSON.stringify({ event: "monday_challenge_verified" }));
    return jsonResponse({ challenge: payload.challenge }, 200);
  }

  const ev = payload.event;
  if (!ev || typeof ev !== "object") {
    return jsonResponse({ error: "Missing event object" }, 400);
  }

  const expectedBoard = String(env.MONDAY_BOARD_ID || "").trim();
  const boardId = String(ev.boardId ?? "").trim();
  if (!expectedBoard || boardId !== expectedBoard) {
    console.log(JSON.stringify({ event: "ignored", reason: "board_mismatch", boardId }));
    return jsonResponse({ ok: true, ignored: "board_mismatch" }, 200);
  }

  const expectedCol = String(env.MONDAY_STATUS_COLUMN_ID || "status").trim();
  const columnId = String(ev.columnId ?? "").trim();
  if (columnId !== expectedCol) {
    console.log(JSON.stringify({ event: "ignored", reason: "column_mismatch", columnId }));
    return jsonResponse({ ok: true, ignored: "column_mismatch" }, 200);
  }

  const expectedLabel = String(env.MONDAY_TRIGGER_LABEL || "Create Report").trim().toLowerCase();
  const statusLabel = extractStatusLabel(ev);
  if (statusLabel.toLowerCase() !== expectedLabel) {
    console.log(JSON.stringify({ event: "ignored", reason: "status_not_trigger", statusLabel }));
    return jsonResponse({ ok: true, ignored: "status_not_trigger" }, 200);
  }

  const pulseId = String(ev.pulseId ?? "").trim();
  const publishIds = parseIdList(env.PUBLISH_ITEM_ID);
  const checkIds = parseIdList(env.CHECK_ITEM_ID);

  let mode = null;
  if (publishIds.has(pulseId)) {
    mode = "publish";
  } else if (checkIds.has(pulseId)) {
    mode = "check";
  } else {
    console.log(JSON.stringify({ event: "ignored", reason: "item_not_configured", pulseId }));
    return jsonResponse({ ok: true, ignored: "item_not_configured" }, 200);
  }

  if (!env.GITHUB_DISPATCH_TOKEN) {
    console.error(JSON.stringify({ event: "config_error", detail: "GITHUB_DISPATCH_TOKEN is not set" }));
    return jsonResponse({ error: "GitHub dispatch token is not configured" }, 500);
  }

  const repo = String(env.GITHUB_REPO || "FestivalInternational/fest-like-the-best").trim();
  const workflow = String(env.GITHUB_WORKFLOW || "sync-schedule.yml").trim();
  const ref = String(env.GITHUB_REF || "main").trim();
  const rawEdition = String(env.SYNC_EDITION || "default").trim();
  const edition = VALID_EDITIONS.has(rawEdition) ? rawEdition : "default";

  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const ghResp = await fetchImpl(dispatchUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "fest-schedule-sync-trigger/1.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ref,
      inputs: {
        edition,
        mode,
        confirm: "true",
        monday_item_id: pulseId,
      },
    }),
  });

  if (!ghResp.ok) {
    const errText = (await ghResp.text()).slice(0, 500);
    console.error(
      JSON.stringify({
        event: "github_dispatch_failed",
        status: ghResp.status,
        mode,
        edition,
        pulseId,
        detail: errText,
      }),
    );
    return jsonResponse({ error: "GitHub workflow dispatch failed", status: ghResp.status }, 502);
  }

  console.log(JSON.stringify({ event: "workflow_dispatched", mode, edition, pulseId, repo, workflow }));
  return jsonResponse({ ok: true, dispatched: true, mode, edition, itemId: pulseId }, 202);
}

export default {
  async fetch(request, env, _ctx) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error(JSON.stringify({ event: "unhandled_error", error: message }));
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },
};
