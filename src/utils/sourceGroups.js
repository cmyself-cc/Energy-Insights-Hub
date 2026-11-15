// 数据来源页的分组口径（来源卡片的归类）。纯函数、无副作用，直接测。
// 顺序固定为：网站 → 微信公众号 → 其他来源。
export const SOURCE_GROUPS = ["website", "wechat", "other"];

export function groupSourcesByKind(sources) {
  const groups = { website: [], wechat: [], other: [] };
  for (const s of sources || []) {
    if (s.type === "website" || s.type === "scrape") {
      groups.website.push(s);
    } else if (s.type === "wechat_mcp" || s.type === "wechat_album") {
      groups.wechat.push(s);
    } else {
      groups.other.push(s);
    }
  }
  return groups;
}
