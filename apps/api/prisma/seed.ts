import { PrismaClient } from "@prisma/client";
import { argon2id, hash } from "argon2";

const prisma = new PrismaClient();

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

async function main() {
  for (const [code, description] of permissions) {
    await prisma.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description }
    });
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) return;
  if (adminPassword.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD must contain at least 12 characters");
  }

  const allPermissions = await prisma.permission.findMany();
  const user = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      fullName: process.env.SEED_ADMIN_NAME ?? "Demo Administrator",
      passwordHash: await hash(adminPassword, { type: argon2id })
    }
  });
  const tenant = await prisma.tenant.upsert({
    where: { slug: process.env.SEED_TENANT_SLUG ?? "demo" },
    update: {},
    create: {
      slug: process.env.SEED_TENANT_SLUG ?? "demo",
      name: process.env.SEED_TENANT_NAME ?? "Demo Company"
    }
  });
  const ownerRole = await prisma.role.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: "owner" } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: "owner",
      name: "Owner",
      description: "Full tenant administration access",
      isSystem: true
    }
  });
  await prisma.rolePermission.createMany({
    data: allPermissions.map((permission) => ({
      roleId: ownerRole.id,
      permissionId: permission.id
    })),
    skipDuplicates: true
  });
  const membership = await prisma.membership.upsert({
    where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
    update: { status: "ACTIVE" },
    create: { tenantId: tenant.id, userId: user.id, status: "ACTIVE" }
  });
  await prisma.membershipRole.upsert({
    where: {
      membershipId_roleId: { membershipId: membership.id, roleId: ownerRole.id }
    },
    update: {},
    create: { membershipId: membership.id, roleId: ownerRole.id }
  });
  await prisma.workflowTemplate.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: "request-umum" } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: "request-umum",
      name: "Request Umum",
      description: "Alur standar untuk request tanpa template khusus",
      slaHours: 72,
      steps: ["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"]
    }
  });
  await prisma.workflowTemplate.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: "operasional" } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: "operasional",
      name: "Request Operasional",
      description: "Alur standar request internal perusahaan",
      slaHours: 72,
      steps: ["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"]
    }
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
