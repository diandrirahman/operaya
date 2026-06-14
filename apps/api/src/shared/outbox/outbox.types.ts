export const OUTBOX_EVENT = {
  PASSWORD_RESET_EMAIL: "email.password-reset",
  INVITATION_EMAIL: "email.invitation",
  NOTIFICATION_CREATE: "notification.create"
} as const;

export type PasswordResetEmailPayload = {
  userId: string;
  email: string;
  token: string;
};

export type InvitationEmailPayload = {
  invitationId: string;
  email: string;
  fullName: string;
  tenantName: string;
  token: string;
  expiresAt: string;
};

export type NotificationCreatePayload = {
  membershipId: string;
  type: string;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
};
