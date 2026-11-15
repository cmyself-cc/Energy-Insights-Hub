import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import db, { initDb } from "../db.js";

vi.mock("../crawlers/wechatMcpCrawler.js", () => ({
  listWechatFeeds: vi.fn(),
  addWechatFeed: vi.fn(),
  deleteWechatFeed: vi.fn()
}));

import { listWechatFeeds, addWechatFeed, deleteWechatFeed } from "../crawlers/wechatMcpCrawler.js";
import sourcesRouter from "./sources.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/sources", sourcesRouter);
  return app;
}

async function request(method, path, body) {
  const app = buildApp();
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

let sourceId;

beforeEach(() => {
  initDb();
  const result = db
    .prepare("INSERT INTO sources (name, url, type, active, config) VALUES (?, ?, ?, 1, ?)")
    .run("微信公众号聚合", "http://mcp.test:4001/sse", "wechat_mcp", JSON.stringify({ articleLimit: 20 }));
  sourceId = result.lastInsertRowid;
});

afterEach(() => {
  db.prepare("DELETE FROM sources").run();
  vi.clearAllMocks();
});

describe("GET /api/sources/:id/wechat-feeds", () => {
  it("source 不存在返回 404", async () => {
    const { status, body } = await request("GET", "/api/sources/99999/wechat-feeds");
    expect(status).toBe(404);
    expect(body.error).toBeTruthy();
  });

  it("非 wechat_mcp 类型返回 400", async () => {
    const result = db
      .prepare("INSERT INTO sources (name, url, type, active) VALUES (?, ?, 'rss', 1)")
      .run("示例", "https://example.com/rss");
    const { status, body } = await request("GET", `/api/sources/${result.lastInsertRowid}/wechat-feeds`);
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
  });

  it("返回 MCP 全量 feed，并按 ownedFeedIds 标记归属", async () => {
    listWechatFeeds.mockResolvedValue([
      { id: "111", name: "储能" },
      { id: "222", name: "AI 前线" }
    ]);
    db.prepare("UPDATE sources SET config = ? WHERE id = ?")
      .run(JSON.stringify({ ownedFeedIds: ["111"] }), sourceId);

    const { status, body } = await request("GET", `/api/sources/${sourceId}/wechat-feeds`);
    expect(status).toBe(200);
    expect(body.data.hasOwnershipConfig).toBe(true);
    expect(body.data.feeds).toEqual([
      { id: "111", name: "储能", owned: true },
      { id: "222", name: "AI 前线", owned: false }
    ]);
  });

  it("未配置 ownedFeedIds 时 owned 全为 false 且 hasOwnershipConfig=false", async () => {
    listWechatFeeds.mockResolvedValue([{ id: "111", name: "储能" }]);
    const { status, body } = await request("GET", `/api/sources/${sourceId}/wechat-feeds`);
    expect(status).toBe(200);
    expect(body.data.hasOwnershipConfig).toBe(false);
    expect(body.data.feeds).toEqual([{ id: "111", name: "储能", owned: false }]);
  });

  it("MCP 不可达时返回错误而不是崩溃", async () => {
    listWechatFeeds.mockRejectedValue(new Error("MCP SSE connection failed"));
    const { status, body } = await request("GET", `/api/sources/${sourceId}/wechat-feeds`);
    expect(status).toBeGreaterThanOrEqual(500);
    expect(body.error).toBeTruthy();
  });
});

describe("PUT /api/sources/:id/wechat-feeds", () => {
  it("ownedFeedIds 不是数组时返回 400", async () => {
    const { status, body } = await request("PUT", `/api/sources/${sourceId}/wechat-feeds`, { ownedFeedIds: "111" });
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
  });

  it("保存归属名单到 source.config.ownedFeedIds", async () => {
    const { status, body } = await request("PUT", `/api/sources/${sourceId}/wechat-feeds`, {
      ownedFeedIds: ["111", 222]
    });
    expect(status).toBe(200);
    expect(body.data.config.ownedFeedIds).toEqual(["111", "222"]);
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111", "222"]);
  });

  it("允许保存空数组（显式表示一个都不抓）", async () => {
    const { status, body } = await request("PUT", `/api/sources/${sourceId}/wechat-feeds`, { ownedFeedIds: [] });
    expect(status).toBe(200);
    expect(body.data.config.ownedFeedIds).toEqual([]);
  });

  it("source 不存在返回 404", async () => {
    const { status } = await request("PUT", "/api/sources/99999/wechat-feeds", { ownedFeedIds: ["1"] });
    expect(status).toBe(404);
  });
});

describe("POST /api/sources/:id/wechat-feeds/add", () => {
  const LINK = "https://mp.weixin.qq.com/s/abcdef";

  beforeEach(() => {
    db.prepare("UPDATE sources SET config = ? WHERE id = ?")
      .run(JSON.stringify({ ownedFeedIds: ["111"] }), sourceId);
  });

  it("非公众号文章链接返回 400", async () => {
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/add`, { wxsLink: "https://example.com/x" });
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
  });

  it("成功添加：写入 MCP 并把 feedId 加入归属名单", async () => {
    addWechatFeed.mockResolvedValue({ id: "333", name: "" });
    listWechatFeeds.mockResolvedValue([{ id: "333", name: "AI 前线" }]);
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/add`, { wxsLink: LINK });
    expect(status).toBe(200);
    expect(body.data.feed).toEqual({ id: "333", name: "AI 前线", owned: true });
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111", "333"]);
  });

  it("已在名单中时不重复写入", async () => {
    addWechatFeed.mockResolvedValue({ id: "111", name: "" });
    listWechatFeeds.mockResolvedValue([{ id: "111", name: "储能" }]);
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/add`, { wxsLink: LINK });
    expect(status).toBe(200);
    expect(body.data.alreadyOwned).toBe(true);
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111"]);
  });

  it("未配置归属名单时拒绝（409），避免把全量抓取悄悄收窄成一个号", async () => {
    db.prepare("UPDATE sources SET config = ? WHERE id = ?").run(JSON.stringify({}), sourceId);
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/add`, { wxsLink: LINK });
    expect(status).toBe(409);
    expect(body.error).toBeTruthy();
    expect(addWechatFeed).not.toHaveBeenCalled();
  });

  it("MCP 添加失败时不写库", async () => {
    addWechatFeed.mockRejectedValue(new Error("MCP tool add_wechat_feed error"));
    const { status } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/add`, { wxsLink: LINK });
    expect(status).toBeGreaterThanOrEqual(500);
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111"]);
  });
});

describe("POST /api/sources/:id/wechat-feeds/delete", () => {
  beforeEach(() => {
    db.prepare("UPDATE sources SET config = ? WHERE id = ?")
      .run(JSON.stringify({ ownedFeedIds: ["111", "222"] }), sourceId);
  });

  it("feedId 缺失返回 400", async () => {
    const { status } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/delete`, {});
    expect(status).toBe(400);
  });

  it("feedId 不在归属名单返回 404", async () => {
    const { status } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/delete`, { feedId: "999" });
    expect(status).toBe(404);
  });

  it("成功：MCP 删除 + 本地移除", async () => {
    deleteWechatFeed.mockResolvedValue(undefined);
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/delete`, { feedId: "222" });
    expect(status).toBe(200);
    expect(body.data.deletedFromMcp).toBe(true);
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111"]);
  });

  it("MCP 删除失败时仍移除本地归属并给出警告", async () => {
    deleteWechatFeed.mockRejectedValue(new Error("MCP tool delete_wechat_feed error: Unknown tool"));
    const { status, body } = await request("POST", `/api/sources/${sourceId}/wechat-feeds/delete`, { feedId: "222" });
    expect(status).toBe(200);
    expect(body.data.deletedFromMcp).toBe(false);
    expect(body.data.warning).toBeTruthy();
    const row = db.prepare("SELECT config FROM sources WHERE id = ?").get(sourceId);
    expect(JSON.parse(row.config).ownedFeedIds).toEqual(["111"]);
  });
});
