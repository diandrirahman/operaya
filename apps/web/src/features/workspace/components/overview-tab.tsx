import type { AuditLog, Membership, Role, Tenant } from "../types";
import { AuditList } from "./audit-list";

type Props = {
  tenant: Tenant | null;
  members: Membership[];
  roles: Role[];
  auditLogs: AuditLog[];
  canReadAudit: boolean;
  onOpenAudit: () => void;
};

export function OverviewTab({
  tenant,
  members,
  roles,
  auditLogs,
  canReadAudit,
  onOpenAudit
}: Props) {
  return (
    <>
      <section className="welcome-card">
        <div>
          <p className="eyebrow eyebrow-light">Selamat datang</p>
          <h2>Operasional perusahaan dimulai dari sini.</h2>
          <p>
            Fondasi identitas, organisasi, kontrol akses, dan audit sudah aktif
            untuk workspace Anda.
          </p>
        </div>
        <span className="welcome-mark">O</span>
      </section>
      <section className="metric-grid">
        <Metric
          detail="Dalam workspace"
          label="Anggota aktif"
          value={String(
            members.filter((member) => member.status === "ACTIVE").length
          )}
        />
        <Metric
          detail="Termasuk role sistem"
          label="Role tersedia"
          value={String(roles.length)}
        />
        <Metric
          detail="20 aktivitas terbaru"
          label="Aktivitas tercatat"
          value={String(auditLogs.length)}
        />
        <Metric
          detail="Token rotation & audit"
          label="Status keamanan"
          value="Aktif"
        />
      </section>
      <section className="panel-grid">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Organisasi</p>
              <h3>Profil workspace</h3>
            </div>
          </div>
          <dl className="detail-list">
            <div><dt>Nama</dt><dd>{tenant?.name}</dd></div>
            <div><dt>Legal</dt><dd>{tenant?.legalName || "Belum diatur"}</dd></div>
            <div><dt>Zona waktu</dt><dd>{tenant?.timezone}</dd></div>
            <div><dt>Locale</dt><dd>{tenant?.locale}</dd></div>
          </dl>
        </div>
        <div className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Aktivitas</p>
              <h3>Audit terbaru</h3>
            </div>
            {canReadAudit ? (
              <button className="text-button" onClick={onOpenAudit} type="button">
                Lihat semua
              </button>
            ) : null}
          </div>
          <AuditList logs={auditLogs.slice(0, 5)} />
        </div>
      </section>
    </>
  );
}

function Metric({
  label,
  value,
  detail
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article className="metric-card">
      <p>{label}</p>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}
