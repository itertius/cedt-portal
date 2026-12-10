#!/usr/bin/env node
// Fake Anthropic Messages API for local dev and e2e. Serves scripted replies; never calls Claude.
// Usage: node apps/web/scripts/mock-anthropic.mjs   (http://localhost:4070), then
//   ANTHROPIC_BASE_URL=http://localhost:4070 ANTHROPIC_API_KEY=mock
// POST /v1/messages        next scripted reply from the queue, or a default end_turn text.
// Test hooks:
//   PUT    /__test/script    JSON array of replies; replaces the queue. A reply is a partial
//                            Message: { content, stop_reason?, model?, usage? }.
//   GET    /__test/requests  every request body received, oldest first.
//   DELETE /__test/requests  forget recorded requests and the queue.
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_ANTHROPIC_PORT ?? 4070);
let queue = [];
let requests = [];
let seq = 0;

const DEFAULT_REPLY = { content: [{ type: "text", text: "Mock answer from the assistant." }] };

function toMessage(reply, body) {
  const content = reply.content ?? DEFAULT_REPLY.content;
  return {
    id: `msg_mock_${++seq}`,
    type: "message",
    role: "assistant",
    model: reply.model ?? body.model ?? "claude-opus-5-5",
    content,
    stop_reason:
      reply.stop_reason ?? (content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn"),
    stop_sequence: null,
    stop_details: null,
    usage: {
      input_tokens: 1200,
      output_tokens: 300,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      ...reply.usage,
    },
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => resolve(body));
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const json = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "request-id": `req_mock_${seq}` });
    res.end(JSON.stringify(body));
  };

  if (req.method === "POST" && url.pathname === "/v1/messages") {
    const raw = await readBody(req);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, {
        type: "error",
        error: { type: "invalid_request_error", message: "bad json" },
      });
    }
    requests.push(body);
    if (body.stream) {
      return json(400, {
        type: "error",
        error: { type: "invalid_request_error", message: "mock: streaming not supported" },
      });
    }
    return json(200, toMessage(queue.shift() ?? DEFAULT_REPLY, body));
  }
  if (url.pathname === "/__test/script" && req.method === "PUT") {
    queue = JSON.parse((await readBody(req)) || "[]");
    return json(200, { ok: true, queued: queue.length });
  }
  if (url.pathname === "/__test/requests" && req.method === "GET") return json(200, requests);
  if (url.pathname === "/__test/requests" && req.method === "DELETE") {
    requests = [];
    queue = [];
    return json(200, { ok: true });
  }
  json(404, { type: "error", error: { type: "not_found_error", message: "not found" } });
}).listen(PORT, () => console.log(`mock Anthropic on http://localhost:${PORT}`));
