ALTER TABLE "Session"
ADD COLUMN "mfaVerifiedAt" TIMESTAMP(3);

ALTER TABLE "WorkItem"
ADD COLUMN "workflowSnapshot" JSONB,
ADD COLUMN "workflowStep" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "WorkflowTemplate"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "WorkItem"
SET "workflowStep" = CASE "status"
  WHEN 'DRAFT' THEN 0
  WHEN 'SUBMITTED' THEN 1
  WHEN 'IN_REVIEW' THEN 2
  WHEN 'APPROVED' THEN 3
  WHEN 'REJECTED' THEN 2
  WHEN 'IN_PROGRESS' THEN 3
  WHEN 'COMPLETED' THEN 4
  ELSE 0
END;

UPDATE "WorkItem" AS item
SET "workflowSnapshot" = jsonb_build_object(
  'templateId', template."id",
  'code', template."code",
  'name', template."name",
  'version', template."version",
  'slaHours', template."slaHours",
  'steps', template."steps"
)
FROM "WorkflowTemplate" AS template
WHERE item."templateId" = template."id"
  AND item."workflowSnapshot" IS NULL;
