"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { API_URL, parseApiError } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const response = await fetch(`${API_URL}/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: data.get("email") })
    });
    if (!response.ok) return setError(await parseApiError(response));
    setMessage("Jika email terdaftar, tautan reset telah dikirim.");
  }

  return (
    <main className="simple-auth-shell">
      <section className="simple-auth-card">
        <Link className="brand" href="/"><span className="brand-mark">O</span><span>Operaya</span></Link>
        <p className="eyebrow">Pemulihan akun</p>
        <h1>Lupa kata sandi?</h1>
        <p className="muted">Masukkan email Anda. Tautan reset berlaku selama 30 menit.</p>
        <form onSubmit={submit}>
          <label>Email<input name="email" type="email" required /></label>
          {message ? <p className="success-message">{message}</p> : null}
          {error ? <p className="form-error">{error}</p> : null}
          <button className="button" type="submit">Kirim tautan reset</button>
        </form>
        <Link className="forgot-link" href="/auth">Kembali ke login</Link>
      </section>
    </main>
  );
}
