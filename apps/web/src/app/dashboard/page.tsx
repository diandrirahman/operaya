"use client";

import { useState } from "react";
import { WorkTab } from "@/features/work/components/work-tab";
import { useWorkItems } from "@/features/work/use-work-items";
import { AuditTab } from "@/features/workspace/components/audit-tab";
import { MembersTab } from "@/features/workspace/components/members-tab";
import { OverviewTab } from "@/features/workspace/components/overview-tab";
import { RolesTab } from "@/features/workspace/components/roles-tab";
import { SecurityTab } from "@/features/workspace/components/security-tab";
import { WorkspaceShell } from "@/features/workspace/components/workspace-shell";
import type { WorkspaceTab } from "@/features/workspace/types";
import { useWorkspace } from "@/features/workspace/use-workspace";

export default function DashboardPage() {
  const workspace = useWorkspace();
  const work = useWorkItems();
  const [tab, setTab] = useState<WorkspaceTab>("overview");

  if (workspace.loading || !workspace.session) {
    return <div className="app-loading">Menyiapkan workspace Operaya...</div>;
  }

  return (
    <WorkspaceShell
      can={workspace.can}
      message={workspace.message || work.message}
      onClearMessage={() => {
        workspace.clearMessage();
        work.clearMessage();
      }}
      onLogout={() => void workspace.logout()}
      onTabChange={setTab}
      session={workspace.session}
      tab={tab}
      tenant={workspace.tenant}
    >
      {workspace.busy ? (
        <p className="muted">Memuat data workspace...</p>
      ) : null}
      {!workspace.busy && tab === "overview" ? (
        <OverviewTab
          auditLogs={workspace.auditLogs}
          canReadAudit={workspace.can("audit.read")}
          members={workspace.members}
          onOpenAudit={() => setTab("audit")}
          roles={workspace.roles}
          tenant={workspace.tenant}
        />
      ) : null}
      {tab === "work" ? (
        <WorkTab
          assignees={work.assignees}
          templates={work.templates}
          notifications={work.notifications}
          can={work.can}
          items={work.items}
          loading={work.loading}
          membershipId={workspace.session.membershipId}
          onAssign={work.assign}
          onClose={work.close}
          onCommand={(command, body, message) =>
            void work.command(command, body, message)
          }
          onComment={work.comment}
          onCreate={work.create}
          onCreateTemplate={work.createTemplate}
          onUpdateDraft={work.updateDraft}
          onCreateTask={work.createTask}
          onDelegate={work.delegate}
          onAttach={work.attach}
          onDownload={(id, name) => void work.download(id, name)}
          onOpen={(id) => void work.open(id)}
          onReject={work.reject}
          onUpdateTask={(taskId, status) =>
            void work.updateTask(taskId, status)
          }
          selected={work.selected}
        />
      ) : null}
      {!workspace.busy && tab === "members" ? (
        <MembersTab
          canManageRoles={workspace.can("role.manage")}
          invitations={workspace.invitations}
          members={workspace.members}
          onCreate={workspace.createInvitation}
          onResend={(id) => void workspace.resendInvitation(id)}
          onRevoke={(id) => void workspace.revokeInvitation(id)}
          onUpdate={workspace.updateMember}
          roles={workspace.roles}
          sessionMembershipId={workspace.session.membershipId}
        />
      ) : null}
      {!workspace.busy && tab === "roles" ? (
        <RolesTab
          onCreate={workspace.createRole}
          onDelete={workspace.deleteRole}
          onUpdate={workspace.updateRole}
          permissions={workspace.permissions}
          roles={workspace.roles}
        />
      ) : null}
      {!workspace.busy && tab === "audit" ? (
        <AuditTab logs={workspace.auditLogs} />
      ) : null}
      {!workspace.busy && tab === "security" ? (
        <SecurityTab
          mfaEnabled={workspace.mfaEnabled}
          mfaSetup={workspace.mfaSetup}
          recoveryCodes={workspace.recoveryCodes}
          recoveryCodesRemaining={workspace.recoveryCodesRemaining}
          trustedDevices={workspace.trustedDevices}
          onBeginSetup={() => void workspace.beginMfaSetup()}
          onConfirm={workspace.confirmMfa}
          onDisable={workspace.disableMfa}
          onRegenerateRecoveryCodes={workspace.regenerateRecoveryCodes}
          onRevokeTrustedDevices={() => void workspace.revokeTrustedDevices()}
        />
      ) : null}
    </WorkspaceShell>
  );
}
