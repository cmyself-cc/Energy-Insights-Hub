import { describe, it, expect } from "vitest";
import { groupSourcesByKind, SOURCE_GROUPS } from "./sourceGroups.js";

describe("groupSourcesByKind", () => {
  it("website/scrape 归网站，wechat_mcp/wechat_album 归微信公众号，其余归其他来源", () => {
    const sources = [
      { id: 1, type: "website" },
      { id: 2, type: "scrape" },
      { id: 3, type: "wechat_mcp" },
      { id: 4, type: "wechat_album" },
      { id: 5, type: "rss" },
      { id: 6, type: "api" }
    ];
    const g = groupSourcesByKind(sources);
    expect(g.website.map((s) => s.id)).toEqual([1, 2]);
    expect(g.wechat.map((s) => s.id)).toEqual([3, 4]);
    expect(g.other.map((s) => s.id)).toEqual([5, 6]);
  });

  it("空输入返回三个空分组", () => {
    expect(groupSourcesByKind([])).toEqual({ website: [], wechat: [], other: [] });
    expect(groupSourcesByKind(undefined)).toEqual({ website: [], wechat: [], other: [] });
  });

  it("分组顺序固定为 网站 → 微信公众号 → 其他来源", () => {
    expect(SOURCE_GROUPS).toEqual(["website", "wechat", "other"]);
  });
});
