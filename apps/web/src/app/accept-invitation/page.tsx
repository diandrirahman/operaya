"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { API_URL, parseApiError } from "@/lib/api";

type InvitationPreview =
  | {
      valid: true;
      tenant: { slug: string; name: string };
      fullName: string;
      maskedEmail: string;
      roles: string[];
      expiresAt: string;
    }
  | { valid: false };

function AcceptInvitationForm() {
  const token = useSearchParams().get("token") ?? "";
  const [preview, setPreview] = useState<InvitationPreview | null>(
    token ? null : { valid: false }
  );
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      return;
    }
    void fetch(
      `${API_URL}/invitations/inspect?token=${encodeURIComponent(token)}`
    )
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as InvitationPreview)
          : ({ valid: false } as const)
      )
      .then(setPreview)
      .catch(() => setPreview({ valid: false }));
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview?.valid) return;
    setError("");
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password"));
    if (password !== data.get("confirmPassword")) {
      setError("Konfirmasi kata sandi tidak cocok");
      return;
    }
    const response = await fetch(`${API_URL}/invitations/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token,
        email: data.get("email"),
        tenantSlug: preview.tenant.slug,
        password
      })
    });
    if (!response.ok) {
      setError(await parseApiError(response));
      return;
    }
    setDone(true);
  }

  return (
    <main className="simple-auth-shell">
      <section className="simple-auth-card">
        <Link className="brand" href="/">
          <span className="brand-mark">O</span>
          <span>Operaya</span>
        </Link>
        {!preview ? <p className="muted">Memeriksa undangan...</p> : null}
        {preview && !preview.valid ? (
          <>
            <p className="eyebrow">Undangan tidak tersedia</p>
            <h1>Tautan tidak valid</h1>
            <p className="muted">
              Undangan mungkin sudah kedaluwarsa, dicabut, atau pernah
              digunakan.
            </p>
          </>
        ) : null}
        {preview?.valid && done ? (
          <>
            <p className="eyebrow">Undangan diterima</p>
            <h1>Selamat bergabung</h1>
            <p className="success-message">
              Keanggotaan Anda di {preview.tenant.name} sudah aktif.
            </p>
            <Link className="button" href="/auth">
              Masuk ke Operaya
            </Link>
          </>
        ) : null}
        {preview?.valid && !done ? (
          <>
            <p className="eyebrow">Undangan workspace</p>
            <h1>Bergabung ke {preview.tenant.name}</h1>
            <p className="muted">
              Undangan untuk {preview.fullName} ({preview.maskedEmail}).
              Masukkan email tujuan undangan dan kata sandi Anda.
            </p>
            <form onSubmit={submit}>
              <label>
                Email
                <input name="email" type="email" required />
              </label>
              <label>
                Kata sandi
                <input
                  autoComplete="new-password"
                  minLength={12}
                  name="password"
                  type="password"
                  required
                />
              </label>
              <label>
                Konfirmasi kata sandi
                <input
                  autoComplete="new-password"
                  minLength={12}
                  name="confirmPassword"
                  type="password"
                  required
                />
              </label>
              <p className="field-note">
                Untuk akun yang sudah ada, kata sandi akun tetap tidak berubah.
              </p>
              {error ? <p className="form-error">{error}</p> : null}
              <button className="button" type="submit">
                Terima undangan
              </button>
            </form>
          </>
        ) : null}
      </section>
    </main>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense>
      <AcceptInvitationForm />
    </Suspense>
  );
}
