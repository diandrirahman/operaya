import Link from "next/link";

const capabilities = [
  {
    number: "01",
    title: "Proses yang tertata",
    copy: "Satukan pengajuan, persetujuan, penugasan, dan tindak lanjut dalam alur yang jelas."
  },
  {
    number: "02",
    title: "Kontrol akses",
    copy: "Kelola organisasi, anggota, peran, dan permission untuk setiap perusahaan."
  },
  {
    number: "03",
    title: "Jejak yang utuh",
    copy: "Setiap aktivitas penting tercatat sebagai audit trail yang tidak dapat dimanipulasi."
  }
];

export default function Home() {
  return (
    <main className="landing-shell">
      <nav className="site-nav">
        <Link className="brand" href="/">
          <span className="brand-mark">O</span>
          <span>Operaya</span>
        </Link>
        <div className="nav-actions">
          <Link className="text-link" href="/auth">
            Masuk
          </Link>
          <Link className="button button-small" href="/auth?mode=onboard">
            Mulai sekarang
          </Link>
        </div>
      </nav>

      <section className="hero">
        <div>
          <p className="eyebrow">Workflows that move business forward</p>
          <h1>Kerja lebih tertata. Keputusan lebih cepat.</h1>
          <p className="lead">
            Operaya menyatukan proses, pekerjaan, persetujuan, dan kontrol
            operasional perusahaan dalam satu platform.
          </p>
          <div className="actions">
            <Link className="button" href="/auth?mode=onboard">
              Buat workspace
            </Link>
            <a className="button button-ghost" href="#capabilities">
              Pelajari platform
            </a>
          </div>
        </div>
        <div className="hero-visual" aria-label="Operaya workflow preview">
          <div className="visual-header">
            <span>Operational request</span>
            <span className="status-pill">In review</span>
          </div>
          <div className="workflow-line">
            <span className="node complete">1</span>
            <span className="line complete" />
            <span className="node active">2</span>
            <span className="line" />
            <span className="node">3</span>
          </div>
          <div className="workflow-labels">
            <span>Diajukan</span>
            <span>Ditinjau</span>
            <span>Disetujui</span>
          </div>
          <div className="visual-card">
            <span className="avatar">AR</span>
            <div>
              <strong>Review anggaran operasional</strong>
              <p>Menunggu keputusan Finance Manager</p>
            </div>
          </div>
        </div>
      </section>

      <section className="trust-row">
        <span>Multi-tenant</span>
        <span>Role-based access</span>
        <span>Immutable audit</span>
        <span>Secure sessions</span>
      </section>

      <section className="capabilities" id="capabilities">
        <div className="section-heading">
          <p className="eyebrow">Fondasi operasional</p>
          <h2>Satu tempat untuk menjalankan pekerjaan penting.</h2>
        </div>
        <div className="capability-grid">
          {capabilities.map((capability) => (
            <article key={capability.number} className="capability-card">
              <span>{capability.number}</span>
              <h3>{capability.title}</h3>
              <p>{capability.copy}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
