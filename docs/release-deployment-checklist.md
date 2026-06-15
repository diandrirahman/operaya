# Release dan Deployment Checklist

Checklist ini berlaku untuk internal pilot dan deployment setelahnya.

## Sebelum Deployment

- Pastikan backup PostgreSQL terbaru tersedia dan restore procedure pernah diuji.
- Pastikan `.env` deployment berasal dari secret manager dan tidak memakai
  placeholder development.
- Jalankan release gate:

```bash
npm ci
npm audit --omit=dev --audit-level=high
npm run db:generate
npx prisma validate --schema apps/api/prisma/schema.prisma
npm run db:verify:development
npm test
npm run test:integration
npm run lint
npm run build
git diff --check
```

- Untuk verifikasi service lokal nyata, jalankan:

```bash
npm run test:smoke:infrastructure
```

Smoke test memakai PostgreSQL test terisolasi dan service lokal Mailpit, MinIO,
ClamAV, serta Redis. Database development tidak di-reset.

`npm run db:verify:development` hanya membaca migration ledger, schema, dan
jumlah record utama pada database development. Script menolak database test
atau production dan tidak menjalankan migration maupun mutasi data.

## Urutan Deployment

1. Hentikan rollout API versi baru atau tahan traffic ke instance baru.
2. Jalankan migration sebelum API versi baru aktif:

```bash
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
npx prisma migrate status --schema apps/api/prisma/schema.prisma
```

3. Pastikan status menyatakan database schema up to date.
4. Aktifkan API versi baru.
5. Aktifkan web versi baru setelah API sehat.

Jangan gunakan `prisma migrate reset` atau `prisma migrate dev` pada database
deployment.

## Health Check

Setelah API aktif:

```bash
curl --fail http://localhost:3001/api/health
curl --fail http://localhost:3001/api/health/ready
```

- `/api/health` harus melaporkan API dan PostgreSQL sehat.
- `/api/health/ready` harus melaporkan PostgreSQL, Redis, dan object storage
  siap.
- Periksa log API untuk error migration, outbox, SMTP, ClamAV, atau S3.
- Verifikasi satu login, satu request lifecycle, dan satu proses outbox sebelum
  memperluas traffic pilot.

## Rollback Aman

- Hentikan rollout dan alihkan traffic ke versi API sebelumnya.
- Jangan menghapus migration yang sudah tercatat dan jangan menjalankan reset.
- Migration `20260615100000_mfa_replay_and_release_hardening` bersifat additive
  dengan kolom nullable, sehingga versi API sebelumnya tetap kompatibel.
- Jika migration gagal sebelum selesai, pertahankan API lama, perbaiki migration
  dengan pendekatan fix-forward, lalu jalankan `prisma migrate deploy` kembali.
- Restore backup database hanya bila ada korupsi data atau migration
  non-additive yang tidak dapat diperbaiki, melalui maintenance window dan
  persetujuan operator. Verifikasi jumlah data dan migration status setelah
  restore.

## Accepted Risk Sementara

`npm audit` melaporkan dua temuan Moderate dari satu advisory PostCSS
`GHSA-qx2v-qp2m-jg93` melalui Next.js. Next.js stable terbaru `16.2.9` masih
mengunci PostCSS `8.4.31`; versi patched baru tersedia pada jalur prerelease
`16.3.0-canary`. Override npm tidak mengganti dependency exact tersebut, dan
lockfile manual atau framework canary tidak diterima untuk internal pilot.

Mitigasi:

- gate CI tetap gagal untuk vulnerability High/Critical;
- aplikasi tidak menerima atau menghasilkan stylesheet dari input pengguna;
- PostCSS dipakai oleh toolchain build, bukan untuk memproses CSS pengguna saat
  runtime;
- security headers tetap aktif;
- setiap upgrade Next.js wajib memeriksa ulang `npm ls postcss` dan
  `npm audit --omit=dev`.
