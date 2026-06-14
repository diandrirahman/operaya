INSERT INTO "Permission" ("id", "code", "description")
VALUES
  (gen_random_uuid()::text, 'work.manage', 'Assign and manage work items'),
  (gen_random_uuid()::text, 'work.execute', 'Execute work items and update tasks'),
  (gen_random_uuid()::text, 'workflow.manage', 'Manage workflow templates')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role_permission."roleId", permission."id"
FROM "RolePermission" AS role_permission
JOIN "Permission" AS legacy
  ON legacy."id" = role_permission."permissionId"
JOIN "Permission" AS permission
  ON permission."code" IN ('work.manage', 'work.execute')
WHERE legacy."code" = 'work.update'
ON CONFLICT DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
CROSS JOIN "Permission" AS permission
WHERE role."isSystem" = true
  AND role."code" = 'owner'
  AND permission."code" IN ('work.manage', 'work.execute', 'workflow.manage')
ON CONFLICT DO NOTHING;
