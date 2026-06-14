# Fase 2 - Core Workflow

## Vertical Slice Pertama

Iterasi pertama Fase 2 menyediakan alur request operasional:

1. Pengguna membuat request dalam status `DRAFT`.
2. Pembuat mengajukan request menjadi `SUBMITTED`.
3. Pengelola menetapkan penanggung jawab dan request masuk `IN_REVIEW`.
4. Approver menyetujui atau menolak request.
5. Request yang disetujui dikerjakan melalui task dan progres.
6. Penanggung jawab menyelesaikan request menjadi `COMPLETED`.

Setiap request memiliki nomor otomatis per tenant dan tahun, misalnya
`REQ-2026-00001`. Seluruh perubahan status, task, dan komentar disimpan dalam
activity timeline dan audit log.

Template boleh belum dipilih ketika draft dibuat. Jika pengguna memilih
`tanpa template`, API otomatis memakai template aktif `Request Umum` ketika
submit. Template yang dipilih atau template default beserta versinya disalin
sebagai snapshot ke request dan SLA mulai dihitung. Template terdiri dari tepat
empat tahap: pengajuan, review, persetujuan, dan pelaksanaan.

Pemisahan tugas diterapkan oleh API:

- pembuat request tidak dapat menjadi pelaksana atau approver;
- pelaksana tidak dapat menyetujui request yang ditugaskan kepadanya;
- hanya pelaksana yang dapat membuat task atau mendelegasikan request;
- hanya assignee task yang dapat mengubah progres task;
- request tidak dapat diselesaikan selama masih ada task terbuka.

## Endpoint

- `GET/POST /api/work-items`
- `GET/PATCH /api/work-items/:id`
- `POST /api/work-items/:id/submit`
- `POST /api/work-items/:id/assign`
- `POST /api/work-items/:id/approve`
- `POST /api/work-items/:id/reject`
- `POST /api/work-items/:id/reopen`
- `POST /api/work-items/:id/start`
- `POST /api/work-items/:id/complete`
- `POST /api/work-items/:id/tasks`
- `PATCH /api/work-items/:id/tasks/:taskId`
- `POST /api/work-items/:id/comments`

## Permission

| Permission | Penggunaan |
| --- | --- |
| `work.read` | Melihat request, detail, task, komentar, dan assignee |
| `work.create` | Membuat dan mengajukan request sendiri |
| `work.manage` | Assignment dan pengelolaan request |
| `work.execute` | Task, delegation, dan progres pekerjaan |
| `work.approve` | Menyetujui atau menolak request |
| `workflow.manage` | Membuat template workflow |

Semua query dibatasi dengan `tenantId` dari access token. ID tenant tidak
diterima dari payload client.

## Workflow Lanjutan

Fase 2 juga menyediakan template workflow per tenant, SLA dalam jam, delegation
dengan histori, attachment melalui MinIO/S3, serta notifikasi in-app saat SLA
terlewati. Scheduler memeriksa request overdue setiap menit dan hanya membuat
satu notifikasi breach per request.

Upload attachment dibatasi maksimal 10 MB dan hanya menerima PDF, PNG, JPEG,
DOCX, atau XLSX yang lolos pemeriksaan signature serta ClamAV. File diambil
melalui endpoint API terproteksi dan setiap download dicatat pada audit log.
