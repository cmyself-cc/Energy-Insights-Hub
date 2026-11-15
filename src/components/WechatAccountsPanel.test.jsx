import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WechatAccountsPanel from "./WechatAccountsPanel";

// 静态渲染观察者：只钉「初始态」的标记 —— 加载 feeds、添加、删除都在
// useEffect/事件里，本仓库没有 jsdom/@testing-library，那些行为靠接口测试与人工冒烟。
describe("WechatAccountsPanel", () => {
  const source = {
    id: 7,
    name: "微信公众号",
    url: "http://cm-rss-mcp:4001/sse",
    type: "wechat_mcp",
    active: 1,
    config: {}
  };

  it("初始渲染展示来源、文章链接输入框与添加入口", () => {
    const html = renderToStaticMarkup(
      <WechatAccountsPanel source={source} darkMode={false} language="zh" />
    );
    expect(html).toContain("微信公众号");
    expect(html).toContain("mp.weixin.qq.com/s/");
    expect(html).toContain("添加公众号");
    expect(html).toContain("加载中");
  });

  it("英文界面渲染英文文案", () => {
    const html = renderToStaticMarkup(
      <WechatAccountsPanel source={source} darkMode={true} language="en" />
    );
    expect(html).toContain("Add account");
  });
});
