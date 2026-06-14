# Konteks Keputusan Project

Project baru ini lahir dari audit aplikasi SPPR berbasis CodeIgniter 3.

Nama produk baru yang dipilih adalah **Operaya**. Nama SPPR hanya dipakai saat
membahas aplikasi lama dan rencana migrasinya.

Keputusan yang disepakati:

- Aplikasi lama tetap berjalan dan tidak dimodifikasi oleh project baru.
- Frontend menggunakan Next.js dan TypeScript.
- Backend menggunakan NestJS dan TypeScript.
- PostgreSQL menjadi database utama; Redis menangani cache dan queue.
- Dokumen disimpan melalui S3-compatible storage.
- Sistem dibuat multi-company agar dapat digunakan perusahaan apa pun.
- Istilah khusus SPPR menjadi template bisnis, bukan fondasi yang hard-coded.
- Migrasi dilakukan bertahap, dimulai dari security dan fondasi organisasi.
- Performa harus diukur dari query, index, cache, dan load test, bukan asumsi
  bahwa penggantian bahasa otomatis membuat aplikasi cepat.

Lokasi source project: `D:\IEI\sppr-platform`.
