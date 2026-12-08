# 确认订单页提交订单失败：POST /api/orders 返回 502（网关到订单服务超时）

- **生成时间:** 2026-12-07 21:29:53
- **页面:** Checkout — http://127.0.0.1:5179/
- **app-version:** 3.4.1
- **__APP_VERSION__:** 3.4.1-e2e
- **严重程度:** critical

## 概述

在确认订单页点击「提交订单」后，页面提示「网络繁忙，请稍后再试」，订单未创建。下单接口 POST /api/orders 返回 502 Bad Gateway（upstream timeout），x-request-id=req-e2e-42。同一时刻还有：优惠券应用接口 HTTP 200 但业务码 10023「库存不足」（x-request-id=req-biz-7）、GET /api/coupons 返回 404、以及一条未捕获的前端异常「boom in render」。知识库已有记录（known-issues.md）：/api/orders 502 是网关到订单服务超时，常见于大促高峰，应附上 x-request-id 交订单服务值班同学查日志，负责团队为订单后端。业务码 10023 在知识库中暂无条目。

## 关键讯息

| 时间 | 类型 | 内容 | 状态 / 代码 | 追踪 ID |
|---|---|---|---|---|
| 21:29:27.199 | 请求 | POST /api/orders | HTTP 502 | x-request-id: req-e2e-42 |
| 21:29:27.203 | Console.error | Order submit failed: 502 | | |
| 21:29:27.204 | 请求 | POST /api/coupon/apply — 库存不足 | HTTP 200 · code 10023 | x-request-id: req-biz-7 |
| 21:29:27.207 | 请求 | GET /api/coupons | HTTP 404 |  |
| 21:29:27.208 | 未捕获错误 | Uncaught Error: boom in render | /:10 | |

## 请求详情

### POST /api/orders → 502

- 时间: 21:29:27.199
- URL: http://127.0.0.1:5179/api/orders
- 耗时: 3 ms
- x-request-id: `req-e2e-42`

响应内容:

```text
Bad Gateway: upstream timeout
```

### POST /api/coupon/apply → 200 · code 10023

- 时间: 21:29:27.204
- URL: http://127.0.0.1:5179/api/coupon/apply
- 耗时: 2 ms
- 业务码: `10023` 库存不足
- x-request-id: `req-biz-7`

响应内容:

```text
{"code":10023,"msg":"库存不足","data":null}
```

### GET /api/coupons → 404

- 时间: 21:29:27.207
- URL: http://127.0.0.1:5179/api/coupons
- 耗时: 2 ms

响应内容:

```text
no coupons
```

## 错误与堆栈

### 21:29:27.208 Uncaught Error: boom in render

http://127.0.0.1:5179/:10:22

```text
Error: boom in render
    at http://127.0.0.1:5179/:10:28
```

## 复现步骤

1. 打开确认订单页 http://127.0.0.1:5179/（购物车接口 GET /api/cart 正常返回 200）
2. 点击「提交订单」按钮（button#submit）
3. 观察页面提示与 Network / Console

## 预期

订单提交成功并跳转到下单成功 / 支付页面；优惠券接口正常返回，前端无未捕获异常。

## 实际

页面提示「网络繁忙，请稍后再试」，订单未创建。POST /api/orders → 502「Bad Gateway: upstream timeout」(x-request-id=req-e2e-42)；控制台报 Order submit failed: 502；POST /api/coupon/apply → 200 但业务码 10023「库存不足」(x-request-id=req-biz-7)；GET /api/coupons → 404「no coupons」；未捕获异常 Uncaught Error: boom in render (/:10:22)。

## 证据

- POST /api/orders → 502 Bad Gateway: upstream timeout (x-request-id=req-e2e-42)
- console.error: Order submit failed: 502
- POST /api/coupon/apply → 200, biz code=10023「库存不足」(x-request-id=req-biz-7)
- GET /api/coupons → 404 no coupons
- Uncaught Error: boom in render (http://127.0.0.1:5179/:10:22)
- 知识库 known-issues.md：/api/orders 502 = 网关到订单服务超时，附 x-request-id 交订单后端值班查日志
- 知识库未收录业务码 10023

## 环境

- URL: http://127.0.0.1:5179/
- Browser: HeadlessChrome/131.0.0.0 (macOS)
- Viewport: 1280x713 @2x, lang zh-CN
- app-version: 3.4.1
- __APP_VERSION__: 3.4.1-e2e
- Captured at: 2026-12-07T17:29:41Z

## 截图

![截图 1 · 21:29:53.497](screenshot-1.png)

## 完整时间线

<details>
<summary>8 events</summary>

```text
21:29:25.696 navigated to http://127.0.0.1:5179/
21:29:25.697 fetch GET http://127.0.0.1:5179/api/cart?token=REDACTED → 200 (8ms)
21:29:27.198 click button#submit "提交订单"
21:29:27.199 fetch POST http://127.0.0.1:5179/api/orders → 502 (3ms) ids={"x-request-id":"req-e2e-42"}
    body: Bad Gateway: upstream timeout
21:29:27.203 console.error: Order submit failed: 502
21:29:27.204 fetch POST http://127.0.0.1:5179/api/coupon/apply → 200 (2ms) biz_code=10023 biz_msg=库存不足 ids={"x-request-id":"req-biz-7"}
    body: {"code":10023,"msg":"库存不足","data":null}
21:29:27.207 xhr GET http://127.0.0.1:5179/api/coupons → 404 (2ms)
    body: no coupons
21:29:27.208 uncaught error: Uncaught Error: boom in render (http://127.0.0.1:5179/:10:22)
```

</details>
