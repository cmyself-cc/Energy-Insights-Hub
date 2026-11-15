import { describe, it, expect } from "vitest";
import { resolvePerFeedLimit, resolveLookbackHours, filterOwnedFeeds, parseAddedFeedId } from "./wechatMcpCrawler.js";

describe("resolvePerFeedLimit", () => {
  const base = { articleLimit: 20, feedCount: 25 };

  it("优先使用 config.perFeedLimit", () => {
    expect(
      resolvePerFeedLimit({ ...base, configPerFeedLimit: "15" })
    ).toBe(15);
  });

  it("config.perFeedLimit 非数字时回退到 1", () => {
    expect(
      resolvePerFeedLimit({ ...base, configPerFeedLimit: "abc" })
    ).toBe(1);
  });

  it("指定 feedId 时用 articleLimit", () => {
    expect(
      resolvePerFeedLimit({ ...base, feedId: "MP_WXS_123" })
    ).toBe(20);
  });

  it("未配置时使用全局 wechat_mcp_per_feed_limit 而非平均分配", () => {
    expect(
      resolvePerFeedLimit({ ...base, globalPerFeedLimit: 15 })
    ).toBe(15);
  });

  it("全局设置也缺失时才按 feed 数平均分配（向上取整）", () => {
    expect(
      resolvePerFeedLimit({ ...base, globalPerFeedLimit: undefined })
    ).toBe(1); // ceil(20/25)
    expect(
      resolvePerFeedLimit({ articleLimit: 30, feedCount: 10, globalPerFeedLimit: undefined })
    ).toBe(3); // ceil(30/10)
  });

  it("每源上限 × 源数量作为总返回上限（不被 articleLimit 固定截断）", () => {
    // 15/源 × 25 源 = 375，而不是 articleLimit=20
    const perFeed = resolvePerFeedLimit({ articleLimit: 20, feedCount: 25, globalPerFeedLimit: 15 });
    expect(perFeed).toBe(15);
    expect(perFeed * 25).toBe(375);
  });
});

describe("resolveLookbackHours", () => {
  it("与跟踪设置的时间窗口保持一致", () => {
    expect(resolveLookbackHours(24)).toBe(24);
    expect(resolveLookbackHours(168)).toBe(168);
  });

  it("设置缺失或非法时回退到默认值", () => {
    expect(resolveLookbackHours(undefined)).toBe(720);
    expect(resolveLookbackHours(0)).toBe(720);
    expect(resolveLookbackHours(NaN)).toBe(720);
  });
});

describe("filterOwnedFeeds", () => {
  const feeds = [
    { id: "1", name: "A" },
    { id: "2", name: "B" },
    { id: "3", name: "C" }
  ];

  it("未配置 ownedFeedIds 时返回全部（向后兼容）", () => {
    expect(filterOwnedFeeds(feeds, undefined)).toEqual(feeds);
    expect(filterOwnedFeeds(feeds, null)).toEqual(feeds);
    expect(filterOwnedFeeds(feeds, "x")).toEqual(feeds);
  });

  it("空数组 = 一个都不抓（显式意图）", () => {
    expect(filterOwnedFeeds(feeds, [])).toEqual([]);
  });

  it("只保留名单内的 feed", () => {
    expect(filterOwnedFeeds(feeds, ["2"])).toEqual([{ id: "2", name: "B" }]);
  });

  it("名单里有但上游已删除的 feed 自动忽略", () => {
    expect(filterOwnedFeeds(feeds, ["2", "999"])).toEqual([{ id: "2", name: "B" }]);
  });

  it("feedId 按字符串匹配（数字 id 也兼容）", () => {
    expect(filterOwnedFeeds(feeds, [2])).toEqual([{ id: "2", name: "B" }]);
  });
});

describe("parseAddedFeedId", () => {
  it("从 MCP 文本中解析 feed id", () => {
    expect(parseAddedFeedId("公众号已添加（feed id: 3099863021）。文章将由 wechat2rss 自动抓取")).toBe("3099863021");
  });

  it("没有 feed id 时返回空串", () => {
    expect(parseAddedFeedId("公众号已添加")).toBe("");
    expect(parseAddedFeedId("")).toBe("");
    expect(parseAddedFeedId(null)).toBe("");
  });
});
