import type { AuthFormProps } from "../types";

export function OnboardForm({ submitting, error, onSubmit }: AuthFormProps) {
  return (
    <form onSubmit={onSubmit}>
      <div className="form-row">
        <label>
          Nama perusahaan
          <input name="name" placeholder="PT Contoh Indonesia" required />
        </label>
        <label>
          Slug workspace
          <input
            name="slug"
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            placeholder="contoh-indonesia"
            required
          />
        </label>
      </div>
      <label>
        Nama legal <span>Opsional</span>
        <input name="legalName" placeholder="PT Contoh Indonesia Tbk" />
      </label>
      <label>
        Nama pemilik workspace
        <input name="ownerName" placeholder="Nama lengkap" required />
      </label>
      <label>
        Email pemilik
        <input
          name="ownerEmail"
          type="email"
          placeholder="owner@perusahaan.com"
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
        {submitting ? "Memproses..." : "Buat workspace"}
      </button>
    </form>
  );
}
