import { WorkItemStatus } from "@prisma/client";

const transitions: Record<WorkItemStatus, WorkItemStatus[]> = {
  DRAFT: [WorkItemStatus.SUBMITTED, WorkItemStatus.CANCELLED],
  SUBMITTED: [WorkItemStatus.IN_REVIEW],
  IN_REVIEW: [WorkItemStatus.APPROVED, WorkItemStatus.REJECTED],
  APPROVED: [WorkItemStatus.IN_PROGRESS],
  REJECTED: [WorkItemStatus.DRAFT],
  IN_PROGRESS: [WorkItemStatus.COMPLETED],
  COMPLETED: [],
  CANCELLED: []
};

export function canTransition(
  from: WorkItemStatus,
  to: WorkItemStatus
): boolean {
  return transitions[from].includes(to);
}

export function calculateSlaDueAt(start: Date, slaHours: number): Date {
  return new Date(start.getTime() + slaHours * 60 * 60 * 1000);
}
