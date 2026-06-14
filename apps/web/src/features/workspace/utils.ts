import type { WorkspaceTab } from "./types";

export function initials(name: string) {
  return name
    .split(" ")
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

export function humanize(value: string) {
  return value
    .split(".")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function titleFor(tab: WorkspaceTab) {
  return {
    overview: "Ringkasan operasional",
    work: "Request & pekerjaan",
    members: "Anggota workspace",
    roles: "Role dan akses",
    audit: "Audit log",
    security: "Keamanan akun"
  }[tab];
}
