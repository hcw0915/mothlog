import { describe, expect, it } from "vitest";
import { redactDeep, redactText, redactUrl } from "../src/redact";

describe("redact", () => {
  it("masks sensitive query params and credentials in URLs", () => {
    const out = redactUrl("https://u:p@api.example.com/x?token=abc123&page=2&api_key=zzz#access_token=qq&x=1");
    expect(out).toContain("token=REDACTED");
    expect(out).toContain("api_key=REDACTED");
    expect(out).toContain("page=2");
    expect(out).toContain("access_token=REDACTED");
    expect(out).not.toContain("u:p@");
  });

  it("masks JWTs, bearer tokens, keys, e-mails and phone numbers", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const s = redactText(`auth ${jwt} Bearer abcdefghijkl sk-ant-api03-xxxxxxxxxxxx me@example.com 13812345678`);
    expect(s).not.toContain(jwt);
    expect(s).toContain("Bearer [REDACTED]");
    expect(s).toContain("[REDACTED_KEY]");
    expect(s).toContain("[REDACTED_EMAIL]");
    expect(s).toContain("[REDACTED_PHONE]");
  });

  it("leaves ordinary text, status codes and timestamps alone", () => {
    expect(redactText("POST /api/orders → 502 after 1234ms")).toBe("POST /api/orders → 502 after 1234ms");
  });

  it("walks objects and blanks cookie/authorization keys", () => {
    const out = redactDeep({ headers: { Cookie: "a=b", authorization: "x" }, url: "https://a.com/?sid=1", list: ["me@example.com"] });
    expect(out.headers.Cookie).toBe("[REDACTED]");
    expect(out.headers.authorization).toBe("[REDACTED]");
    expect(out.url).toContain("sid=REDACTED");
    expect(out.list[0]).toBe("[REDACTED_EMAIL]");
  });
});

describe("redact bodies", () => {
  it("masks secrets inside JSON and form bodies but keeps business fields", () => {
    const json = redactText('{"user":"a","password":"hunter2","access_token":"abc","code":"10023","total":499}');
    expect(json).toContain('"password":"REDACTED"');
    expect(json).toContain('"access_token":"REDACTED"');
    expect(json).toContain('"code":"10023"');
    expect(json).toContain('"total":499');
    expect(redactText("user=a&password=hunter2&page=2")).toBe("user=a&password=REDACTED&page=2");
  });
});
