import type { WorkItem, WorkMember, WorkPriority, WorkStatus } from "./types";

export const statusLabels: Record<WorkStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Diajukan",
  IN_REVIEW: "Ditinjau",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  IN_PROGRESS: "Dikerjakan",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan",
};

export const priorityLabels: Record<WorkPriority, string> = {
  LOW: "Rendah",
  NORMAL: "Normal",
  HIGH: "Tinggi",
  URGENT: "Mendesak",
};

export function formatWorkDate(value: string | null | undefined) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function filterWorkCandidates(
  members: WorkMember[],
  excludedMembershipIds: Array<string | null | undefined>,
) {
  const excluded = new Set(excludedMembershipIds.filter(Boolean));
  return members.filter((member) => !excluded.has(member.id));
}

export function toDateTimeLocalValue(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getRevisionInfo(item: WorkItem) {
  const rejection = item.activities?.find(
    (activity) => activity.action === "rejected",
  );
  if (!rejection) return null;
  const reopen = item.activities?.find(
    (activity) =>
      activity.action === "reopened" &&
      new Date(activity.createdAt).getTime() >=
        new Date(rejection.createdAt).getTime(),
  );
  return {
    rejectionNote: rejection.note || "Tidak ada alasan penolakan.",
    rejectedAt: rejection.createdAt,
    rejectedBy: rejection.actor.user.fullName,
    reopenedAt: reopen?.createdAt ?? null,
  };
}
