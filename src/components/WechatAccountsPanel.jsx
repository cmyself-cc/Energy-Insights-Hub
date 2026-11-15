import { useState, useEffect } from "react";
import { COLORS, FONT_SIZES, BORDER_RADIUS } from "../constants/theme";
import { backendApi } from "../utils/backendApi";

// 微信公众号面板：一个 wechat_mcp 源对应一个 MCP 上游。
// 公众号按条展示，归属名单存在 source.config.ownedFeedIds；
// 添加 = 粘贴文章链接写入 MCP + 加入名单；删除 = 删 MCP 订阅 + 移出名单（共享副作用，需确认）。
export default function WechatAccountsPanel({ source, darkMode, language, showMessage, onChanged }) {
  const [feeds, setFeeds] = useState(null);
  const [hasConfig, setHasConfig] = useState(false);
  const [loading, setLoading] = useState(true);
  const [wxsLink, setWxsLink] = useState("");
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const zh = language === "zh";
  const text = darkMode ? "#e8e8e8" : COLORS.text.primary;
  const subText = darkMode ? "#888" : COLORS.text.secondary;
  const border = darkMode ? COLORS.border.dark : COLORS.border.light;
  const cardBg = darkMode ? "#1c1f2b" : "#f9f9f9";

  const inputStyle = {
    padding: "8px 12px",
    borderRadius: BORDER_RADIUS.md,
    border: `1px solid ${border}`,
    background: darkMode ? "#1c1f2b" : "#fff",
    color: text,
    fontSize: FONT_SIZES.base,
    outline: "none"
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await backendApi.getWechatFeeds(source.id);
      setFeeds(res.data?.feeds || []);
      setHasConfig(Boolean(res.data?.hasOwnershipConfig));
    } catch (e) {
      showMessage("error", e.message);
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- showMessage 是父组件每次渲染新建的函数，放进依赖会导致每次渲染都重新拉取；只在 source.id 变化时加载
  useEffect(() => { load(); }, [source.id]);

  const ownedFeeds = (feeds || []).filter((f) => f.owned);

  const addAccount = async () => {
    const link = wxsLink.trim();
    if (!link) return;
    setAdding(true);
    try {
      const res = await backendApi.addWechatFeed(source.id, link);
      showMessage("success", res.data?.alreadyOwned
        ? (zh ? "该公众号已在名单中" : "Already in the list")
        : (zh ? "公众号已添加（已写入 MCP 与本系统名单）" : "Account added to MCP and this list"));
      setWxsLink("");
      await load();
      onChanged?.();
    } catch (e) {
      showMessage("error", e.message);
    }
    setAdding(false);
  };

  const deleteAccount = async (feed) => {
    const name = feed.name || feed.id;
    const ok = confirm(zh
      ? `确定删除「${name}」？\n\n这会同时删除共享 MCP 中的订阅，所有使用该 MCP 的项目（含 AIBuilderHub）都会失去它。`
      : `Delete "${name}"?\n\nThis also deletes the subscription from the shared MCP — all projects using it (incl. AIBuilderHub) will lose it.`);
    if (!ok) return;
    setBusyId(feed.id);
    try {
      const res = await backendApi.deleteWechatFeed(source.id, feed.id);
      if (res.data?.warning) showMessage("warning", res.data.warning);
      else showMessage("success", zh ? "已删除（本地与 MCP 均已移除）" : "Deleted (local + MCP)");
      await load();
      onChanged?.();
    } catch (e) {
      showMessage("error", e.message);
    }
    setBusyId(null);
  };

  const adoptAll = async () => {
    setBusyId("__all__");
    try {
      await backendApi.saveWechatFeeds(source.id, (feeds || []).map((f) => String(f.id)));
      showMessage("success", zh ? "已将全部公众号标记为本系统" : "Marked all as owned");
      await load();
      onChanged?.();
    } catch (e) {
      showMessage("error", e.message);
    }
    setBusyId(null);
  };

  const rowStyle = {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 10px",
    borderBottom: `1px solid ${border}`,
    fontSize: FONT_SIZES.sm
  };

  return (
    <div style={{ padding: "12px 16px", borderRadius: BORDER_RADIUS.md, background: cardBg, border: `1px solid ${border}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, color: text }}>{source.name}</div>
          <div style={{ fontSize: FONT_SIZES.sm, color: subText, marginTop: 2 }}>{source.url}</div>
        </div>
        {feeds && (
          <span style={{ fontSize: FONT_SIZES.sm, color: subText }}>
            {zh ? `已接入 ${ownedFeeds.length} 个公众号` : `${ownedFeeds.length} accounts`}
          </span>
        )}
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); addAccount(); }}
        style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}
      >
        <input
          type="text"
          value={wxsLink}
          onChange={(e) => setWxsLink(e.target.value)}
          placeholder={zh ? "粘贴该公众号任意一篇文章链接（https://mp.weixin.qq.com/s/...）" : "Paste an article link (https://mp.weixin.qq.com/s/...)"}
          style={{ ...inputStyle, flex: 1, minWidth: 280 }}
        />
        <button
          type="submit"
          disabled={adding || !wxsLink.trim()}
          style={{
            padding: "8px 16px",
            borderRadius: BORDER_RADIUS.md,
            border: "none",
            background: COLORS.primary,
            color: "#fff",
            fontSize: FONT_SIZES.sm,
            fontWeight: 600,
            cursor: "pointer"
          }}
        >
          {adding ? (zh ? "添加中..." : "Adding...") : (zh ? "添加公众号" : "Add account")}
        </button>
      </form>
      <div style={{ fontSize: FONT_SIZES.xs, color: subText, marginTop: 4 }}>
        {zh ? "添加会写入共享 MCP；新公众号首次拉取通常 1–3 秒，风控时可能延迟。" : "Adding writes to the shared MCP; first fetch usually takes 1–3s, may be delayed by rate control."}
      </div>

      {!hasConfig && feeds && feeds.length > 0 && (
        <div style={{
          padding: "10px 12px",
          marginTop: 10,
          borderRadius: BORDER_RADIUS.md,
          background: "#fff8e6",
          border: "1px solid #f0c36d",
          color: "#8a6d00",
          fontSize: FONT_SIZES.sm
        }}>
          {zh ? "尚未配置归属名单（当前全量抓取）。" : "No ownership list configured (crawling everything). "}
          <button onClick={adoptAll} disabled={busyId === "__all__"} style={{ fontSize: FONT_SIZES.sm, color: "#8a6d00", background: "transparent", border: "none", cursor: "pointer", padding: 0, textDecoration: "underline" }}>
            {zh ? "一键把当前 MCP 全部公众号标记为本系统" : "Mark all current accounts as owned"}
          </button>
        </div>
      )}

      {loading && feeds === null && (
        <div style={{ color: subText, fontSize: FONT_SIZES.sm, marginTop: 12 }}>{zh ? "加载中..." : "Loading..."}</div>
      )}

      {feeds && (
        <div style={{ marginTop: 12, border: `1px solid ${border}`, borderRadius: BORDER_RADIUS.md }}>
          {ownedFeeds.length === 0 && (
            <div style={{ ...rowStyle, color: subText, borderBottom: "none" }}>
              {zh ? "暂无已接入的公众号" : "No accounts yet"}
            </div>
          )}
          {ownedFeeds.map((f) => (
            <div key={f.id} style={rowStyle}>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: text, fontWeight: 500 }}>
                {f.name || f.id}
              </span>
              <span style={{ fontSize: FONT_SIZES.xs, color: subText, flexShrink: 0 }}>{f.id}</span>
              <button
                onClick={() => deleteAccount(f)}
                disabled={busyId === f.id}
                style={{
                  padding: "3px 10px",
                  borderRadius: BORDER_RADIUS.sm,
                  border: "1px solid #c00",
                  background: "transparent",
                  color: "#c00",
                  fontSize: FONT_SIZES.xs,
                  cursor: "pointer",
                  flexShrink: 0
                }}
              >
                {busyId === f.id ? "..." : (zh ? "删除" : "Delete")}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
