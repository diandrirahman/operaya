import Link from "next/link";
import type { AuthFormProps } from "../types";

export function LoginForm({ submitting, error, onSubmit }: AuthFormProps) {
  return (
    <form onSubmit={onSubmit}>
      <label>
        Slug workspace
        <input name="tenantSlug" placeholder="contoh-perusahaan" required />
      </label>
      <label>
        Email
        <input
          name="email"
          type="email"
          placeholder="anda@perusahaan.com"
          required
        />
      </label>
      <label>
        Kata sandi
        <input
          name="password"
          type="password"
          minLength={12}
          placeholder="Minimal 12 karakter"
          required
        />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
      <button className="button form-submit" disabled={submitting} type="submit">
        {submitting ? "Memproses..." : "Masuk ke Operaya"}
      </button>
      <Link className="forgot-link" href="/forgot-password">
        Lupa kata sandi?
      </Link>
    </form>
  );
}
