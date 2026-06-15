# Arsitektur Operaya

## Prinsip

1. Multi-tenant sejak awal. Setiap tabel bisnis wajib memiliki `tenantId`.
2. Otorisasi dilakukan di API berdasarkan permission, bukan hanya menu UI.
3. Audit log mencatat perubahan penting dan tidak dapat diedit pengguna.
4. File disimpan di object storage; database hanya menyimpan metadata.
5. Pekerjaan berat seperti PDF, Excel, email, dan notifikasi dijalankan worker.
6. Modul bisnis menggunakan fondasi generik dan template industri.

## Komponen

```text
Browser
  |
Next.js web
  |
NestJS REST API
  |--- PostgreSQL
  |--- Redis
  |--- S3 / MinIO
```

Pada tahap awal dipakai satu database dengan kolom `tenantId` dan index
gabungan. Enterprise tenant nantinya dapat dipindahkan ke database khusus tanpa
mengubah kontrak aplikasi.

## Struktur Repository

```text
apps/
  api/                   NestJS API
    prisma/              schema, migration, dan seed database
    src/modules/         modul domain per kapabilitas
    src/shared/          guard, decorator, filter, dan utilitas lintas modul
  web/                   Next.js App Router
    src/app/             route dan komposisi halaman
    src/components/      komponen global dan provider
    src/features/        fitur mandiri beserta UI, hook, dan tipenya
    src/lib/             client API dan utilitas umum
packages/
  contracts/             kontrak TypeScript bersama antaraplikasi
```

Route di `apps/web/src/app` dijaga tipis. Logika autentikasi berada di
`features/auth`, sedangkan pengelolaan tenant, anggota, role, audit, dan keamanan
workspace berada di `features/workspace`. Modul API dikelompokkan berdasarkan
domain agar penambahan fitur tidak menumpuk di controller atau service global.

## Modul

- Identity: login, MFA, SSO, session, reset password
- Organization: tenant, branch, department, position, membership
- Authorization: role, permission, policy
- Workflow: definition, step, approval, delegation, SLA
- Work Management: request, planning, task, progress, discussion
- Documents: attachment, version, classification, retention
- Notifications: transactional outbox, SLA breach, dan inbox notifikasi pengguna
- Reporting: dashboard, export, scheduled report
- Integration: API key, webhook, HRIS, email, chat platform
- Governance: audit, security event, data retention
