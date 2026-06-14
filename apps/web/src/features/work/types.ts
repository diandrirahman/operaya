export type WorkStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "IN_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export type WorkPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

export type WorkMember = {
  id: string;
  department: string | null;
  position: string | null;
  user: { id: string; fullName: string; email: string };
};

export type WorkTask = {
  id: string;
  title: string;
  description: string | null;
  status: "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";
  dueAt: string | null;
  assignedTo: WorkMember | null;
};

export type WorkflowTemplate = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  slaHours: number;
  steps: string[];
  version: number;
};

export type WorkAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  uploadedBy: WorkMember;
};

export type WorkDelegation = {
  id: string;
  reason: string | null;
  delegatedAt: string;
  endedAt: string | null;
  fromMember: WorkMember;
  toMember: WorkMember;
};

export type WorkNotification = {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

export type WorkComment = {
  id: string;
  body: string;
  createdAt: string;
  author: WorkMember;
};

export type WorkActivity = {
  id: string;
  action: string;
  fromStatus: WorkStatus | null;
  toStatus: WorkStatus | null;
  note: string | null;
  createdAt: string;
  actor: WorkMember;
};

export type WorkItem = {
  id: string;
  number: string;
  title: string;
  description: string | null;
  status: WorkStatus;
  priority: WorkPriority;
  dueAt: string | null;
  createdAt: string;
  createdBy: WorkMember;
  assignedTo: WorkMember | null;
  template?: WorkflowTemplate | null;
  slaDueAt?: string | null;
  workflowStep?: number;
  reviewedBy?: WorkMember | null;
  tasks?: WorkTask[];
  comments?: WorkComment[];
  activities?: WorkActivity[];
  attachments?: WorkAttachment[];
  delegations?: WorkDelegation[];
  _count?: { tasks: number; comments: number };
};
