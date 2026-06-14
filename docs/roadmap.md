# Roadmap

## Fase 1 - Foundation

- [x] Monorepo, database, Redis, object storage
- [x] Login, refresh token rotation, dan logout
- [x] Tenant onboarding, membership, RBAC, dan audit log
- [x] UI onboarding, login, dashboard organisasi, role, membership, dan audit
- [x] Reset password melalui email
- [x] MFA TOTP untuk akun berprivilege
- [x] CI dan observability dasar
- [ ] Deployment development/public

## Fase 2 - Core Workflow

- [x] Workflow builder sederhana
- [x] Request, assignment, approval, dan rejection
- [x] Planning dasar, task, progress, dan komentar
- [x] Delegation dan attachment MinIO
- [x] Nomor request otomatis per tenant
- [x] Konfigurasi SLA per tenant dan notifikasi keterlambatan

## Fase 3 - Reporting

- Dashboard operasional dan manajemen
- Export Excel/PDF melalui queue
- Scheduled report dan notifikasi

## Fase 4 - Enterprise

- MFA, SSO OIDC/SAML, SCIM
- API key, webhook, dan integrasi HRIS
- Retention policy, legal hold, dan tenant-specific database

## Fase 5 - Migrasi SPPR Lama

- Pemetaan master dan user
- Import data SPPR, planning, progress, report, dan audit
- Rekonsiliasi jumlah data serta file
- Parallel run sebelum cutover
