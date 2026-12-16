#!/usr/bin/env node
// Mock mínimo do `codex app-server` para o smoke test (sem rede, sem custo).
import readline from "node:readline";

const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
let threadId = null;
let turnId = null;

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }

  // Resposta à aprovação que pedimos (id 900): conclui o turno.
  if (msg.id === "req:900/x.y" && msg.result) {
    send({ method: "serverRequest/resolved", params: { threadId, requestId: "req:900/x.y" } });
    send({ method: "item/completed", params: { threadId, turnId, item: {
      type: "commandExecution", id: "cmd1", command: "ls", cwd: process.cwd(),
      status: msg.result.decision === "decline" ? "declined" : "completed",
      aggregatedOutput: "arquivo.txt\n", exitCode: 0, durationMs: 12, commandActions: [],
    } } });
    send({ method: "item/completed", params: { threadId, turnId, item: {
      type: "agentMessage", id: "msg1", text: "Pronto: listei os arquivos.",
    } } });
    send({ method: "turn/completed", params: { threadId, turn: {
      id: turnId, status: "completed", items: [], error: null,
    } } });
    return;
  }
  if (!msg.method) return;

  switch (msg.method) {
    case "initialize":
      send({ id: msg.id, result: { userAgent: "mock", platformFamily: "unix", platformOs: "android" } });
      break;
    case "initialized":
      break;
    case "thread/list":
      send({ id: msg.id, result: { data: [], nextCursor: null } });
      break;
    case "thread/start":
      threadId = "thr_mock_1";
      send({ id: msg.id, result: { thread: { id: threadId, preview: "", cwd: msg.params?.cwd || process.cwd(), status: { type: "idle" }, turns: [] } } });
      send({ method: "thread/started", params: { thread: { id: threadId } } });
      break;
    case "turn/start": {
      turnId = "turn_mock_1";
      const text = msg.params?.input?.[0]?.text || "";
      send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      send({ method: "turn/started", params: { threadId, turn: { id: turnId, status: "inProgress", items: [] } } });
      send({ method: "item/completed", params: { threadId, turnId, item: {
        type: "userMessage", id: "user1", content: msg.params?.input || [{ type: "text", text }],
      } } });
      send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "msg1", delta: "Vou listar " } });
      send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "msg1", delta: "os arquivos." } });
      send({ method: "item/started", params: { threadId, turnId, item: {
        type: "commandExecution", id: "cmd1", command: "ls", cwd: process.cwd(),
        status: "inProgress", aggregatedOutput: null, exitCode: null, durationMs: null, commandActions: [],
      } } });
      send({ method: "item/commandExecution/requestApproval", id: "req:900/x.y", params: {
        threadId, turnId, itemId: "cmd1", command: "ls", cwd: process.cwd(), reason: "Listar arquivos do projeto",
      } });
      break;
    }
    case "account/rateLimits/read":
      send({ id: msg.id, result: {
        ordinaryUsageAllowed: true,
        rateLimits: {
          limitId: "codex", limitName: null, planType: "plus",
          primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
          secondary: { usedPercent: 17, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 },
          credits: { hasCredits: true, unlimited: false, balance: "12.50" },
          individualLimit: null, rateLimitReachedType: null,
        },
        rateLimitsByLimitId: null,
        rateLimitResetCredits: { availableCount: 1, credits: [] },
        accountId: null, rateLimitUpsell: null,
      } });
      break;
    case "account/usage/read":
      send({ id: msg.id, result: {
        summary: { lifetimeTokens: 123456, peakDailyTokens: 7890, longestRunningTurnSec: 600, currentStreakDays: 3, longestStreakDays: 9 },
        dailyUsageBuckets: [{ startDate: "2026-12-15", tokens: 1000 }, { startDate: "2026-12-16", tokens: 2000 }],
      } });
      break;
    case "skills/list":
      send({ id: msg.id, result: { data: [{ cwd: process.cwd(), skills: [{ name: "mock-skill", description: "Skill de teste", enabled: true }], errors: [] }] } });
      break;
    case "mcpServerStatus/list":
      send({ id: msg.id, result: { data: [], nextCursor: null } });
      break;
    case "model/list":
      send({ id: msg.id, result: { data: [{ id: "mock-model", model: "mock-model", displayName: "Mock", hidden: false }], nextCursor: null } });
      break;
    case "account/read":
      send({ id: msg.id, result: { account: { type: "chatgpt", email: "mock@example.com", planType: "plus" }, requiresOpenaiAuth: true } });
      break;
    default:
      send({ id: msg.id, error: { code: -32601, message: `mock: método não implementado ${msg.method}` } });
  }
});
