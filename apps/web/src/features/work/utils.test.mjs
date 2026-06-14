import assert from "node:assert/strict";
import test from "node:test";
import {
  filterWorkCandidates,
  getRevisionInfo,
  toDateTimeLocalValue,
} from "./utils.ts";

const members = [
  { id: "creator", user: { fullName: "Creator" } },
  { id: "approver", user: { fullName: "Approver" } },
  { id: "executor", user: { fullName: "Executor" } },
  { id: "candidate", user: { fullName: "Candidate" } },
];

test("filters request participants from assignment candidates", () => {
  const result = filterWorkCandidates(members, ["creator", "approver"]);

  assert.deepEqual(
    result.map((member) => member.id),
    ["executor", "candidate"],
  );
});

test("filters the current executor from delegation candidates", () => {
  const result = filterWorkCandidates(members, [
    "creator",
    "approver",
    "executor",
  ]);

  assert.deepEqual(
    result.map((member) => member.id),
    ["candidate"],
  );
});

test("returns the latest rejection and matching revision information", () => {
  const item = {
    activities: [
      {
        action: "reopened",
        createdAt: "2026-06-13T03:00:00.000Z",
        actor: { user: { fullName: "Creator" } },
      },
      {
        action: "rejected",
        note: "Lengkapi ruang lingkup",
        createdAt: "2026-06-13T02:00:00.000Z",
        actor: { user: { fullName: "Reviewer" } },
      },
    ],
  };

  assert.deepEqual(getRevisionInfo(item), {
    rejectionNote: "Lengkapi ruang lingkup",
    rejectedAt: "2026-06-13T02:00:00.000Z",
    rejectedBy: "Reviewer",
    reopenedAt: "2026-06-13T03:00:00.000Z",
  });
});

test("formats a target date for the revision datetime input", () => {
  const value = "2026-06-20T08:30:00.000Z";
  const date = new Date(value);
  const pad = (part) => String(part).padStart(2, "0");

  assert.equal(
    toDateTimeLocalValue(value),
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
      date.getDate(),
    )}T${pad(date.getHours())}:${pad(date.getMinutes())}`,
  );
  assert.equal(toDateTimeLocalValue(null), "");
});
