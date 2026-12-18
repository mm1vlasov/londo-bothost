import assert from "node:assert/strict";
import test from "node:test";
import { configuredPublicOrigin, sameSiteOrigin } from "./origin";

function localRequest(host: string, origin: string) {
  return new Request("http://0.0.0.0:3000/api/profile/customization", { headers: { host, origin } });
}

test("a loopback browser can save through the standalone server's wildcard bind", () => {
  const old = process.env.NEXT_PUBLIC_APP_URL;
  delete process.env.NEXT_PUBLIC_APP_URL;
  try {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3002"]) {
      const request = localRequest(host, "http://" + host);
      assert.equal(configuredPublicOrigin(request), "http://" + host);
      assert.equal(sameSiteOrigin(request), true);
    }
    assert.equal(sameSiteOrigin(localRequest("localhost:3000", "http://localhost:4000")), false);
    assert.equal(sameSiteOrigin(localRequest("example.invalid", "http://example.invalid")), false);
    assert.equal(sameSiteOrigin(localRequest("localhost:3000", "http://127.0.0.1:3000")), false);
    process.env.NEXT_PUBLIC_APP_URL = "https://famq.example";
    assert.equal(sameSiteOrigin(localRequest("localhost:3000", "http://localhost:3000")), false);
  } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = old;
  }
});
