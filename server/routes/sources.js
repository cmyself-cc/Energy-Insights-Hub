import { Router } from "express";
import db from "../db.js";
import { loadSourcesFromMd } from "../lib/sourcesMdLoader.js";
import { parseConfigFile } from "../lib/configParser.js";
import { importSources, normalizeImportType } from "../services/sourceImporter.js";
import { discoverSubPages, discoverListSelectors } from "../crawlers/websiteCrawler.js";
import { randomUserAgent } from "../crawlers/utils.js";
import { fetchHtmlSmart } from "../crawlers/challenge.js";
import { listWechatFeeds, addWechatFeed, deleteWechatFeed } from "../crawlers/wechatMcpCrawler.js";
import { sendError } from "../lib/apiError.js";

const router = Router();

const ALLOWED_TYPES = ["rss", "website", "wechat_mcp", "api", "scrape"];

function parseConfig(config) {
  if (!config) return null;
  if (typeof config === "string") {
    try {
      return JSON.parse(config);
    } catch {
      return null;
    }
  }
  return config;
}

router.get("/", (_req, res) => {
  try {
    const sources = db.prepare("SELECT * FROM sources ORDER BY created_at DESC").all();
    res.json({ data: sources.map(s => ({ ...s, config: parseConfig(s.config) })) });
  } catch (e) {
    sendError(res, e);
  }
});

router.get("/:id", (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    res.json({ data: { ...source, config: parseConfig(source.config) } });
  } catch (e) {
    sendError(res, e);
  }
});

router.post("/", (req, res) => {
  try {
    const { name, url, type = "rss", active = 1, config, purpose = "" } = req.body;
    if (!name) {
      return res.status(400).json({ error: "name is required" });
    }
    if (!url) {
      return res.status(400).json({ error: "url is required" });
    }
    if (!ALLOWED_TYPES.includes(type)) {
      return res.status(400).json({ error: `type must be one of ${ALLOWED_TYPES.join(", ")}` });
    }
    const configStr = config ? JSON.stringify(config) : null;
    const result = db.prepare(
      "INSERT INTO sources (name, url, type, active, config, purpose) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(name, url, type, active ? 1 : 0, configStr, purpose);
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(result.lastInsertRowid);
    res.status(201).json({ data: { ...source, config: parseConfig(source.config) } });
  } catch (e) {
    sendError(res, e);
  }
});

router.post("/import-md", (_req, res) => {
  try {
    const drafts = loadSourcesFromMd();
    let inserted = 0;
    let existed = 0;
    const failed = [];

    const checkExisting = db.prepare("SELECT id FROM sources WHERE name = ? AND url = ?");
    const insert = db.prepare(
      "INSERT INTO sources (name, url, type, active, config) VALUES (?, ?, ?, ?, ?)"
    );

    const importTx = db.transaction(() => {
      for (const draft of drafts) {
        try {
          if (!ALLOWED_TYPES.includes(draft.type)) {
            failed.push({ name: draft.name, reason: `invalid type: ${draft.type}` });
            continue;
          }
          const existing = checkExisting.get(draft.name, draft.url);
          if (existing) {
            existed++;
            continue;
          }
          insert.run(draft.name, draft.url, draft.type, draft.active, draft.config);
          inserted++;
        } catch (e) {
          failed.push({ name: draft.name, reason: e.message });
        }
      }
    });

    importTx();

    res.json({ data: { inserted, existed, failed } });
  } catch (e) {
    sendError(res, e);
  }
});

router.post("/import", (req, res) => {
  try {
    if (!req.body || !req.body.file) {
      return res.status(400).json({ error: "Missing file" });
    }
    const buffer = Buffer.from(req.body.file, "base64");
    const parsed = parseConfigFile(buffer, req.body.filename || "config.json");
    const normalized = parsed.sources.map(normalizeImportType);
    const result = importSources(normalized, req.body.mode || "append");
    res.json({ data: result });
  } catch (e) {
    sendError(res, e);
  }
});

router.put("/:id", (req, res) => {
  try {
    const { name, url, type, active, config, purpose } = req.body;
    if (!name) {
      return res.status(400).json({ error: "name is required" });
    }
    if (!url) {
      return res.status(400).json({ error: "url is required" });
    }
    if (!ALLOWED_TYPES.includes(type)) {
      return res.status(400).json({ error: `type must be one of ${ALLOWED_TYPES.join(", ")}` });
    }
    const configStr = config !== undefined ? (config ? JSON.stringify(config) : null) : undefined;
    if (configStr !== undefined) {
      db.prepare(
        "UPDATE sources SET name = ?, url = ?, type = ?, active = ?, config = ?, purpose = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(name, url, type, active ? 1 : 0, configStr, purpose || "", req.params.id);
    } else {
      db.prepare(
        "UPDATE sources SET name = ?, url = ?, type = ?, active = ?, purpose = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(name, url, type, active ? 1 : 0, purpose || "", req.params.id);
    }
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    res.json({ data: { ...source, config: parseConfig(source.config) } });
  } catch (e) {
    sendError(res, e);
  }
});

router.delete("/:id", (req, res) => {
  try {
    const sourceId = req.params.id;
    // Delete insights first (foreign key constraint)
    db.prepare("DELETE FROM insights WHERE source_id = ?").run(sourceId);
    const result = db.prepare("DELETE FROM sources WHERE id = ?").run(sourceId);
    res.json({ success: true, deleted: result.changes });
  } catch (e) {
    sendError(res, e);
  }
});

// 公众号归属：读取该源对应 MCP 的全量 feed，并按 config.ownedFeedIds 标记是否属于本系统。
// 用途：共享 MCP 时（例如与 AIBuilderHub 共用上游），让管理员明确哪些公众号归 EIH 抓。
router.get("/:id/wechat-feeds", async (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    if (source.type !== "wechat_mcp") {
      return res.status(400).json({ error: "仅微信公众号（wechat_mcp）来源支持此操作" });
    }
    const config = parseConfig(source.config) || {};
    const feeds = await listWechatFeeds(source.url);
    const owned = Array.isArray(config.ownedFeedIds) ? new Set(config.ownedFeedIds.map(String)) : null;
    res.json({
      data: {
        feeds: feeds.map((f) => ({ ...f, owned: owned ? owned.has(String(f.id)) : false })),
        hasOwnershipConfig: Array.isArray(config.ownedFeedIds)
      }
    });
  } catch (e) {
    sendError(res, e);
  }
});

// 保存归属名单。注意：空数组是显式的「一个都不抓」，与「未配置」（= 兼容旧行为，全量抓）不同。
router.put("/:id/wechat-feeds", (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    if (source.type !== "wechat_mcp") {
      return res.status(400).json({ error: "仅微信公众号（wechat_mcp）来源支持此操作" });
    }
    const { ownedFeedIds } = req.body || {};
    if (!Array.isArray(ownedFeedIds) || !ownedFeedIds.every((x) => typeof x === "string" || typeof x === "number")) {
      return res.status(400).json({ error: "ownedFeedIds must be an array of feed ids" });
    }
    const config = parseConfig(source.config) || {};
    config.ownedFeedIds = ownedFeedIds.map(String);
    db.prepare("UPDATE sources SET config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(config), req.params.id);
    const updated = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    res.json({ data: { ...updated, config: parseConfig(updated.config) } });
  } catch (e) {
    sendError(res, e);
  }
});

// 添加公众号：粘贴一篇该公众号的近期文章链接 → 写入 MCP → 回填名称 → 加入归属名单。
// 注意：必须有归属名单（ownedFeedIds）才允许添加，否则会把「全量抓取」悄悄收窄成一个号。
router.post("/:id/wechat-feeds/add", async (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    if (source.type !== "wechat_mcp") {
      return res.status(400).json({ error: "仅微信公众号（wechat_mcp）来源支持此操作" });
    }
    const wxsLink = String(req.body?.wxsLink || "").trim();
    if (!/^https?:\/\/mp\.weixin\.qq\.com\/s\//.test(wxsLink)) {
      return res.status(400).json({ error: "请粘贴该公众号的文章链接（https://mp.weixin.qq.com/s/...）" });
    }
    const config = parseConfig(source.config) || {};
    if (!Array.isArray(config.ownedFeedIds)) {
      return res.status(409).json({ error: "尚未配置归属名单，请先在公众号管理中同步一次" });
    }

    const added = await addWechatFeed(source.url, wxsLink);
    let name = "";
    try {
      const feeds = await listWechatFeeds(source.url);
      name = feeds.find((f) => f.id === added.id)?.name || "";
    } catch {
      // 名称回填失败不阻塞添加，下一轮同步会补上
    }

    let alreadyOwned = false;
    if (!config.ownedFeedIds.includes(String(added.id))) {
      config.ownedFeedIds = [...config.ownedFeedIds, String(added.id)];
      db.prepare("UPDATE sources SET config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(JSON.stringify(config), req.params.id);
    } else {
      alreadyOwned = true;
    }
    res.json({ data: { feed: { id: String(added.id), name, owned: true }, alreadyOwned } });
  } catch (e) {
    sendError(res, e);
  }
});

// 删除公众号：先删 MCP 订阅（共享副作用），再从归属名单移除。
// MCP 删除失败（例如 MCP 尚未升级到带 delete_wechat_feed 的版本）时，本地归属照样移除，
// 但明确返回 deletedFromMcp=false + warning，让管理员知道上游还留着。
router.post("/:id/wechat-feeds/delete", async (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });
    if (source.type !== "wechat_mcp") {
      return res.status(400).json({ error: "仅微信公众号（wechat_mcp）来源支持此操作" });
    }
    const feedId = String(req.body?.feedId || "").trim();
    if (!feedId) {
      return res.status(400).json({ error: "feedId is required" });
    }
    const config = parseConfig(source.config) || {};
    const owned = Array.isArray(config.ownedFeedIds) ? config.ownedFeedIds.map(String) : [];
    if (!owned.includes(feedId)) {
      return res.status(404).json({ error: "该公众号不在归属名单中" });
    }

    let deletedFromMcp = false;
    let warning = null;
    try {
      await deleteWechatFeed(source.url, feedId);
      deletedFromMcp = true;
    } catch (e) {
      warning = `MCP 订阅删除失败（${e.message}），已从本系统移除归属；上游订阅仍在`;
    }

    config.ownedFeedIds = owned.filter((id) => id !== feedId);
    db.prepare("UPDATE sources SET config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(config), req.params.id);
    res.json({ data: { feedId, deletedFromMcp, warning } });
  } catch (e) {
    sendError(res, e);
  }
});

router.post("/:id/discover-subpages", async (req, res) => {
  try {
    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });

    const html = await fetchHtmlSmart(source.url, {
      headers: { "User-Agent": randomUserAgent(), "Accept": "text/html" }
    }, 20000);

    const subPages = discoverSubPages(html, source.url);
    res.json({ data: subPages });
  } catch (e) {
    sendError(res, e);
  }
});

router.post("/:id/confirm-subpages", async (req, res) => {
  try {
    const { subPages } = req.body;
    if (!Array.isArray(subPages)) return res.status(400).json({ error: "subPages must be an array" });

    const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
    if (!source) return res.status(404).json({ error: "Source not found" });

    let config = {};
    try { config = JSON.parse(source.config || "{}"); } catch {}

    // For each confirmed sub-page, detect list selectors
    for (const sp of subPages) {
      if (!sp.listSelectors) {
        try {
          const html = await fetchHtmlSmart(sp.url, {
            headers: { "User-Agent": randomUserAgent(), "Accept": "text/html" }
          }, 20000);
          sp.listSelectors = discoverListSelectors(html);
        } catch { sp.listSelectors = []; }
      }
    }

    config.subPages = subPages;
    config.discoveredAt = new Date().toISOString();
    config.listSelectors = config.listSelectors || [];
    for (const sp of subPages) {
      for (const sel of (sp.listSelectors || [])) {
        if (!config.listSelectors.includes(sel)) config.listSelectors.push(sel);
      }
    }

    db.prepare("UPDATE sources SET config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(config), req.params.id);

    res.json({ data: { success: true, subPages: config.subPages.length, selectors: config.listSelectors.length } });
  } catch (e) {
    sendError(res, e);
  }
});

export default router;
