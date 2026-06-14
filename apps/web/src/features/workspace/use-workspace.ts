"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { parseApiError } from "@/lib/api";
import type {
  AuditLog,
  Invitation,
  Membership,
  MfaSetup,
  Permission,
  Role,
  SecurityStatus,
  Tenant
} from "./types";

export function useWorkspace() {
  const router = useRouter();
  const { session, loading, logout, refreshSession, apiFetch } = useAuth();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [members, setMembers] = useState<Membership[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<MfaSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [recoveryCodesRemaining, setRecoveryCodesRemaining] = useState(0);
  const [trustedDevices, setTrustedDevices] = useState(0);

  const can = useCallback(
    (permission: string) => {
      if (!session?.permissions.includes(permission)) return false;
      if (
        [
          "tenant.manage",
          "user.manage",
          "role.manage",
          "work.manage",
          "work.execute",
          "work.approve",
          "workflow.manage",
          "audit.read"
        ].includes(permission)
      ) {
        return session.mfaVerified;
      }
      return true;
    },
    [session]
  );

  const load = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    try {
      const requests: Promise<void>[] = [
        apiFetch("/tenant").then(async (response) => {
          if (response.ok) setTenant((await response.json()) as Tenant);
        }),
        apiFetch("/auth/security").then(async (response) => {
          if (response.ok) {
            const status = (await response.json()) as SecurityStatus;
            setMfaEnabled(status.mfaEnabled);
            setRecoveryCodesRemaining(status.recoveryCodesRemaining);
            setTrustedDevices(status.trustedDevices);
          }
        })
      ];

      if (can("user.manage")) {
        requests.push(
          apiFetch("/memberships").then(async (response) => {
            if (response.ok) setMembers((await response.json()) as Membership[]);
          }),
          apiFetch("/invitations").then(async (response) => {
            if (response.ok) {
              setInvitations((await response.json()) as Invitation[]);
            }
          })
        );
      }
      if (can("role.manage")) {
        requests.push(
          apiFetch("/roles").then(async (response) => {
            if (response.ok) setRoles((await response.json()) as Role[]);
          }),
          apiFetch("/permissions").then(async (response) => {
            if (response.ok) {
              setPermissions((await response.json()) as Permission[]);
            }
          })
        );
      }
      if (can("audit.read")) {
        requests.push(
          apiFetch("/audit-logs?limit=20").then(async (response) => {
            if (response.ok) {
              setAuditLogs((await response.json()) as AuditLog[]);
            }
          })
        );
      }
      await Promise.all(requests);
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Gagal memuat data");
    } finally {
      setBusy(false);
    }
  }, [apiFetch, can, session]);

  useEffect(() => {
    if (!loading && !session) router.replace("/auth");
    if (!session) return;
    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [load, loading, router, session]);

  async function submit(
    path: string,
    body: object,
    successMessage: string,
    form?: HTMLFormElement
  ) {
    const response = await apiFetch(path, {
      method: "POST",
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return false;
    }
    form?.reset();
    setMessage(successMessage);
    await load();
    return true;
  }

  async function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await submit(
      "/roles",
      {
        code: data.get("code"),
        name: data.get("name"),
        description: data.get("description") || undefined,
        permissionCodes: data
          .getAll("permissionCodes")
          .map((value) => String(value))
      },
      "Role baru berhasil dibuat.",
      form
    );
  }

  async function updateRole(
    roleId: string,
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const response = await apiFetch(`/roles/${roleId}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: data.get("name"),
        description: data.get("description") || "",
        isActive: data.get("isActive") === "true",
        permissionCodes: data
          .getAll("permissionCodes")
          .map((value) => String(value))
      })
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return false;
    }
    setMessage("Role berhasil diperbarui.");
    await load();
    return true;
  }

  async function deleteRole(roleId: string) {
    const response = await apiFetch(`/roles/${roleId}`, { method: "DELETE" });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return false;
    }
    setMessage("Role berhasil dihapus.");
    await load();
    return true;
  }

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await submit(
      "/invitations",
      {
        email: data.get("email"),
        fullName: data.get("fullName"),
        employeeNo: data.get("employeeNo") || undefined,
        department: data.get("department") || undefined,
        position: data.get("position") || undefined,
        roleIds: data.getAll("roleIds").map((value) => String(value))
      },
      "Undangan anggota berhasil dikirim.",
      form
    );
  }

  async function resendInvitation(invitationId: string) {
    const response = await apiFetch(`/invitations/${invitationId}/resend`, {
      method: "POST"
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return;
    }
    setMessage("Undangan baru dikirim. Tautan sebelumnya sudah dicabut.");
    await load();
  }

  async function revokeInvitation(invitationId: string) {
    const response = await apiFetch(`/invitations/${invitationId}`, {
      method: "DELETE"
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return;
    }
    setMessage("Undangan berhasil dicabut.");
    await load();
  }

  async function updateMember(
    membershipId: string,
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      employeeNo: data.get("employeeNo") || null,
      department: data.get("department") || null,
      position: data.get("position") || null
    };
    if (membershipId !== session?.membershipId) {
      body.status = data.get("status");
      if (can("role.manage")) {
        body.roleIds = data.getAll("roleIds").map((value) => String(value));
      }
    }

    const response = await apiFetch(`/memberships/${membershipId}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return false;
    }
    setMessage("Data anggota berhasil diperbarui.");
    await load();
    return true;
  }

  async function beginMfaSetup() {
    const response = await apiFetch("/auth/mfa/setup", { method: "POST" });
    if (!response.ok) return setMessage(await parseApiError(response));
    setMfaSetup((await response.json()) as MfaSetup);
  }

  async function confirmMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const response = await apiFetch("/auth/mfa/confirm", {
      method: "POST",
      body: JSON.stringify({ code: data.get("code") })
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return;
    }
    const result = (await response.json()) as {
      mfaEnabled: boolean;
      recoveryCodes: string[];
    };
    await refreshSession();
    setMfaEnabled(result.mfaEnabled);
    setRecoveryCodes(result.recoveryCodes);
    setRecoveryCodesRemaining(result.recoveryCodes.length);
    setMfaSetup(null);
    setMessage("MFA berhasil diaktifkan. Simpan recovery code sekarang.");
  }

  async function disableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const success = await submit(
      "/auth/mfa/disable",
      { code: data.get("code") },
      "MFA berhasil dinonaktifkan.",
      form
    );
    if (success) {
      setMfaEnabled(false);
      setRecoveryCodes([]);
      setRecoveryCodesRemaining(0);
      setTrustedDevices(0);
    }
  }

  async function regenerateRecoveryCodes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const response = await apiFetch("/auth/mfa/recovery-codes", {
      method: "POST",
      body: JSON.stringify({ code: data.get("code") })
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return;
    }
    const result = (await response.json()) as { recoveryCodes: string[] };
    form.reset();
    setRecoveryCodes(result.recoveryCodes);
    setRecoveryCodesRemaining(result.recoveryCodes.length);
    setMessage("Recovery code baru dibuat. Kode lama sudah tidak berlaku.");
  }

  async function revokeTrustedDevices() {
    const response = await apiFetch("/auth/trusted-devices/revoke", {
      method: "POST"
    });
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return;
    }
    setTrustedDevices(0);
    setMessage("Semua perangkat tepercaya telah dicabut.");
  }

  return {
    session,
    loading,
    tenant,
    members,
    invitations,
    roles,
    permissions,
    auditLogs,
    busy,
    message,
    mfaEnabled,
    mfaSetup,
    recoveryCodes,
    recoveryCodesRemaining,
    trustedDevices,
    can,
    clearMessage: () => setMessage(""),
    createRole,
    updateRole,
    deleteRole,
    createInvitation,
    resendInvitation,
    revokeInvitation,
    updateMember,
    beginMfaSetup,
    confirmMfa,
    disableMfa,
    regenerateRecoveryCodes,
    revokeTrustedDevices,
    logout: () => logout().then(() => router.replace("/"))
  };
}
