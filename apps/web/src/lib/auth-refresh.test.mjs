import assert from "node:assert/strict";
import test from "node:test";
import {
  createSessionRefresher,
  requestWithRefresh
} from "./auth-refresh.ts";

function deferred() {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

test("parallel 401 responses share one refresh and retry with the new token", async () => {
  const refreshResult = deferred();
  const sessions = [];
  const tokens = [];
  let refreshCalls = 0;

  const refresh = createSessionRefresher(async () => {
    refreshCalls += 1;
    return refreshResult.promise;
  }, (session) => sessions.push(session));

  const request = async (token) => {
    tokens.push(token);
    return new Response(null, { status: token === "old-token" ? 401 : 200 });
  };

  const requests = Array.from({ length: 3 }, () =>
    requestWithRefresh({ accessToken: "old-token" }, refresh, request)
  );

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(refreshCalls, 1);

  refreshResult.resolve({ accessToken: "new-token" });
  const responses = await Promise.all(requests);

  assert.deepEqual(responses.map((response) => response.status), [200, 200, 200]);
  assert.deepEqual(tokens, [
    "old-token",
    "old-token",
    "old-token",
    "new-token",
    "new-token",
    "new-token"
  ]);
  assert.deepEqual(sessions, [{ accessToken: "new-token" }]);
});

test("failed refresh clears the session and does not retry the request", async () => {
  const sessions = [];
  let requestCalls = 0;

  const refresh = createSessionRefresher(
    async () => {
      throw new Error("refresh failed");
    },
    (session) => sessions.push(session)
  );

  const response = await requestWithRefresh(
    { accessToken: "old-token" },
    refresh,
    async () => {
      requestCalls += 1;
      return new Response(null, { status: 401 });
    }
  );

  assert.equal(response.status, 401);
  assert.equal(requestCalls, 1);
  assert.deepEqual(sessions, [null]);
});

test("a request is retried only once when the new token also receives 401", async () => {
  let refreshCalls = 0;
  const tokens = [];

  const refresh = createSessionRefresher(
    async () => {
      refreshCalls += 1;
      return { accessToken: "new-token" };
    },
    () => {}
  );

  const response = await requestWithRefresh(
    { accessToken: "old-token" },
    refresh,
    async (token) => {
      tokens.push(token);
      return new Response(null, { status: 401 });
    }
  );

  assert.equal(response.status, 401);
  assert.equal(refreshCalls, 1);
  assert.deepEqual(tokens, ["old-token", "new-token"]);
});
