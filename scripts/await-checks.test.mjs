import assert from "node:assert/strict";
import { test } from "node:test";
import { verdictOf } from "./await-checks.mjs";

const run = (over) => ({
  run_number: 1,
  run_attempt: 1,
  status: "completed",
  conclusion: "success",
  html_url: "https://git.example/runs/1",
  ...over,
});

test("waits while the commit has no run of the checks", () => {
  assert.equal(verdictOf([]).state, "waiting");
});

test("waits while the run is queued or going", () => {
  for (const status of ["queued", "in_progress", "waiting", "requested", "pending"]) {
    assert.equal(verdictOf([run({ status, conclusion: null })]).state, "waiting");
  }
});

test("passes only on a run that ended in success", () => {
  assert.deepEqual(verdictOf([run()]), { state: "passed", run: "https://git.example/runs/1" });
  for (const conclusion of [
    "failure",
    "cancelled",
    "timed_out",
    "skipped",
    "neutral",
    "action_required",
    "stale",
    null,
  ]) {
    assert.equal(verdictOf([run({ conclusion })]).state, "failed");
  }
});

test("goes by the newest run, and by the newest attempt of it", () => {
  const failed = run({ conclusion: "failure" });
  assert.equal(verdictOf([failed, run({ run_number: 2 })]).state, "passed");
  assert.equal(verdictOf([run({ run_number: 2, conclusion: "failure" }), run()]).state, "failed");
  assert.equal(verdictOf([failed, run({ run_attempt: 2 })]).state, "passed");
  // A run started again is going: what its first attempt said counts no more.
  const again = run({ run_attempt: 2, status: "in_progress", conclusion: null });
  assert.equal(verdictOf([failed, again]).state, "waiting");
});
