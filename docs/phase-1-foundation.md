# Fase 1 - Identity dan Organization

## Menyiapkan Database

```bash
copy .env.example .env
docker compose up -d
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
```

Seed selalu membuat katalog permission. Tenant demo hanya dibuat jika
`SEED_ADMIN_EMAIL` dan `SEED_ADMIN_PASSWORD` diisi. Password seed minimal 12
karakter.

## Alur Autentikasi

1. `POST /api/auth/onboard` membuat tenant, owner, role owner, membership, audit
   log, dan session.
2. `POST /api/auth/login` memerlukan `tenantSlug`, email, dan password.
3. Respons mengandung access token 15 menit. Refresh token 30 hari berada pada
   cookie `operaya_refresh` dengan `HttpOnly`, `SameSite=Lax`, dan `Secure` di
   production.
4. `POST /api/auth/refresh` merotasi refresh token. Reuse token lama mencabut
   seluruh session family.
5. `POST /api/auth/logout` mencabut session dan menghapus cookie.

UI web tersedia pada `/auth` untuk login/onboarding dan `/dashboard` untuk
ringkasan tenant, membership, role, permission, dan audit log. Access token
disimpan hanya dalam memory browser; reload memulihkan sesi melalui refresh
cookie `HttpOnly`.

Setelah MFA aktif, pengguna dapat mempercayai perangkat selama 30 hari. QR hanya
muncul saat setup awal. Jika authenticator tidak tersedia, pengguna dapat
memakai salah satu recovery code sekali pakai atau membuat ulang seluruh kode
dari menu Keamanan.

## Reset Password dan Email Development

`POST /api/auth/forgot-password` selalu memberi respons generik. Jika pengguna
ada, Operaya mengirim tautan satu kali yang berlaku 30 menit. `POST
/api/auth/reset-password` mengganti hash password dan mencabut seluruh session.

Saat development, email ditangkap Mailpit:

```text
http://localhost:8025
```

## MFA

Pengguna yang sudah login dapat membuka menu **Keamanan**, memindai QR dengan
authenticator app, lalu mengonfirmasi kode enam digit. Login berikutnya
menghasilkan challenge lima menit dan session baru dibuat hanya setelah kode
TOTP valid.

## Observability dan CI

- `GET /api/health` memeriksa API dan PostgreSQL.
- `GET /api/health/ready` memeriksa PostgreSQL, Redis, dan MinIO.
- API mengembalikan `x-request-id` dan menulis structured access log.
- `.github/workflows/ci.yml` menjalankan Prisma validation/migration, test,
  lint, dan build pada push serta pull request.

Contoh onboarding:

```bash
curl -i http://localhost:3001/api/auth/onboard \
  -H "Content-Type: application/json" \
  -d "{\"slug\":\"acme\",\"name\":\"Acme\",\"ownerName\":\"Owner Acme\",\"ownerEmail\":\"owner@acme.test\",\"password\":\"correct-horse-battery\"}"
```

Request endpoint terproteksi memakai:

```text
Authorization: Bearer <accessToken>
```

## Permission

| Permission | Penggunaan |
| --- | --- |
| `tenant.manage` | Mengubah profil tenant |
| `user.manage` | Membaca dan mengubah membership |
| `role.manage` | Membaca permission dan membuat role |
| `audit.read` | Membaca audit log tenant |
| `work.read` / `work.create` | Membaca request terkait dan membuat request |
| `work.manage` | Assignment dan pengelolaan request lintas pengguna |
| `work.execute` | Pelaksanaan pekerjaan, task, dan delegation |
| `work.approve` | Persetujuan atau penolakan request |
| `workflow.manage` | Pengelolaan template workflow |

Role owner hasil onboarding menerima seluruh permission yang tersedia. Role
tambahan dibuat melalui `POST /api/roles`, lalu dipasang pada membership melalui
`PATCH /api/memberships/:id`.

## Isolasi Tenant

Client tidak mengirim `tenantId` pada endpoint organisasi. API mengambil
`tenantId` dan `membershipId` dari access token yang ditandatangani. Semua query
membership, role, tenant, dan audit menambahkan filter tenant tersebut.

## Audit

Fase ini mencatat onboarding tenant, login sukses, logout, perubahan tenant,
pembuatan/perubahan membership, dan pembuatan role. Audit menyimpan actor,
tenant, entity, snapshot sebelum/sesudah, IP, user-agent, dan waktu.

## Verifikasi

```bash
npm test
npm run lint
npm run build
npm run db:generate
```

Test unit mencakup guard permission, rotasi session, workflow, invitation,
outbox, dan race condition penting. Integration/E2E PostgreSQL dapat dijalankan
secara lokal melalui `npm run test:integration`; script memakai database Docker
test terisolasi, menjalankan migration dari nol, lalu membersihkannya.
