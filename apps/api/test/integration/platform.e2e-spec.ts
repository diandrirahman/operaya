import { ValidationPipe } from "@nestjs/common";
import { ThrottlerStorage } from "@nestjs/throttler";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as cookieParser from "cookie-parser";
import { generate } from "otplib";
import * as request from "supertest";
import { AppModule } from "../../src/app.module";
import { EmailService } from "../../src/shared/email/email.service";
import { OutboxProcessor } from "../../src/shared/outbox/outbox.processor";
import { OutboxService } from "../../src/shared/outbox/outbox.service";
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
const newPassword = "Correct-Horse-456";

type Session = {
  accessToken: string;
  refreshCookie: string;
  trustedCookie?: string;
  tenantId: string;
  membershipId: string;
  userId: string;
};

type Member = {
  email: string;
  roleId: string;
  membershipId: string;
  session: Session;
};

class MemoryStorage {
  readonly objects = new Map<string, Buffer>();

  async put(key: string, file: Express.Multer.File) {
    this.objects.set(key, Buffer.from(file.buffer));
    return {};
  }

  async get(key: string) {
    const bytes = this.objects.get(key);
    if (!bytes) throw new Error("Object not found");
    return {
      Body: {
        transformToByteArray: async () => Uint8Array.from(bytes)
      }
    };
  }

  async remove(key: string) {
    this.objects.delete(key);
    return {};
  }
}

const malwareScan = { scan: jest.fn(async () => undefined) };
const email = {
  sendInvitation: jest.fn(async () => ({})),
  sendPasswordReset: jest.fn(async () => ({}))
};

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function cookies(response: request.Response) {
  const values = response.headers["set-cookie"] as unknown as
    | string[]
    | undefined;
  return values?.map((value) => value.split(";")[0]) ?? [];
}

function cookieNamed(response: request.Response, name: string) {
  const value = cookies(response).find((cookie) => cookie.startsWith(`${name}=`));
  if (!value) throw new Error(`Missing ${name} cookie`);
  return value;
}

function rawOutboxToken(
  event: { payload: Prisma.JsonValue },
  field = "token"
) {
  return (event.payload as Record<string, string>)[field];
}

describe("Operaya PostgreSQL integration and E2E", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Session;
  let ownerMfaSecret: string;
  let tenantB: Session;
  let requester: Member;
  let manager: Member;
  let executor: Member;
  let approver: Member;
  let requesterRoleId: string;
  let managerRoleId: string;
  let executorRoleId: string;
  let approverRoleId: string;

  async function cleanDatabase() {
    const result = await prisma.$queryRaw<Array<{ database: string }>>`
      SELECT current_database() AS database
    `;
    const database = result[0]?.database ?? "";
    if (!database.toLowerCase().includes("test")) {
      throw new Error(`Refusing to clean non-test database "${database}"`);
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
  }

  async function onboardAndEnableMfa(
    slug: string,
    emailAddress: string
  ): Promise<Session> {
    const onboard = await request(app.getHttpServer())
      .post("/api/auth/onboard")
      .send({
        slug,
        name: `${slug} Company`,
        ownerName: `${slug} Owner`,
        ownerEmail: emailAddress,
        password
      })
      .expect(201);

    const initialToken = onboard.body.accessToken as string;
    const setup = await request(app.getHttpServer())
      .post("/api/auth/mfa/setup")
      .set(bearer(initialToken))
      .expect(201);
    if (slug === "alpha") ownerMfaSecret = setup.body.secret as string;
    const code = await generate({ secret: setup.body.secret as string });
    await request(app.getHttpServer())
      .post("/api/auth/mfa/confirm")
      .set(bearer(initialToken))
      .send({ code })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ tenantSlug: slug, email: emailAddress, password })
      .expect(200);
    expect(login.body.mfaRequired).toBe(true);

    const mfaPayload = {
      challengeToken: login.body.challengeToken,
      code: await generate({ secret: setup.body.secret as string }),
      trustDevice: true
    };
    const [firstVerify, secondVerify] = await Promise.all([
      request(app.getHttpServer()).post("/api/auth/mfa/verify").send(mfaPayload),
      request(app.getHttpServer()).post("/api/auth/mfa/verify").send(mfaPayload)
    ]);
    expect([firstVerify.status, secondVerify.status].sort()).toEqual([200, 401]);
    const verify = firstVerify.status === 200 ? firstVerify : secondVerify;

    return {
      accessToken: verify.body.accessToken,
      refreshCookie: cookieNamed(verify, "operaya_refresh"),
      trustedCookie: cookieNamed(verify, "operaya_trusted_device"),
      tenantId: verify.body.tenant.id,
      membershipId: verify.body.membershipId,
      userId: verify.body.user.id
    };
  }

  async function createRole(code: string, permissionCodes: string[]) {
    const response = await request(app.getHttpServer())
      .post("/api/roles")
      .set(bearer(owner.accessToken))
      .send({ code, name: code, permissionCodes })
      .expect(201);
    return response.body.id as string;
  }

  async function invitationToken(invitationId: string) {
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        type: OUTBOX_EVENT.INVITATION_EMAIL,
        payload: { path: ["invitationId"], equals: invitationId }
      },
      orderBy: { createdAt: "desc" }
    });
    return rawOutboxToken(event);
  }

  async function inviteAndAccept(
    emailAddress: string,
    roleId: string,
    enableMfa = false
  ): Promise<Member> {
    const created = await request(app.getHttpServer())
      .post("/api/invitations")
      .set(bearer(owner.accessToken))
      .send({
        email: emailAddress,
        fullName: emailAddress.split("@")[0],
        roleIds: [roleId]
      })
      .expect(201);
    const token = await invitationToken(created.body.id);
    await request(app.getHttpServer())
      .post("/api/invitations/accept")
      .send({
        token,
        email: emailAddress,
        tenantSlug: "alpha",
        password
      })
      .expect(200);

    let login = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ tenantSlug: "alpha", email: emailAddress, password })
      .expect(200);
    let accessToken = login.body.accessToken as string;
    let refreshCookie = cookieNamed(login, "operaya_refresh");

    if (enableMfa) {
      const setup = await request(app.getHttpServer())
        .post("/api/auth/mfa/setup")
        .set(bearer(accessToken))
        .expect(201);
      await request(app.getHttpServer())
        .post("/api/auth/mfa/confirm")
        .set(bearer(accessToken))
        .send({ code: await generate({ secret: setup.body.secret }) })
        .expect(201);
      login = await request(app.getHttpServer())
        .post("/api/auth/login")
        .send({ tenantSlug: "alpha", email: emailAddress, password })
        .expect(200);
      const verified = await request(app.getHttpServer())
        .post("/api/auth/mfa/verify")
        .send({
          challengeToken: login.body.challengeToken,
          code: await generate({ secret: setup.body.secret })
        })
        .expect(200);
      accessToken = verified.body.accessToken;
      refreshCookie = cookieNamed(verified, "operaya_refresh");
    }

    const membership = await prisma.membership.findFirstOrThrow({
      where: { tenantId: owner.tenantId, user: { email: emailAddress } }
    });
    return {
      email: emailAddress,
      roleId,
      membershipId: membership.id,
      session: {
        accessToken,
        refreshCookie,
        tenantId: owner.tenantId,
        membershipId: membership.id,
        userId: membership.userId
      }
    };
  }

  async function createSubmittedRequest(title: string) {
    const created = await request(app.getHttpServer())
      .post("/api/work-items")
      .set(bearer(requester.session.accessToken))
      .send({ title, description: "Integration request" })
      .expect(201);
    const submitted = await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/submit`)
      .set(bearer(requester.session.accessToken))
      .expect(201);
    return submitted.body;
  }

  beforeAll(async () => {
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
      .overrideProvider(StorageService)
      .useValue(new MemoryStorage())
      .overrideProvider(MalwareScanService)
      .useValue(malwareScan)
      .overrideProvider(EmailService)
      .useValue(email)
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
    await cleanDatabase();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("onboards tenants and enforces important validation and error responses", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/onboard")
      .send({
        slug: "INVALID SLUG",
        name: "A",
        ownerName: "X",
        ownerEmail: "invalid",
        password: "short",
        unexpected: true
      })
      .expect(400);

    owner = await onboardAndEnableMfa("alpha", "owner@alpha.test");
    tenantB = await onboardAndEnableMfa("beta", "owner@beta.test");

    await request(app.getHttpServer())
      .post("/api/auth/onboard")
      .send({
        slug: "alpha",
        name: "Duplicate",
        ownerName: "Other Owner",
        ownerEmail: "other@alpha.test",
        password
      })
      .expect(409);

    const tenant = await request(app.getHttpServer())
      .get("/api/tenant")
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(tenant.body.id).toBe(owner.tenantId);
  });

  it("covers login, refresh rotation, concurrent reuse detection, trusted device, and logout", async () => {
    const secondsUntilNextStep =
      31 - (Math.floor(Date.now() / 1000) % 30);
    await new Promise((resolve) =>
      setTimeout(resolve, secondsUntilNextStep * 1000)
    );
    const nextPeriodLogin = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ tenantSlug: "alpha", email: "owner@alpha.test", password })
      .expect(200);
    expect(nextPeriodLogin.body.mfaRequired).toBe(true);
    const nextPeriodVerify = await request(app.getHttpServer())
      .post("/api/auth/mfa/verify")
      .send({
        challengeToken: nextPeriodLogin.body.challengeToken,
        code: await generate({ secret: ownerMfaSecret })
      })
      .expect(200);
    owner.accessToken = nextPeriodVerify.body.accessToken;
    owner.refreshCookie = cookieNamed(nextPeriodVerify, "operaya_refresh");

    const trustedLogin = await request(app.getHttpServer())
      .post("/api/auth/login")
      .set("Cookie", owner.trustedCookie!)
      .send({ tenantSlug: "alpha", email: "owner@alpha.test", password })
      .expect(200);
    expect(trustedLogin.body.mfaVerified).toBe(true);

    const rotated = await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", owner.refreshCookie)
      .expect(200);
    const rotatedCookie = cookieNamed(rotated, "operaya_refresh");
    await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", owner.refreshCookie)
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", rotatedCookie)
      .expect(401);

    const freshLogin = await request(app.getHttpServer())
      .post("/api/auth/login")
      .set("Cookie", owner.trustedCookie!)
      .send({ tenantSlug: "alpha", email: "owner@alpha.test", password })
      .expect(200);
    owner.accessToken = freshLogin.body.accessToken;
    owner.refreshCookie = cookieNamed(freshLogin, "operaya_refresh");

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post("/api/auth/refresh")
        .set("Cookie", owner.refreshCookie),
      request(app.getHttpServer())
        .post("/api/auth/refresh")
        .set("Cookie", owner.refreshCookie)
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 401]);
    const winner = first.status === 200 ? first : second;
    await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", cookieNamed(winner, "operaya_refresh"))
      .expect(401);

    const finalLogin = await request(app.getHttpServer())
      .post("/api/auth/login")
      .set("Cookie", owner.trustedCookie!)
      .send({ tenantSlug: "alpha", email: "owner@alpha.test", password })
      .expect(200);
    owner.accessToken = finalLogin.body.accessToken;
    owner.refreshCookie = cookieNamed(finalLogin, "operaya_refresh");
    await request(app.getHttpServer())
      .post("/api/auth/logout")
      .set("Cookie", owner.refreshCookie)
      .expect(204);
    await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", owner.refreshCookie)
      .expect(401);

    const restored = await request(app.getHttpServer())
      .post("/api/auth/login")
      .set("Cookie", owner.trustedCookie!)
      .send({ tenantSlug: "alpha", email: "owner@alpha.test", password })
      .expect(200);
    owner.accessToken = restored.body.accessToken;
    owner.refreshCookie = cookieNamed(restored, "operaya_refresh");
  });

  it("covers invitation create, resend, revoke, expire, accept, and reuse", async () => {
    requesterRoleId = await createRole("requester", [
      "work.read",
      "work.create"
    ]);
    managerRoleId = await createRole("manager", [
      "work.read",
      "work.manage"
    ]);
    executorRoleId = await createRole("executor", [
      "work.read",
      "work.execute"
    ]);
    approverRoleId = await createRole("approver", [
      "work.read",
      "work.approve"
    ]);

    const resendSource = await request(app.getHttpServer())
      .post("/api/invitations")
      .set(bearer(owner.accessToken))
      .send({
        email: "resend@alpha.test",
        fullName: "Resend User",
        roleIds: [requesterRoleId]
      })
      .expect(201);
    const oldToken = await invitationToken(resendSource.body.id);
    const resent = await request(app.getHttpServer())
      .post(`/api/invitations/${resendSource.body.id}/resend`)
      .set(bearer(owner.accessToken))
      .expect(201);
    const newToken = await invitationToken(resent.body.id);
    expect(newToken).not.toBe(oldToken);
    await request(app.getHttpServer())
      .get("/api/invitations/inspect")
      .query({ token: oldToken })
      .expect(200)
      .expect({ valid: false });
    expect(
      (
        await request(app.getHttpServer())
          .get("/api/invitations/inspect")
          .query({ token: newToken })
          .expect(200)
      ).body.valid
    ).toBe(true);

    await request(app.getHttpServer())
      .delete(`/api/invitations/${resent.body.id}`)
      .set(bearer(owner.accessToken))
      .expect(200);
    await request(app.getHttpServer())
      .post("/api/invitations/accept")
      .send({
        token: newToken,
        email: "resend@alpha.test",
        tenantSlug: "alpha",
        password
      })
      .expect(401);

    const expiring = await request(app.getHttpServer())
      .post("/api/invitations")
      .set(bearer(owner.accessToken))
      .send({
        email: "expired@alpha.test",
        fullName: "Expired User",
        roleIds: [requesterRoleId]
      })
      .expect(201);
    const expiredToken = await invitationToken(expiring.body.id);
    await prisma.invitation.update({
      where: { id: expiring.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    await request(app.getHttpServer())
      .get("/api/invitations/inspect")
      .query({ token: expiredToken })
      .expect(200)
      .expect({ valid: false });
    expect(
      await prisma.auditLog.count({
        where: { tenantId: owner.tenantId, action: "invitation.expired" }
      })
    ).toBe(1);

    requester = await inviteAndAccept(
      "requester@alpha.test",
      requesterRoleId,
      true
    );
    manager = await inviteAndAccept(
      "manager@alpha.test",
      managerRoleId,
      true
    );
    executor = await inviteAndAccept(
      "executor@alpha.test",
      executorRoleId,
      true
    );
    approver = await inviteAndAccept(
      "approver@alpha.test",
      approverRoleId,
      true
    );

    const accepted = await prisma.invitation.findFirstOrThrow({
      where: { tenantId: owner.tenantId, email: requester.email }
    });
    const acceptedToken = await invitationToken(accepted.id);
    await request(app.getHttpServer())
      .post("/api/invitations/accept")
      .send({
        token: acceptedToken,
        email: requester.email,
        tenantSlug: "alpha",
        password
      })
      .expect(401);
  });

  it("runs the request lifecycle from draft to completed with eligibility and segregation of duties", async () => {
    const created = await request(app.getHttpServer())
      .post("/api/work-items")
      .set(bearer(requester.session.accessToken))
      .send({ title: "Lifecycle request", priority: "HIGH" })
      .expect(201);

    const attachment = await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/attachments`)
      .set(bearer(requester.session.accessToken))
      .attach("file", Buffer.from("%PDF-1.4 integration"), {
        filename: "proof.pdf",
        contentType: "application/pdf"
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/submit`)
      .set(bearer(requester.session.accessToken))
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/assign`)
      .set(bearer(manager.session.accessToken))
      .send({ membershipId: requester.membershipId })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/assign`)
      .set(bearer(manager.session.accessToken))
      .send({ membershipId: approver.membershipId })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/assign`)
      .set(bearer(manager.session.accessToken))
      .send({ membershipId: executor.membershipId })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/approve`)
      .set(bearer(executor.session.accessToken))
      .send({ note: "self approval is forbidden" })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/approve`)
      .set(bearer(approver.session.accessToken))
      .send({ note: "approved" })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/start`)
      .set(bearer(executor.session.accessToken))
      .expect(201);

    const task = await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/tasks`)
      .set(bearer(executor.session.accessToken))
      .send({ title: "Execute request" })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/complete`)
      .set(bearer(executor.session.accessToken))
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/api/work-items/${created.body.id}/tasks/${task.body.id}`)
      .set(bearer(executor.session.accessToken))
      .send({ status: "DONE" })
      .expect(200);
    const completed = await request(app.getHttpServer())
      .post(`/api/work-items/${created.body.id}/complete`)
      .set(bearer(executor.session.accessToken))
      .expect(201);
    expect(completed.body.status).toBe("COMPLETED");

    const downloaded = await request(app.getHttpServer())
      .get(
        `/api/work-items/${created.body.id}/attachments/${attachment.body.id}`
      )
      .set(bearer(requester.session.accessToken))
      .expect(200);
    expect(downloaded.body.toString()).toContain("%PDF-1.4");
  });

  it("covers rejection, reopen, edit, and resubmit", async () => {
    const submitted = await createSubmittedRequest("Needs revision");
    await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/assign`)
      .set(bearer(manager.session.accessToken))
      .send({ membershipId: executor.membershipId })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/reject`)
      .set(bearer(approver.session.accessToken))
      .send({})
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/reject`)
      .set(bearer(approver.session.accessToken))
      .send({ note: "Please revise" })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/reopen`)
      .set(bearer(requester.session.accessToken))
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/work-items/${submitted.id}`)
      .set(bearer(requester.session.accessToken))
      .send({ title: "Revised request" })
      .expect(200);
    const resubmitted = await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/submit`)
      .set(bearer(requester.session.accessToken))
      .expect(201);
    expect(resubmitted.body.status).toBe("SUBMITTED");
  });

  it("enforces tenant isolation for organization, role, work, attachment, notification, and audit", async () => {
    const alphaWork = await prisma.workItem.findFirstOrThrow({
      where: { tenantId: owner.tenantId },
      include: { attachments: true }
    });
    const alphaRole = await prisma.role.findFirstOrThrow({
      where: { tenantId: owner.tenantId, isSystem: false }
    });
    const betaMembership = await prisma.membership.findFirstOrThrow({
      where: { tenantId: tenantB.tenantId }
    });
    const alphaNotification = await prisma.notification.create({
      data: {
        tenantId: owner.tenantId,
        membershipId: requester.membershipId,
        type: "TEST",
        title: "Alpha only",
        message: "Tenant isolated"
      }
    });
    await prisma.notification.create({
      data: {
        tenantId: tenantB.tenantId,
        membershipId: betaMembership.id,
        type: "TEST",
        title: "Beta only",
        message: "Tenant isolated"
      }
    });

    const betaTenant = await request(app.getHttpServer())
      .get("/api/tenant")
      .set(bearer(tenantB.accessToken))
      .expect(200);
    expect(betaTenant.body.id).toBe(tenantB.tenantId);
    const betaRoles = await request(app.getHttpServer())
      .get("/api/roles")
      .set(bearer(tenantB.accessToken))
      .expect(200);
    expect(betaRoles.body.some((role: { id: string }) => role.id === alphaRole.id))
      .toBe(false);
    await request(app.getHttpServer())
      .get(`/api/work-items/${alphaWork.id}`)
      .set(bearer(tenantB.accessToken))
      .expect(404);
    await request(app.getHttpServer())
      .get(
        `/api/work-items/${alphaWork.id}/attachments/${alphaWork.attachments[0].id}`
      )
      .set(bearer(tenantB.accessToken))
      .expect(404);

    const notifications = await request(app.getHttpServer())
      .get("/api/notifications")
      .set(bearer(requester.session.accessToken))
      .expect(200);
    expect(
      notifications.body.map((item: { id: string }) => item.id)
    ).toContain(alphaNotification.id);
    expect(
      notifications.body.some((item: { tenantId: string }) => {
        return item.tenantId === tenantB.tenantId;
      })
    ).toBe(false);

    const audits = await request(app.getHttpServer())
      .get("/api/audit-logs")
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(
      audits.body.every(
        (item: { tenantId: string }) => item.tenantId === owner.tenantId
      )
    ).toBe(true);
  });

  it("detects concurrent workflow transitions", async () => {
    const submitted = await createSubmittedRequest("Concurrent approval");
    await request(app.getHttpServer())
      .post(`/api/work-items/${submitted.id}/assign`)
      .set(bearer(manager.session.accessToken))
      .send({ membershipId: executor.membershipId })
      .expect(201);

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/work-items/${submitted.id}/approve`)
        .set(bearer(approver.session.accessToken))
        .send({ note: "first" }),
      request(app.getHttpServer())
        .post(`/api/work-items/${submitted.id}/approve`)
        .set(bearer(approver.session.accessToken))
        .send({ note: "second" })
    ]);
    expect([first.status, second.status].filter((status) => status === 201))
      .toHaveLength(1);
    expect([400, 409]).toContain(
      first.status === 201 ? second.status : first.status
    );
  });

  it("revokes permission and sessions after role or membership changes", async () => {
    await request(app.getHttpServer())
      .patch(`/api/memberships/${requester.membershipId}`)
      .set(bearer(owner.accessToken))
      .send({ roleIds: [requesterRoleId] })
      .expect(200);
    await request(app.getHttpServer())
      .get("/api/work-items")
      .set(bearer(requester.session.accessToken))
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/auth/refresh")
      .set("Cookie", requester.session.refreshCookie)
      .expect(401);

    const roleMember = await inviteAndAccept(
      "role-change@alpha.test",
      executorRoleId,
      true
    );
    await request(app.getHttpServer())
      .patch(`/api/roles/${executorRoleId}`)
      .set(bearer(owner.accessToken))
      .send({ permissionCodes: ["work.read"] })
      .expect(200);
    await request(app.getHttpServer())
      .get("/api/work-items")
      .set(bearer(roleMember.session.accessToken))
      .expect(401);
  });

  it("resets passwords and revokes existing sessions and trusted devices", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/forgot-password")
      .send({ email: requester.email })
      .expect(202);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        type: OUTBOX_EVENT.PASSWORD_RESET_EMAIL,
        payload: { path: ["email"], equals: requester.email }
      },
      orderBy: { createdAt: "desc" }
    });
    const token = rawOutboxToken(event);

    await request(app.getHttpServer())
      .post("/api/auth/reset-password")
      .send({ token, password: newPassword })
      .expect(204);
    await request(app.getHttpServer())
      .post("/api/auth/reset-password")
      .send({ token, password: newPassword })
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ tenantSlug: "alpha", email: requester.email, password })
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({
        tenantSlug: "alpha",
        email: requester.email,
        password: newPassword
      })
      .expect(200);
  });

  it("rolls back transactions and keeps outbox processing idempotent", async () => {
    const outbox = app.get(OutboxService);
    const before = await prisma.outboxEvent.count({
      where: { idempotencyKey: "rollback:test" }
    });
    await expect(
      prisma.$transaction(async (tx) => {
        await outbox.enqueue(
          {
            tenantId: owner.tenantId,
            type: OUTBOX_EVENT.NOTIFICATION_CREATE,
            payload: {
              membershipId: owner.membershipId,
              type: "ROLLBACK",
              title: "Rollback",
              message: "Must not persist"
            },
            idempotencyKey: "rollback:test"
          },
          tx
        );
        throw new Error("force rollback");
      })
    ).rejects.toThrow("force rollback");
    expect(
      await prisma.outboxEvent.count({
        where: { idempotencyKey: "rollback:test" }
      })
    ).toBe(before);

    const item = await prisma.workItem.findFirstOrThrow({
      where: { tenantId: owner.tenantId }
    });
    const event = await outbox.enqueue({
      tenantId: owner.tenantId,
      type: OUTBOX_EVENT.NOTIFICATION_CREATE,
      payload: {
        membershipId: owner.membershipId,
        type: "IDEMPOTENT",
        title: "Only once",
        message: "Only once",
        entityType: "WorkItem",
        entityId: item.id
      },
      idempotencyKey: "notification:idempotent"
    });
    await expect(
      outbox.enqueue({
        tenantId: owner.tenantId,
        type: OUTBOX_EVENT.NOTIFICATION_CREATE,
        payload: {
          membershipId: owner.membershipId,
          type: "IDEMPOTENT",
          title: "Duplicate",
          message: "Duplicate"
        },
        idempotencyKey: "notification:idempotent"
      })
    ).rejects.toMatchObject({ code: "P2002" });

    const processor = app.get(OutboxProcessor);
    const results = await Promise.all([
      processor.process(event.id, owner.tenantId),
      processor.process(event.id, owner.tenantId)
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { sourceOutboxId: event.id }
      })
    ).toBe(1);
    expect(await processor.process(event.id, owner.tenantId)).toBe(false);
  });
});
