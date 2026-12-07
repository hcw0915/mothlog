import type { PageSnapshot } from "../src/types";

export function sampleSnapshot(): PageSnapshot {
  const t0 = 1_760_000_000_000;
  return {
    capturedAt: t0 + 10_000,
    url: "https://shop.example.com/checkout",
    title: "Checkout",
    env: { userAgent: "Mozilla/5.0 Test", language: "zh-CN", viewport: { width: 1280, height: 800, dpr: 2 }, appInfo: { "app-version": "3.4.1" } },
    events: [
      { kind: "navigation", time: t0, url: "https://shop.example.com/cart" },
      { kind: "click", time: t0 + 1000, target: 'button.checkout "去结算"' },
      { kind: "navigation", time: t0 + 1500, url: "https://shop.example.com/checkout" },
      { kind: "request", via: "fetch", time: t0 + 2000, method: "GET", url: "https://shop.example.com/api/cart", status: 200, durationMs: 80, requestBody: '{"coupon":"SAVE10","password":"hunter2"}', bodySnippet: '{"items":1,"total":499,"discount":0}' },
      { kind: "click", time: t0 + 5000, target: 'button "提交订单"' },
      { kind: "request", via: "fetch", time: t0 + 5100, method: "POST", url: "https://shop.example.com/api/orders", status: 502, durationMs: 30012, traceIds: { "x-request-id": "req-42" }, bodySnippet: "Bad Gateway" },
      { kind: "console", level: "error", time: t0 + 5200, message: "Order submit failed: 502" },
    ],
    outline: ["h1: 确认订单", "alert: 网络繁忙，请稍后再试"],
  };
}
