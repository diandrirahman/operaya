import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerStorage } from "@nestjs/throttler";
import type { INestApplication } from "@nestjs/common";
import { WorkItemStatus } from "@prisma/client";
import * as cookieParser from "cookie-parser";
import { generate } from "otplib";
import * as request from "supertest";
import { AppModule } from "../../src/app.module";
import { NotificationsService } from "../../src/modules/notifications/notifications.service";
import { OutboxProcessor } from "../../src/shared/outbox/outbox.processor";
import { OUTBOX_EVENT } from "../../src/shared/outbox/outbox.types";
import { PrismaService } from "../../src/shared/prisma/prisma.service";
import { MalwareScanService } from "../../src/shared/storage/malware-scan.service";
import { StorageService } from "../../src/shared/storage/storage.service";

const permissions = [
  ["tenant.manage", "Manage company settings"],
  ["user.manage", "Manage users and memberships"],
  ["role.manage", "Manage roles and permissions"],
  ["work.read", "View work items"],
  ["work.create", "Create work items"],
  ["work.update", "Legacy combined work management permission"],
  ["work.manage", "Assign and manage work items"],
  ["work.execute", "Execute work items and update tasks"],
  ["work.approve", "Approve or reject work items"],
  ["workflow.manage", "Manage workflow templates"],
  ["audit.read", "View audit logs"]
] as const;

const password = "Correct-Horse-123";
const eicar =
  "X5O!P%@AP[4" +
  "\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function mailpitMessages() {
  const response = await fetch("http://localhost:8025/api/v1/messages");
  if (!response.ok) throw new Error("Mailpit API is unavailable");
  return (await response.json()) as {
    total: number;
    messages: Array<Record<string, unknown>>;
  };
}

async function waitFor(
  predicate: () => Promise<boolean>,
  message: string
) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(message);
}

describe("local infrastructure smoke", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageService;
  let malwareScan: MalwareScanService;
  let processor: OutboxProcessor;
  let notifications: NotificationsService;
  let accessToken: string;
  let tenantId: string;
  let membershipId: string;
  let ownerEmail: string;
  let invitationEmail: string;
  const storedObjectKeys: string[] = [];

  beforeAll(async () => {
    await fetch("http://localhost:8025/api/v1/messages", { method: "DELETE" });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0
        })
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true
      })
    );
    await app.init();
    prisma = app.get(PrismaService);
    storage = app.get(StorageService);
    malwareScan = app.get(MalwareScanService);
    processor = app.get(OutboxProcessor);
    notifications = app.get(NotificationsService);

    const database = await prisma.$queryRaw<Array<{ database: string }>>`
      SELECT current_database() AS database
    `;
    if (!database[0]?.database.toLowerCase().includes("test")) {
      throw new Error("Infrastructure smoke requires an isolated test database");
    }
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "AuditLog", "OutboxEvent", "Notification", "WorkAttachment",
        "WorkDelegation", "WorkItemActivity", "WorkComment", "WorkTask",
        "WorkItem", "WorkSequence", "WorkflowTemplate", "Session",
        "TrustedDevice", "MfaRecoveryCode", "PasswordResetToken",
        "InvitationRole", "Invitation", "MembershipRole", "RolePermission",
        "Membership", "Role", "Tenant", "User", "Permission"
      RESTART IDENTITY CASCADE
    `);
    await prisma.permission.createMany({
      data: permissions.map(([code, description]) => ({ code, description }))
    });

    const suffix = Date.now().toString(36);
    ownerEmail = `owner-${suffix}@smoke.test`;
    invitationEmail = `invite-${suffix}@smoke.test`;
    const onboard = await request(app.getHttpServer())
      .post("/api/auth/onboard")
      .send({
        slug: `smoke-${suffix}`,
        name: "Infrastructure Smoke",
        ownerName: "Smoke Owner",
        ownerEmail,
        password
      })
      .expect(201);
    const setup = await request(app.getHttpServer())
      .post("/api/auth/mfa/setup")
      .set(bearer(onboard.body.accessToken))
      .expect(201);
    await request(app.getHttpServer())
      .post("/api/auth/mfa/confirm")
      .set(bearer(onboard.body.accessToken))
      .send({ code: await generate({ secret: setup.body.secret }) })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({
        tenantSlug: `smoke-${suffix}`,
        email: ownerEmail,
        password
      })
      .expect(200);
    const verified = await request(app.getHttpServer())
      .post("/api/auth/mfa/verify")
      .send({
        challengeToken: login.body.challengeToken,
        code: await generate({ secret: setup.body.secret })
      })
      .expect(200);
    accessToken = verified.body.accessToken;
    tenantId = verified.body.tenant.id;
    membershipId = verified.body.membershipId;
  });

  afterAll(async () => {
    for (const key of storedObjectKeys) {
      await storage?.remove(key).catch(() => undefined);
    }
    await fetch("http://localhost:8025/api/v1/messages", {
      method: "DELETE"
    }).catch(() => undefined);
    await app?.close();
  });

  it("reports API health and dependency readiness", async () => {
    const health = await request(app.getHttpServer())
      .get("/api/health")
      .expect(200);
    expect(health.body.status).toBe("ok");

    const ready = await request(app.getHttpServer())
      .get("/api/health/ready")
      .expect(200);
    expect(ready.body).toMatchObject({
      status: "ready",
      dependencies: {
        database: "connected",
        redis: "connected",
        objectStorage: "connected"
      }
    });
  });

  it("delivers invitation and password reset email through Mailpit", async () => {
    const invitation = await request(app.getHttpServer())
      .post("/api/invitations")
      .set(bearer(accessToken))
      .send({
        email: invitationEmail,
        fullName: "Invited Smoke User",
        roleIds: []
      })
      .expect(201);
    const invitationEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        type: OUTBOX_EVENT.INVITATION_EMAIL,
        payload: { path: ["invitationId"], equals: invitation.body.id }
      }
    });
    await processor.process(invitationEvent.id, tenantId);

    await request(app.getHttpServer())
      .post("/api/auth/forgot-password")
      .send({ email: ownerEmail })
      .expect(202);
    const resetEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        type: OUTBOX_EVENT.PASSWORD_RESET_EMAIL,
        payload: { path: ["email"], equals: ownerEmail }
      }
    });
    await processor.process(resetEvent.id, null);

    await waitFor(
      async () => (await mailpitMessages()).total === 2,
      "Mailpit did not receive both smoke emails"
    );
    const mailbox = JSON.stringify(await mailpitMessages());
    expect(mailbox).toContain(invitationEmail);
    expect(mailbox).toContain(ownerEmail);
    expect(mailbox).toContain("Undangan bergabung");
    expect(mailbox).toContain("Reset kata sandi Operaya");
  });

  it("stores clean files in MinIO and rejects the EICAR signature via ClamAV", async () => {
    const workItem = await request(app.getHttpServer())
      .post("/api/work-items")
      .set(bearer(accessToken))
      .send({ title: "Infrastructure attachment smoke" })
      .expect(201);
    const cleanPdf = Buffer.from("%PDF-1.4\nclean infrastructure smoke\n");
    const attachment = await request(app.getHttpServer())
      .post(`/api/work-items/${workItem.body.id}/attachments`)
      .set(bearer(accessToken))
      .attach("file", cleanPdf, {
        filename: "clean-smoke.pdf",
        contentType: "application/pdf"
      })
      .expect(201);
    const stored = await prisma.workAttachment.findUniqueOrThrow({
      where: { id: attachment.body.id }
    });
    storedObjectKeys.push(stored.objectKey);

    const downloaded = await request(app.getHttpServer())
      .get(
        `/api/work-items/${workItem.body.id}/attachments/${attachment.body.id}`
      )
      .set(bearer(accessToken))
      .expect(200);
    expect(Buffer.from(downloaded.body)).toEqual(cleanPdf);

    await expect(malwareScan.scan(Buffer.from(eicar))).rejects.toThrow(
      "malware was detected"
    );
    expect(
      await prisma.workAttachment.count({
        where: { workItemId: workItem.body.id }
      })
    ).toBe(1);
  });

  it("runs concurrent SLA schedulers through outbox to one stored notification", async () => {
    const workItem = await prisma.workItem.create({
      data: {
        tenantId,
        number: `SMOKE-${Date.now()}`,
        title: "Overdue infrastructure smoke",
        status: WorkItemStatus.SUBMITTED,
        createdById: membershipId,
        submittedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        slaDueAt: new Date(Date.now() - 60 * 60 * 1000)
      }
    });

    await Promise.all([
      notifications.createOverdueNotifications(),
      notifications.createOverdueNotifications()
    ]);
    const events = await prisma.outboxEvent.findMany({
      where: {
        idempotencyKey: `work-overdue:${tenantId}:${workItem.id}`
      }
    });
    expect(events).toHaveLength(1);
    await processor.process(events[0].id, tenantId);
    await notifications.createOverdueNotifications();
    await processor.process(events[0].id, tenantId);

    expect(
      await prisma.notification.count({
        where: {
          tenantId,
          membershipId,
          sourceOutboxId: events[0].id
        }
      })
    ).toBe(1);
  });
});
