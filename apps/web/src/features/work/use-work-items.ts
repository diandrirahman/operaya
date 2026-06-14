"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { parseApiError } from "@/lib/api";
import type {
  WorkflowTemplate,
  WorkItem,
  WorkMember,
  WorkNotification,
} from "./types";

export function useWorkItems() {
  const { session, apiFetch } = useAuth();
  const [items, setItems] = useState<WorkItem[]>([]);
  const [assignees, setAssignees] = useState<WorkMember[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [notifications, setNotifications] = useState<WorkNotification[]>([]);
  const [selected, setSelected] = useState<WorkItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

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
          "audit.read",
        ].includes(permission)
      ) {
        return session.mfaVerified;
      }
      return true;
    },
    [session],
  );

  const load = useCallback(async () => {
    if (!session || !can("work.read")) return;
    setLoading(true);
    try {
      const [
        itemsResponse,
        assigneesResponse,
        templatesResponse,
        notificationResponse,
      ] = await Promise.all([
        apiFetch("/work-items"),
        apiFetch("/work-items/assignees"),
        apiFetch("/workflow-templates"),
        apiFetch("/notifications"),
      ]);
      if (!itemsResponse.ok)
        throw new Error(await parseApiError(itemsResponse));
      setItems((await itemsResponse.json()) as WorkItem[]);
      if (assigneesResponse.ok) {
        setAssignees((await assigneesResponse.json()) as WorkMember[]);
      }
      if (templatesResponse.ok) {
        setTemplates((await templatesResponse.json()) as WorkflowTemplate[]);
      }
      if (notificationResponse.ok) {
        setNotifications(
          (await notificationResponse.json()) as WorkNotification[],
        );
      }
    } catch (caught) {
      setMessage(
        caught instanceof Error ? caught.message : "Gagal memuat request",
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch, can, session]);

  useEffect(() => {
    if (!session || !can("work.read")) return;
    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [can, load, session]);

  async function open(itemId: string) {
    setLoading(true);
    try {
      const response = await apiFetch(`/work-items/${itemId}`);
      if (!response.ok) throw new Error(await parseApiError(response));
      setSelected((await response.json()) as WorkItem);
    } catch (caught) {
      setMessage(
        caught instanceof Error ? caught.message : "Gagal membuka request",
      );
    } finally {
      setLoading(false);
    }
  }

  async function mutate(
    path: string,
    options: RequestInit,
    successMessage: string,
  ) {
    const response = await apiFetch(path, options);
    if (!response.ok) {
      setMessage(await parseApiError(response));
      return false;
    }
    const result = (await response.json()) as WorkItem;
    setMessage(successMessage);
    await load();
    if (selected) await open(selected.id);
    else if (result.id) await open(result.id);
    return true;
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const success = await mutate(
      "/work-items",
      {
        method: "POST",
        body: JSON.stringify({
          title: data.get("title"),
          templateId: data.get("templateId") || undefined,
          description: data.get("description") || undefined,
          priority: data.get("priority"),
          dueAt: data.get("dueAt")
            ? new Date(String(data.get("dueAt"))).toISOString()
            : undefined,
        }),
      },
      "Request baru berhasil dibuat.",
    );
    if (success) form.reset();
  }

  async function command(
    commandName: string,
    body: object = {},
    successMessage = "Status request berhasil diperbarui.",
  ) {
    if (!selected) return;
    await mutate(
      `/work-items/${selected.id}/${commandName}`,
      { method: "POST", body: JSON.stringify(body) },
      successMessage,
    );
  }

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await command(
      "assign",
      { membershipId: data.get("membershipId") },
      "Penanggung jawab berhasil ditetapkan.",
    );
  }

  async function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await command("reject", { note: data.get("note") }, "Request ditolak.");
    form.reset();
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const success = await mutate(
      `/work-items/${selected.id}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: data.get("title"),
          assignedToId: data.get("assignedToId") || undefined,
          dueAt: data.get("dueAt")
            ? new Date(String(data.get("dueAt"))).toISOString()
            : undefined,
        }),
      },
      "Task berhasil ditambahkan.",
    );
    if (success) form.reset();
  }

  async function updateTask(taskId: string, status: string) {
    if (!selected) return;
    await mutate(
      `/work-items/${selected.id}/tasks/${taskId}`,
      { method: "PATCH", body: JSON.stringify({ status }) },
      "Status task diperbarui.",
    );
  }

  async function comment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const success = await mutate(
      `/work-items/${selected.id}/comments`,
      { method: "POST", body: JSON.stringify({ body: data.get("body") }) },
      "Komentar ditambahkan.",
    );
    if (success) form.reset();
  }

  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const response = await apiFetch("/workflow-templates", {
      method: "POST",
      body: JSON.stringify({
        code: data.get("code"),
        name: data.get("name"),
        description: data.get("description") || undefined,
        slaHours: Number(data.get("slaHours")),
        steps: String(data.get("steps"))
          .split("\n")
          .map((step) => step.trim())
          .filter(Boolean),
      }),
    });
    if (!response.ok) return setMessage(await parseApiError(response));
    form.reset();
    setMessage("Template workflow berhasil dibuat.");
    await load();
  }

  async function updateDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const data = new FormData(event.currentTarget);
    const templateId = data.get("templateId");
    const dueAt = data.get("dueAt");
    await mutate(
      `/work-items/${selected.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          title: data.get("title"),
          description: data.get("description") || "",
          priority: data.get("priority"),
          dueAt: dueAt ? new Date(String(dueAt)).toISOString() : null,
          templateId: templateId || null,
        }),
      },
      "Draft revisi berhasil disimpan.",
    );
  }

  async function delegate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await command(
      "delegate",
      {
        membershipId: data.get("membershipId"),
        reason: data.get("reason") || undefined,
      },
      "Pekerjaan berhasil didelegasikan.",
    );
    form.reset();
  }

  async function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const response = await apiFetch(`/work-items/${selected.id}/attachments`, {
      method: "POST",
      body: data,
    });
    if (!response.ok) return setMessage(await parseApiError(response));
    form.reset();
    setMessage("Attachment berhasil diunggah.");
    await open(selected.id);
  }

  async function download(attachmentId: string, fileName: string) {
    if (!selected) return;
    const response = await apiFetch(
      `/work-items/${selected.id}/attachments/${attachmentId}`,
    );
    if (!response.ok) return setMessage(await parseApiError(response));
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  return {
    items,
    assignees,
    templates,
    notifications,
    selected,
    loading,
    message,
    can,
    clearMessage: () => setMessage(""),
    open,
    close: () => setSelected(null),
    create,
    command,
    assign,
    reject,
    createTask,
    updateTask,
    comment,
    createTemplate,
    updateDraft,
    delegate,
    attach,
    download,
  };
}
