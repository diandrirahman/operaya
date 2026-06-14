import type { AuthFormProps } from "../types";

export function MfaForm({
  submitting,
  error,
  onSubmit,
  onBack
}: AuthFormProps & { onBack: () => void }) {
  return (
    <form onSubmit={onSubmit}>
      <label>
        Kode authenticator atau recovery code
        <input
          name="code"
          autoComplete="one-time-code"
          pattern="(\d{6}|[a-fA-F0-9]{4}(-[a-fA-F0-9]{4}){3})"
          placeholder="123456 atau XXXX-XXXX-XXXX-XXXX"
          autoFocus
          required
        />
      </label>
      <label className="check-row">
        <input name="trustDevice" type="checkbox" />
        <span>Percayai perangkat ini selama 30 hari</span>
      </label>
      <p className="field-note">
        Recovery code dapat dipakai sekali jika HP tidak tersedia. Saat dipakai,
        perangkat tepercaya lama akan dicabut sebelum perangkat ini disimpan.
      </p>
      {error ? <p className="form-error">{error}</p> : null}
      <button className="button form-submit" disabled={submitting} type="submit">
        {submitting ? "Memverifikasi..." : "Verifikasi dan masuk"}
      </button>
      <button className="text-button" onClick={onBack} type="button">
        Kembali ke login
      </button>
    </form>
  );
}
