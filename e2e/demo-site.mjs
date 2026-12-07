// A small "shop" page that misbehaves on purpose, for trying pagemedic by hand:
//   node e2e/demo-site.mjs   → http://127.0.0.1:5179/
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 5179);
createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.end(`<!doctype html><meta charset="utf-8"><meta name="app-version" content="3.4.1"><title>Checkout</title>
<style>body{font:16px/1.6 -apple-system,"PingFang SC",sans-serif;max-width:560px;margin:48px auto;padding:0 16px}button{font:inherit;padding:8px 18px;border-radius:8px;border:0;background:#e4572e;color:#fff;cursor:pointer}#msg{margin-top:16px;color:#c0392b}.box{border:1px solid #ddd;border-radius:10px;padding:16px;margin:16px 0}</style>
<h1>确认订单</h1>
<div class="box">商品：机械键盘 × 1<br>合计：¥ 499.00</div>
<button id="submit">提交订单</button>
<div id="msg"></div>
<script>
window.__APP_VERSION__ = "3.4.1-demo";
fetch("/api/cart?token=abc123").then(r => r.json());
document.getElementById("submit").onclick = async () => {
  const r = await fetch("/api/orders", { method: "POST", body: JSON.stringify({ phone: "13812345678" }) });
  if (!r.ok) { console.error("Order submit failed:", r.status); const d = document.getElementById("msg"); d.setAttribute("role", "alert"); d.textContent = "网络繁忙，请稍后再试"; }
  await fetch("/api/coupon/apply", { method: "POST" });
  setTimeout(() => { throw new Error("boom in render"); });
  const x = new XMLHttpRequest(); x.open("GET", "/api/coupons"); x.send();
};
</script>`);
  }
  if (req.url?.startsWith("/api/cart")) return res.end(JSON.stringify({ items: 1 }));
  if (req.url === "/api/orders") {
    res.statusCode = 502;
    res.setHeader("x-request-id", "req-demo-42");
    return res.end("Bad Gateway: upstream timeout");
  }
  if (req.url === "/api/coupon/apply") {
    res.setHeader("content-type", "application/json");
    res.setHeader("x-request-id", "req-demo-7");
    return res.end(JSON.stringify({ code: 10023, msg: "库存不足", data: null }));
  }
  if (req.url === "/api/coupons") { res.statusCode = 404; return res.end("no coupons"); }
  res.statusCode = 404;
  res.end();
}).listen(PORT, "127.0.0.1", () => console.log(`demo shop on http://127.0.0.1:${PORT}/`));
