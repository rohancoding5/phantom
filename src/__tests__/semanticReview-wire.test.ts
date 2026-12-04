import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { semanticReview } from "../semanticReview.js";
import type { Finding } from "../types.js";
import { withTempDir, writeTree } from "./test-utils.js";

function startFakeMessagesServer(payload: unknown, stopReason = "end_turn"): Promise<{ server: Server; url: string; requests: unknown[] }> {
  const requests: unknown[] = [];
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude-opus-5-5",
            stop_reason: stopReason,
            stop_sequence: null,
            content: [{ type: "text", text: JSON.stringify(payload) }],
            usage: { input_tokens: 50, output_tokens: 80 },
          }),
        );
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolvePromise({ server, url: `http://127.0.0.1:${port}`, requests });
    });
  });
}

const finding: Finding = {
  package: "expresss",
  ecosystem: "npm",
  severity: "high",
  rule: "lookalike",
  detail: "expresss is very close to the popular express.",
  where: ["src/server.ts:2"],
};

test("semanticReview sends the flagged code and reads the verdicts back", async () => {
  const verdicts = [{ package: "expresss", verdict: "likely_made_up", reasoning: "one letter off from express.", suggestedPackage: "express" }];
  const { server, url, requests } = await startFakeMessagesServer({ verdicts });
  try {
    await withTempDir(async (root) => {
      await writeTree(root, { "src/server.ts": `// app\nimport express from "expresss";\nconst app = express();\n` });
      const result = await semanticReview(root, [finding], { apiKey: "test-key", baseURL: url });
      assert.deepEqual(result, verdicts);
    });
    const sent = requests[0] as { model: string; fallbacks: unknown; messages: { content: string }[] };
    assert.equal(sent.model, "claude-opus-5-5");
    assert.equal(sent.fallbacks, "default");
    assert.match(sent.messages[0].content, /<package name="expresss" ecosystem="npm">/);
    assert.match(sent.messages[0].content, /2 \| import express from "expresss";/);
  } finally {
    server.close();
  }
});

test("semanticReview says so when Claude declines", async () => {
  const { server, url } = await startFakeMessagesServer({ verdicts: [] }, "refusal");
  try {
    await assert.rejects(() => semanticReview("/nowhere", [finding], { apiKey: "test-key", baseURL: url }), /declined/);
  } finally {
    server.close();
  }
});

test("semanticReview doesn't call anything when there is nothing to review", async () => {
  assert.deepEqual(await semanticReview("/nowhere", [], { apiKey: "test-key", baseURL: "http://127.0.0.1:9" }), []);
});
