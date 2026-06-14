import assert from "node:assert/strict";
import test from "node:test";
import { createSingleFlight } from "./single-flight.ts";

test("shares one operation between concurrent callers", async () => {
  let calls = 0;
  let complete;
  const operation = createSingleFlight(
    () =>
      new Promise((resolve) => {
        calls += 1;
        complete = resolve;
      })
  );

  const first = operation();
  const second = operation();

  assert.strictEqual(first, second);
  assert.equal(calls, 1);

  complete("renewed session");

  assert.equal(await first, "renewed session");
  assert.equal(await second, "renewed session");

  const third = operation();
  assert.equal(calls, 2);
  complete("next session");
  assert.equal(await third, "next session");
});

test("allows another operation after a rejected flight", async () => {
  let calls = 0;
  const operation = createSingleFlight(async () => {
    calls += 1;
    if (calls === 1) throw new Error("refresh failed");
    return "renewed session";
  });

  const first = operation();
  const second = operation();

  assert.strictEqual(first, second);
  await assert.rejects(first, /refresh failed/);
  assert.equal(await operation(), "renewed session");
  assert.equal(calls, 2);
});
