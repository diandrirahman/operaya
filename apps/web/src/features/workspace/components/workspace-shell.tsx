import Link from "next/link";
import type { AuthResponse } from "@operaya/contracts";
import type { Tenant, WorkspaceTab } from "../types";
import { initials, titleFor } from "../utils";

const navItems: { id: WorkspaceTab; label: string; permission?: string }[] = [
  { id: "overview", label: "Ringkasan" },
  { id: "work", label: "Request & pekerjaan", permission: "work.read" },
  { id: "members", label: "Anggota", permission: "user.manage" },
  { id: "roles", label: "Role & akses", permission: "role.manage" },
  { id: "audit", label: "Audit log", permission: "audit.read" },
  { id: "security", label: "Keamanan" }
];

type Props = {
  session: AuthResponse;
  tenant: Tenant | null;
  tab: WorkspaceTab;
  message: string;
  can: (permission: string) => boolean;
  onTabChange: (tab: WorkspaceTab) => void;
  onClearMessage: () => void;
  onLogout: () => void;
  children: React.ReactNode;
};

export function WorkspaceShell({
  session,
  tenant,
  tab,
  message,
  can,
  onTabChange,
  onClearMessage,
  onLogout,
  children
}: Props) {
  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <Link className="brand brand-light" href="/">
          <span className="brand-mark">O</span>
          <span>Operaya</span>
        </Link>
        <div className="workspace-switcher">
          <span className="workspace-logo">{tenant?.name.charAt(0) ?? "O"}</span>
          <div>
            <strong>{tenant?.name ?? session.tenant.name}</strong>
            <small>{tenant?.slug ?? session.tenant.slug}</small>
          </div>
        </div>
        <nav className="side-nav">
          {navItems
            .filter((item) => !item.permission || can(item.permission))
            .map((item) => (
              <button
                className={tab === item.id ? "active" : ""}
                key={item.id}
                onClick={() => onTabChange(item.id)}
                type="button"
              >
                <span className="nav-dot" />
                {item.label}
              </button>
            ))}
        </nav>
        <div className="sidebar-user">
          <span className="avatar">{initials(session.user.fullName)}</span>
          <div>
            <strong>{session.user.fullName}</strong>
            <small>{session.user.email}</small>
          </div>
          <button aria-label="Keluar" onClick={onLogout} type="button">
            Keluar
          </button>
        </div>
      </aside>

      <section className="dashboard-content">
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">Workspace</p>
            <h1>{titleFor(tab)}</h1>
          </div>
          <div className="header-actions">
            <span className="live-indicator">System operational</span>
            <span className="avatar">{initials(session.user.fullName)}</span>
          </div>
        </header>
        {message ? (
          <button className="notice" onClick={onClearMessage} type="button">
            {message}
          </button>
        ) : null}
        {children}
      </section>
    </main>
  );
}
