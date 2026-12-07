import { describe, expect, it, vi } from "vitest";
import type { IssueDraft } from "@pagemedic/shared";
import { ConfigSchema } from "../src/config";
import { GithubTracker } from "../src/trackers/github";
import { MeegleTracker } from "../src/trackers/meegle";
import { sampleSnapshot } from "../../shared/test/fixtures";

const draft: IssueDraft = {
  title: "下单 502",
  summary: "提交订单失败",
  steps: ["打开结算页", "点提交订单"],
  expected: "下单成功",
  actual: "提示网络繁忙",
  severity: "major",
  environment: ["URL: https://shop.example.com/checkout"],
  evidence: ["POST /api/orders → 502"],
};

const meegleCfg = () =>
  ConfigSchema.shape.trackers.parse({
    meegle: {
      pluginId: "pid",
      pluginSecret: "psecret",
      userKey: "uk",
      projectKey: "proj",
      fields: { description: "description", severity: "priority", attachment: "attach" },
      severityOptions: { major: "1" },
      extraFields: [{ field_key: "module", field_value: "checkout" }],
    },
  }).meegle!;

describe("MeegleTracker", () => {
  it("gets a token, creates the item with mapped fields and uploads attachments", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/authen/plugin_token")) return Response.json({ error: { code: 0 }, data: { token: "tok", expire_time: 7200 } });
      if (url.endsWith("/work_item/create")) return Response.json({ err_code: 0, data: 12345 });
      return Response.json({ err_code: 0, data: {} });
    });
    const t = new MeegleTracker(meegleCfg(), fetchMock as unknown as typeof fetch);
    const created = await t.create(draft, { snapshot: sampleSnapshot(), screenshot: { dataUrl: "data:image/png;base64,iVBORw0KGgo=", capturedAt: 1 } });

    expect(created).toMatchObject({ tracker: "meegle", id: "12345", url: "https://project.feishu.cn/proj/issue/detail/12345", warnings: [] });
    expect(calls[0]!.url).toBe("https://project.feishu.cn/open_api/authen/plugin_token");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ plugin_id: "pid", plugin_secret: "psecret", type: 0 });

    const create = calls[1]!;
    expect(create.url).toBe("https://project.feishu.cn/open_api/proj/work_item/create");
    expect(create.init.headers).toMatchObject({ "X-PLUGIN-TOKEN": "tok", "X-USER-KEY": "uk" });
    const body = JSON.parse(String(create.init.body));
    expect(body.work_item_type_key).toBe("issue");
    expect(body.name).toBe("下单 502");
    expect(body.field_value_pairs).toContainEqual({ field_key: "priority", field_value: { value: "1" } });
    expect(body.field_value_pairs).toContainEqual({ field_key: "module", field_value: "checkout" });
    expect(body.field_value_pairs[0].field_value).toContain("## Steps to reproduce");

    const uploads = calls.filter((c) => c.url.endsWith("/file/upload"));
    expect(uploads).toHaveLength(3);
    expect(uploads[0]!.url).toBe("https://project.feishu.cn/open_api/proj/work_item/issue/12345/file/upload");
    expect((uploads[0]!.init.body as FormData).get("field_key")).toBe("attach");
    // token is cached
    expect(calls.filter((c) => c.url.endsWith("/plugin_token"))).toHaveLength(1);
  });

  it("surfaces Meegle error codes", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/plugin_token") ? Response.json({ data: { token: "tok" } }) : Response.json({ err_code: 30014, err_msg: "field not found" }),
    );
    const t = new MeegleTracker(meegleCfg(), fetchMock as unknown as typeof fetch);
    await expect(t.create(draft, {})).rejects.toThrow("Meegle work_item/create failed (30014): field not found");
  });

  it("turns failed uploads into warnings instead of failing", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/plugin_token")) return Response.json({ data: { token: "tok" } });
      if (url.endsWith("/work_item/create")) return Response.json({ err_code: 0, data: 7 });
      return new Response("nope", { status: 500 });
    });
    const t = new MeegleTracker(meegleCfg(), fetchMock as unknown as typeof fetch);
    const created = await t.create(draft, { screenshot: { dataUrl: "data:image/png;base64,AA==", capturedAt: 1 } });
    expect(created.warnings).toEqual(["Could not attach screenshot.png: HTTP 500"]);
  });
});

describe("GithubTracker", () => {
  it("puts the page log in a collapsed block", () => {
    const t = new GithubTracker({ repo: "a/b", token: "x", labels: ["bug"], apiBase: "https://api.github.com" });
    const body = t.buildBody(draft, { snapshot: sampleSnapshot() });
    expect(body).toContain("<details><summary>Page log captured by pagemedic</summary>");
    expect(body).toContain("POST https://shop.example.com/api/orders → 502");
  });
});
