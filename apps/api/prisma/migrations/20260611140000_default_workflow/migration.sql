INSERT INTO "WorkflowTemplate" (
  "id",
  "tenantId",
  "code",
  "name",
  "description",
  "slaHours",
  "steps",
  "version",
  "isActive",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  tenant."id",
  'request-umum',
  'Request Umum',
  'Alur standar untuk request tanpa template khusus',
  72,
  '["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"]'::jsonb,
  1,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Tenant" AS tenant
ON CONFLICT ("tenantId", "code") DO NOTHING;

UPDATE "WorkItem" AS item
SET
  "templateId" = template."id",
  "workflowSnapshot" = CASE
    WHEN item."status" = 'DRAFT' THEN item."workflowSnapshot"
    ELSE jsonb_build_object(
      'templateId', template."id",
      'code', template."code",
      'name', template."name",
      'version', template."version",
      'slaHours', template."slaHours",
      'steps', template."steps"
    )
  END,
  "slaDueAt" = CASE
    WHEN item."status" IN ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'IN_PROGRESS')
      THEN COALESCE(
        item."slaDueAt",
        COALESCE(item."submittedAt", item."createdAt")
          + make_interval(hours => template."slaHours")
      )
    ELSE item."slaDueAt"
  END
FROM "WorkflowTemplate" AS template
WHERE item."tenantId" = template."tenantId"
  AND template."code" = 'request-umum'
  AND item."templateId" IS NULL;
