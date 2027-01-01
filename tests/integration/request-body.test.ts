/**
 * X46 第二轮 characterization：三个真实 HTTP 路由的 JSON body 边界。
 * 锁定重构前状态码、错误响应、空 body、非法 JSON、长度上限与提前退出行为。
 * 使用生产 handleBackendRequest + 真 HTTP server，mock 仅隔离 agent 单例与 WS 启动。
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { EventEmitter } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

let activeFile: string | null = null;

vi.mock("../../server/agent.js", () => ({
  agentSetup: vi.fn(),
  getSession: () => activeFile
    ? { sessionManager: { getSessionFile: () => activeFile } }
    : null,
  runGovioCli: vi.fn(),
  getLoadedSkills: () => [],
}));
vi.mock("../../server/ws-handler.js", () => ({ setupWebSocket: vi.fn() }));

import { handleBackendRequest } from "../../server/backend.js";
import { handleBundleApi } from "../../server/bundle-api.js";
import { handleParquetApi } from "../../server/parquet-api.js";
import { handleShareApi } from "../../server/share-api.js";
import { readJsonBody, sendJson } from "../../server/security.js";

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => { void handleBackendRequest(req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => { activeFile = null; });

async function post(path: string, body: string) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: res.status, contentType: res.headers.get("content-type"), body: await res.json() as Record<string, unknown> };
}

async function postExpectSocketReset(path: string, body: string) {
  return await new Promise<{ code?: string; message: string }>((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    }, (res) => reject(new Error(`unexpected HTTP response ${res.statusCode}`)));
    const timer = setTimeout(() => reject(new Error("expected socket reset did not arrive")), 2000);
    req.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({ code: err.code, message: err.message });
    });
    req.end(body);
  });
}

type RouteHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

async function callWithFakeBody(handler: RouteHandler, url: string, body: string) {
  const req = new EventEmitter() as EventEmitter & IncomingMessage;
  Object.assign(req, {
    method: "POST",
    url,
    headers: { "content-type": "application/json" },
    destroyed: false,
  });
  const destroy = vi.fn(() => { (req as unknown as { destroyed: boolean }).destroyed = true; });
  Object.assign(req, { destroy });
  let bodyText = "";
  let statusCode = 0;
  let resolveEnd!: () => void;
  const ended = new Promise<void>((resolve) => { resolveEnd = resolve; });
  const res = {
    writeHead: (status: number) => { statusCode = status; },
    end: (text?: string) => { bodyText = text ?? ""; resolveEnd(); },
  };
  const handling = handler(req, res as unknown as ServerResponse);
  req.emit("data", Buffer.from(body));
  if (!(req as unknown as { destroyed: boolean }).destroyed) req.emit("end");
  await handling;
  await Promise.race([
    ended,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("fake response did not end")), 1000)),
  ]);
  return { req, destroy, statusCode, body: JSON.parse(bodyText) as Record<string, unknown> };
}

describe("readJsonBody 流式契约", () => {
  it("支持跨 chunk 的 UTF-8 JSON，不拆分语义", async () => {
    const req = new EventEmitter() as EventEmitter & IncomingMessage;
    Object.assign(req, { destroy: vi.fn() });
    const pending = readJsonBody(req, { maxBytes: 100, emptyBody: "invalid-json", tooLargeMessage: "Request body too large" });
    const bytes = Buffer.from(JSON.stringify({ text: "中文与 emoji ✓" }), "utf-8");
    req.emit("data", bytes.subarray(0, 7));
    req.emit("data", bytes.subarray(7));
    req.emit("end");
    await expect(pending).resolves.toEqual({ text: "中文与 emoji ✓" });
  });

  it("请求 error 原样 reject，不包装或吞掉异常", async () => {
    const req = new EventEmitter() as EventEmitter & IncomingMessage;
    Object.assign(req, { destroy: vi.fn() });
    const failure = new Error("request failed");
    const pending = readJsonBody(req, { maxBytes: 100, emptyBody: "empty-object", tooLargeMessage: "request body too large" });
    req.emit("error", failure);
    await expect(pending).rejects.toBe(failure);
  });
});

describe("sendJson 响应契约", () => {
  it("保留状态、JSON body 与附加头顺序", () => {
    let status = 0;
    let headers: Record<string, string> | undefined;
    let body = "";
    const res = {
      writeHead: (code: number, value: Record<string, string>) => { status = code; headers = value; },
      end: (text: string) => { body = text; },
    };
    sendJson(res as unknown as ServerResponse, 413, { error: "request-too-large" }, {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "http://localhost:5173",
    });
    expect(status).toBe(413);
    expect(headers).toEqual({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "http://localhost:5173",
    });
    expect(Object.keys(headers ?? {})).toEqual(["Content-Type", "Cache-Control", "Access-Control-Allow-Origin"]);
    expect(body).toBe('{"error":"request-too-large"}');
  });

  it("缺省附加头仍写 application/json", () => {
    let headers: Record<string, string> | undefined;
    let body = "";
    const res = {
      writeHead: (_code: number, value: Record<string, string>) => { headers = value; },
      end: (text: string) => { body = text; },
    };
    sendJson(res as unknown as ServerResponse, 200, { ok: true });
    expect(headers).toEqual({ "Content-Type": "application/json" });
    expect(body).toBe('{"ok":true}');
  });
});

describe("POST /api/session-import body 边界", () => {
  it("非法 JSON → 400 invalid-json-body", async () => {
    const res = await post("/api/session-import", "{bad json");
    expect(res.status).toBe(400);
    expect(res.contentType).toBe("application/json");
    expect(res.body).toEqual({ error: "invalid-json-body" });
  });

  it("空 body 按 {} 处理 → 400 invalid-request，而非 JSON 解析错误", async () => {
    const res = await post("/api/session-import", "");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid-request", message: "缺少 path 字段：用法 /import <bundle 路径>" });
  });

  it("超过 8KB：handler 层 413 JSON 且 destroy；真 HTTP 保持既有 socket reset", async () => {
    const body = JSON.stringify({ path: "x".repeat(9 * 1024) });
    const fake = await callWithFakeBody(handleBundleApi, "/api/session-import", body);
    expect(fake.statusCode).toBe(413);
    expect(fake.body).toEqual({ error: "request-too-large" });
    expect(fake.destroy).toHaveBeenCalledTimes(1);
    expect(fake.req.destroyed).toBe(true);
    const network = await postExpectSocketReset("/api/session-import", body);
    expect(network).toEqual({ code: "ECONNRESET", message: "socket hang up" });
  });
});

describe("POST /api/execute-sql body 边界", () => {
  it("非法 JSON → 500，错误原文来自 JSON.parse", async () => {
    const res = await post("/api/execute-sql", "{bad json");
    expect(res.status).toBe(500);
    expect(res.contentType).toBe("application/json");
    expect(res.body.error).toEqual(expect.stringContaining("JSON"));
  });

  it("空 body 不按 {} 处理 → 500 Unexpected end of JSON input", async () => {
    const res = await post("/api/execute-sql", "");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Unexpected end of JSON input" });
  });

  it("合法 JSON 缺字段 → 400，且不进入 govio-cli", async () => {
    const res = await post("/api/execute-sql", "{}");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Missing required fields: datasource, name, sql" });
  });

  it("超过 2MB：handler 层 500 JSON 且 destroy；真 HTTP 保持既有 socket reset", async () => {
    const body = JSON.stringify({ sql: "x".repeat(2 * 1024 * 1024) });
    const fake = await callWithFakeBody(handleParquetApi, "/api/execute-sql", body);
    expect(fake.statusCode).toBe(500);
    expect(fake.body).toEqual({ error: "Request body too large" });
    expect(fake.destroy).toHaveBeenCalledTimes(1);
    expect(fake.req.destroyed).toBe(true);
    const network = await postExpectSocketReset("/api/execute-sql", body);
    expect(network).toEqual({ code: "ECONNRESET", message: "socket hang up" });
  });
});

describe("POST /api/canvas-storage body 边界", () => {
  beforeEach(() => { activeFile = "D:/tmp/x46-body-test.jsonl"; });

  it("非法 JSON → 500，错误原文来自 JSON.parse", async () => {
    const res = await post("/api/canvas-storage", "{bad json");
    expect(res.status).toBe(500);
    expect(res.contentType).toBe("application/json");
    expect(res.body.error).toEqual(expect.stringContaining("JSON"));
  });

  it("空 body 按 {} 处理 → 400 Missing required field: profile", async () => {
    const res = await post("/api/canvas-storage", "");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Missing required field: profile" });
  });

  it("超过 1MB：handler 层 500 JSON 且 destroy；真 HTTP 保持既有 socket reset", async () => {
    const body = JSON.stringify({ profile: "x".repeat(1024 * 1024) });
    const fake = await callWithFakeBody(handleShareApi, "/api/canvas-storage", body);
    expect(fake.statusCode).toBe(500);
    expect(fake.body).toEqual({ error: "Request body too large" });
    expect(fake.destroy).toHaveBeenCalledTimes(1);
    expect(fake.req.destroyed).toBe(true);
    const network = await postExpectSocketReset("/api/canvas-storage", body);
    expect(network).toEqual({ code: "ECONNRESET", message: "socket hang up" });
  });

  it("无活动会话时先返回 409，不进入 body 解析", async () => {
    activeFile = null;
    const res = await post("/api/canvas-storage", "{bad json");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "canvas storage requires an active session" });
  });
});
