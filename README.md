# Operaya

Operaya adalah platform multi-tenant untuk mengelola proses, pekerjaan,
persetujuan, SLA, dokumen, dan tata kelola organisasi. Domain intinya dibuat
generik agar dapat dipakai oleh perusahaan dan industri yang berbeda.

## Requirement

- Node.js 22 atau lebih baru
- npm
- Docker dengan Docker Compose
- Port lokal `3000`, `3001`, `5432`, `6379`, `8025`, `9000`, `9001`, dan
  `3310` tersedia

Docker Compose menyediakan PostgreSQL, Redis, MinIO, Mailpit, dan ClamAV.

## Setup Lokal

1. Salin template environment.
2. Ganti semua nilai yang diawali `replace-with-` dengan nilai lokal yang unik.
   Nilai `POSTGRES_PASSWORD` harus sama dengan password di `DATABASE_URL`, dan
   kredensial `S3_*` dipakai juga oleh MinIO.
3. Jalankan service, install dependency, generate Prisma Client, migration, dan
   seed.

```powershell
Copy-Item .env.example .env
docker compose up -d
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
```

Jalankan API dan web pada terminal terpisah:

```bash
npm run dev:api
npm run dev:web
```

- Web: `http://localhost:3000`
- API: `http://localhost:3001/api`
- Swagger non-production: `http://localhost:3001/docs`
- Mailpit: `http://localhost:8025`

## Konfigurasi Environment

`.env.example` hanya berisi nama konfigurasi dan placeholder aman. Jangan
commit `.env`, token, password, private key, URL database production, atau
credential cloud.

Konfigurasi utama:

| Kelompok | Variable |
| --- | --- |
| Runtime | `NODE_ENV`, `WEB_URL`, `API_PORT`, `NEXT_PUBLIC_API_URL` |
| Database | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL` |
| Security | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MFA_ENCRYPTION_KEY` |
| Infrastructure | `REDIS_URL`, `S3_*`, `CLAMAV_*`, `SMTP_*` |
| Seed opsional | `SEED_TENANT_*`, `SEED_ADMIN_*` |

Secret JWT dan MFA minimal 32 karakter dan harus berbeda. Seed tenant demo hanya
dibuat jika `SEED_ADMIN_EMAIL` dan `SEED_ADMIN_PASSWORD` diaktifkan.

## Database dan Prisma

Validasi schema:

```bash
npx prisma validate --schema apps/api/prisma/schema.prisma
```

Generate Prisma Client dan jalankan migration development:

```bash
npm run db:generate
npm run db:migrate
```

Periksa status migration:

```bash
npx prisma migrate status --schema apps/api/prisma/schema.prisma
```

Untuk deployment gunakan `prisma migrate deploy`, bukan `migrate dev`.

## Verification

Unit test:

```bash
npm test
```

Integration/E2E test memakai database PostgreSQL terisolasi bernama
`operaya_test`. Script lokal menyalakan service test, menjalankan migration dan
test secara serial, lalu menghapus container beserta volume test.

```bash
npm run test:integration
```

Lint dan build:

```bash
npm run lint
npm run build
```

CI menjalankan install bersih, dependency audit untuk temuan High/Critical,
Prisma Client generation, Prisma validation, migration deploy, unit test,
integration test, lint, dan build.

## Arsitektur

Repository ini menggunakan npm workspaces:

```text
apps/web                 Next.js App Router dan React
apps/api                 NestJS REST API dan Prisma
apps/api/prisma          Schema, migration, dan seed PostgreSQL
packages/contracts       Kontrak TypeScript bersama
docs                     Arsitektur, keamanan, fase, dan roadmap
```

Web memanggil API NestJS. API menyimpan data tenant di PostgreSQL, memakai Redis
untuk kebutuhan runtime, MinIO/S3 untuk attachment, dan ClamAV untuk pemeriksaan
malware. Otorisasi dan isolasi tenant diterapkan di API.

## Status Fitur

Tersedia:

- onboarding tenant, login, refresh rotation, logout, dan reset password
- MFA TOTP, recovery code, trusted device, dan pencabutan session
- membership, invitation, role, permission, dan audit log
- workflow template, request, assignment, approval, task, komentar, delegation,
  attachment, SLA, dan notifikasi
- health check, request ID, structured logging, Swagger non-production, dan CI

Reporting lanjutan, integrasi enterprise, dan migrasi data SPPR lama masih dalam
roadmap. Detail tersedia di [docs/roadmap.md](docs/roadmap.md).

## Keamanan Repository Publik

- `.env` dan seluruh variasi environment lokal di-ignore; hanya
  `.env.example` yang boleh masuk Git.
- Artifact, upload, log, PID, dump database, build output, coverage, cache,
  video, private key, dan credential file tidak boleh di-commit.
- Nilai pada Docker/CI adalah placeholder atau credential test terisolasi,
  bukan credential production.
- Jalankan secret scan dan pemeriksaan file besar sebelum setiap release.
- Jangan memasukkan data pelanggan, export database, rekaman demo, atau dokumen
  internal ke repository.
- Jika secret pernah masuk Git, lakukan rotasi secret; menghapus file dari commit
  terbaru saja tidak cukup.

Baseline keamanan dijelaskan di [docs/security.md](docs/security.md), sedangkan
detail arsitektur ada di [docs/architecture.md](docs/architecture.md). Urutan
release, health check, rollback, dan accepted risk tersedia di
[docs/release-deployment-checklist.md](docs/release-deployment-checklist.md).

## License

Jenis license project belum ditentukan. Tidak ada file license yang diterbitkan
sampai pemilik project membuat keputusan eksplisit.
