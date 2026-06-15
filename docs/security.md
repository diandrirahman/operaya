# Baseline Keamanan

- Password menggunakan Argon2id.
- Access token berumur pendek; refresh token dirotasi dan disimpan hashed.
- Cookie web memakai `HttpOnly`, `Secure`, dan `SameSite=Lax/Strict`.
- MFA wajib aktif sebelum aksi admin, manager, executor, approver, workflow,
  atau audit yang berprivilege dapat dijalankan.
- Semua query bisnis dibatasi `tenantId`.
- Permission diverifikasi pada setiap endpoint.
- Login, reset password, dan endpoint sensitif memakai rate limit.
- Upload memakai allowlist tipe/ukuran, random filename, malware scan, dan S3.
- Secrets hanya berasal dari environment atau secret manager.
- Audit log untuk login, perubahan role, approval, export, dan download dokumen.
- Security headers, HTTPS, backup terenkripsi, serta dependency scanning aktif.

## Implementasi Fase 1

- Password dan hash refresh token memakai Argon2id.
- Access token berlaku 15 menit dan memuat tenant, membership, serta permission.
- Access token juga terikat ke session aktif. Logout, reset password, suspensi
  membership, atau perubahan role langsung membuat access token lama tidak valid.
- Refresh token berlaku 30 hari, disimpan hanya dalam cookie `HttpOnly`, dan
  hash-nya disimpan pada tabel `Session`.
- Setiap refresh mencabut token lama. Pemakaian ulang token lama mencabut semua
  session dalam family yang sama.
- Endpoint login, onboarding, dan refresh memiliki rate limit khusus.
- Setup, konfirmasi, dan penonaktifan MFA serta upload attachment memiliki rate
  limit khusus.
- Guard global memverifikasi bearer token dan permission endpoint.
- Membership dan role selalu dicari bersama `tenantId` dari access token.
- Audit log tidak memiliki endpoint mutasi dan migration PostgreSQL menolak
  `UPDATE` atau `DELETE` pada tabel audit.
- Reset password menggunakan random token 256-bit, hanya menyimpan SHA-256 hash,
  berlaku 30 menit, satu kali pakai, dan mencabut seluruh session pengguna.
- MFA memakai TOTP standar authenticator. Secret disimpan terenkripsi AES-256-GCM
  dan login tidak membuat session sebelum challenge MFA berhasil. Timestep TOTP
  dikonsumsi secara atomik agar kode yang sama tidak dapat membuat dua session.
- Perangkat dapat dipercaya selama 30 hari melalui token acak pada cookie
  `HttpOnly`. Token disimpan hashed dan dicabut saat reset password, pemakaian
  recovery code, atau atas permintaan pengguna. Jika checkbox trust dipilih
  saat memakai recovery code, perangkat lama dicabut lalu perangkat saat ini
  didaftarkan sebagai penggantinya.
- Sistem membuat delapan recovery code saat MFA diaktifkan. Kode hanya
  ditampilkan saat dibuat, disimpan sebagai SHA-256 hash, dan masing-masing
  hanya dapat dipakai satu kali.
- Endpoint administrasi, approval, audit, dan mutasi pekerjaan mewajibkan session
  yang sudah melewati MFA. Konfigurasi MFA aktif tidak dapat ditimpa, dan akun
  berprivilege tidak dapat menonaktifkan MFA sebelum role istimewanya dilepas.
- Role tidak dapat diubah sendiri. Role sistem hanya dapat diberikan oleh owner,
  pemberi role tidak dapat memberikan permission yang tidak dimilikinya, dan
  tenant harus selalu memiliki sedikitnya satu owner aktif.
- Attachment diverifikasi berdasarkan ekstensi, MIME, dan signature file, lalu
  dipindai ClamAV sebelum disimpan. Kegagalan scanner menolak upload.
- Setiap respons API memiliki `x-request-id`; request penting dicatat sebagai
  structured access log.
- Saat production, aplikasi menolak secret contoh, secret access/refresh yang
  sama, dan `WEB_URL` non-HTTPS. Swagger hanya tersedia di non-production.

Perubahan role atau status membership mencabut session terkait, sehingga access
token lama langsung ditolak oleh guard session.
