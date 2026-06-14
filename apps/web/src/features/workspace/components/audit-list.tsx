import type { AuditLog } from "../types";
import { humanize } from "../utils";

export function AuditList({ logs }: { logs: AuditLog[] }) {
  if (!logs.length) {
    return <p className="empty-state">Belum ada aktivitas tercatat.</p>;
  }

  return (
    <div className="audit-list">
      {logs.map((log) => (
        <div className="audit-row" key={log.id}>
          <span className="audit-icon">OK</span>
          <div>
            <strong>{humanize(log.action)}</strong>
            <small>
              {log.actor?.fullName ?? "System"} |{" "}
              {new Intl.DateTimeFormat("id-ID", {
                dateStyle: "medium",
                timeStyle: "short"
              }).format(new Date(log.createdAt))}
            </small>
          </div>
          <span>{log.entityType}</span>
        </div>
      ))}
    </div>
  );
}
