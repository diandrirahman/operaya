"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { API_URL, parseApiError } from "@/lib/api";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password"));
    if (password !== data.get("confirmPassword")) {
      return setError("Konfirmasi kata sandi tidak cocok");
    }
    const response = await fetch(`${API_URL}/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password })
    });
    if (!response.ok) return setError(await parseApiError(response));
    setDone(true);
  }

  return (
    <main className="simple-auth-shell">
      <section className="simple-auth-card">
        <Link className="brand" href="/"><span className="brand-mark">O</span><span>Operaya</span></Link>
        <p className="eyebrow">Keamanan akun</p>
        <h1>Buat kata sandi baru</h1>
        {done ? (
          <><p className="success-message">Kata sandi berhasil diubah. Semua sesi lama telah dicabut.</p><Link className="button" href="/auth">Masuk kembali</Link></>
        ) : (
          <form onSubmit={submit}>
            <label>Kata sandi baru<input name="password" type="password" minLength={12} required /></label>
            <label>Konfirmasi kata sandi<input name="confirmPassword" type="password" minLength={12} required /></label>
            {error ? <p className="form-error">{error}</p> : null}
            <button className="button" disabled={!token} type="submit">Simpan kata sandi</button>
          </form>
        )}
      </section>
    </main>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><ResetForm /></Suspense>;
}
