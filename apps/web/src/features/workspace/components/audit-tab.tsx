import type { AuditLog } from "../types";
import { AuditList } from "./audit-list";

export function AuditTab({ logs }: { logs: AuditLog[] }) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Governance</p><h3>Jejak aktivitas workspace</h3></div>
        <span className="count-badge">{logs.length}</span>
      </div>
      <AuditList logs={logs} />
    </section>
  );
}
