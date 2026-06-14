import { WorkItemStatus } from "@prisma/client";
import { calculateSlaDueAt, canTransition } from "./work-policy";

describe("work item transition policy", () => {
  it("allows the normal request lifecycle", () => {
    expect(
      canTransition(WorkItemStatus.DRAFT, WorkItemStatus.SUBMITTED)
    ).toBe(true);
    expect(
      canTransition(WorkItemStatus.IN_REVIEW, WorkItemStatus.APPROVED)
    ).toBe(true);
    expect(
      canTransition(WorkItemStatus.IN_PROGRESS, WorkItemStatus.COMPLETED)
    ).toBe(true);
    expect(
      canTransition(WorkItemStatus.REJECTED, WorkItemStatus.DRAFT)
    ).toBe(true);
  });

  it("rejects skipping approval", () => {
    expect(
      canTransition(WorkItemStatus.SUBMITTED, WorkItemStatus.COMPLETED)
    ).toBe(false);
    expect(
      canTransition(WorkItemStatus.REJECTED, WorkItemStatus.APPROVED)
    ).toBe(false);
    expect(
      canTransition(WorkItemStatus.SUBMITTED, WorkItemStatus.REJECTED)
    ).toBe(false);
  });

  it("calculates the SLA deadline in hours", () => {
    expect(
      calculateSlaDueAt(new Date("2026-06-10T00:00:00.000Z"), 24).toISOString()
    ).toBe("2026-06-11T00:00:00.000Z");
  });
});
