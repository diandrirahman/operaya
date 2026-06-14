"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "./components/login-form";
import { MfaForm } from "./components/mfa-form";
import { OnboardForm } from "./components/onboard-form";
import type { AuthMode } from "./types";

export function AuthScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login, onboard, verifyMfa, session, loading } = useAuth();
  const [mode, setMode] = useState<AuthMode>(
    searchParams.get("mode") === "onboard" ? "onboard" : "login"
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [challengeToken, setChallengeToken] = useState("");

  useEffect(() => {
    if (!loading && session) router.replace("/dashboard");
  }, [loading, router, session]);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError("");
  }

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);

    try {
      if (mode === "login") {
        const result = await login({
          tenantSlug: String(form.get("tenantSlug")),
          email: String(form.get("email")),
          password: String(form.get("password"))
        });
        if (result.challengeToken) {
          setChallengeToken(result.challengeToken);
          return;
        }
      } else {
        await onboard({
          slug: String(form.get("slug")),
          name: String(form.get("name")),
          legalName: String(form.get("legalName") || "") || undefined,
          ownerName: String(form.get("ownerName")),
          ownerEmail: String(form.get("ownerEmail")),
          password: String(form.get("password"))
        });
      }
      router.replace("/dashboard");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Terjadi kesalahan");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await verifyMfa(
        challengeToken,
        String(form.get("code")),
        form.get("trustDevice") === "on"
      );
      router.replace("/dashboard");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Kode tidak valid");
    } finally {
      setSubmitting(false);
    }
  }

  const heading = challengeToken
    ? ["Verifikasi keamanan", "Masukkan kode authenticator"]
    : mode === "login"
      ? ["Selamat datang kembali", "Masuk ke workspace Anda"]
      : ["Mulai dengan Operaya", "Buat workspace perusahaan"];

  return (
    <main className="auth-shell">
      <section className="auth-aside">
        <Link className="brand brand-light" href="/">
          <span className="brand-mark">O</span>
          <span>Operaya</span>
        </Link>
        <div>
          <p className="eyebrow eyebrow-light">Operational clarity</p>
          <h1>Semua proses penting, dalam kendali Anda.</h1>
          <p>
            Bangun ruang kerja perusahaan yang aman, terukur, dan siap tumbuh
            bersama organisasi.
          </p>
        </div>
        <small>Secure by design | Multi-tenant | Auditable</small>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          {!challengeToken ? (
            <div className="auth-tabs">
              <button
                className={mode === "login" ? "active" : ""}
                onClick={() => switchMode("login")}
                type="button"
              >
                Masuk
              </button>
              <button
                className={mode === "onboard" ? "active" : ""}
                onClick={() => switchMode("onboard")}
                type="button"
              >
                Buat workspace
              </button>
            </div>
          ) : null}
          <div className="form-heading">
            <p className="eyebrow">{heading[0]}</p>
            <h2>{heading[1]}</h2>
          </div>
          {challengeToken ? (
            <MfaForm
              error={error}
              onBack={() => setChallengeToken("")}
              onSubmit={submitMfa}
              submitting={submitting}
            />
          ) : mode === "login" ? (
            <LoginForm
              error={error}
              onSubmit={submitCredentials}
              submitting={submitting}
            />
          ) : (
            <OnboardForm
              error={error}
              onSubmit={submitCredentials}
              submitting={submitting}
            />
          )}
          <p className="form-note">
            Dengan melanjutkan, Anda menyetujui penggunaan Operaya untuk
            kebutuhan organisasi yang sah.
          </p>
        </div>
      </section>
    </main>
  );
}
