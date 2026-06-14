import Image from "next/image";
import type { FormEvent } from "react";
import type { MfaSetup } from "../types";

type Props = {
  mfaEnabled: boolean;
  mfaSetup: MfaSetup | null;
  recoveryCodes: string[];
  recoveryCodesRemaining: number;
  trustedDevices: number;
  onBeginSetup: () => void;
  onConfirm: (event: FormEvent<HTMLFormElement>) => void;
  onDisable: (event: FormEvent<HTMLFormElement>) => void;
  onRegenerateRecoveryCodes: (event: FormEvent<HTMLFormElement>) => void;
  onRevokeTrustedDevices: () => void;
};

export function SecurityTab({
  mfaEnabled,
  mfaSetup,
  recoveryCodes,
  recoveryCodesRemaining,
  trustedDevices,
  onBeginSetup,
  onConfirm,
  onDisable,
  onRegenerateRecoveryCodes,
  onRevokeTrustedDevices
}: Props) {
  async function copyRecoveryCodes() {
    await navigator.clipboard.writeText(recoveryCodes.join("\n"));
  }

  return (
    <section className="security-grid">
      <div className="panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Multi-factor authentication</p>
            <h3>Authenticator app</h3>
          </div>
          <span
            className={`status-pill ${mfaEnabled ? "active" : "suspended"}`}
          >
            {mfaEnabled ? "Aktif" : "Belum aktif"}
          </span>
        </div>
        <p className="muted">
          Tambahkan kode 6 digit dari Google Authenticator, Microsoft
          Authenticator, atau aplikasi TOTP lain saat login.
        </p>
        {!mfaEnabled && !mfaSetup ? (
          <button className="button" onClick={onBeginSetup} type="button">
            Aktifkan MFA
          </button>
        ) : null}
        {mfaSetup ? (
          <div className="mfa-setup">
            <Image
              alt="QR code MFA Operaya"
              height={190}
              src={mfaSetup.qrCodeDataUrl}
              unoptimized
              width={190}
            />
            <p>Scan QR code, atau masukkan secret:</p>
            <code>{mfaSetup.secret}</code>
            <form onSubmit={onConfirm}>
              <label>
                Kode konfirmasi
                <input name="code" inputMode="numeric" pattern="\d{6}" required />
              </label>
              <button className="button" type="submit">Konfirmasi MFA</button>
            </form>
          </div>
        ) : null}
        {mfaEnabled ? (
          <>
            {recoveryCodes.length ? (
              <div className="recovery-codes">
                <strong>Simpan recovery code ini sekarang</strong>
                <p className="muted">
                  Kode hanya ditampilkan sekali dan masing-masing dapat dipakai
                  satu kali.
                </p>
                <div className="recovery-code-grid">
                  {recoveryCodes.map((code) => <code key={code}>{code}</code>)}
                </div>
                <button
                  className="button button-small"
                  onClick={() => void copyRecoveryCodes()}
                  type="button"
                >
                  Salin semua kode
                </button>
              </div>
            ) : null}
            <form className="disable-mfa-form" onSubmit={onRegenerateRecoveryCodes}>
              <label>
                Kode untuk membuat ulang recovery code
                <input name="code" inputMode="numeric" pattern="\d{6}" required />
              </label>
              <button className="button button-small" type="submit">
                Buat ulang recovery code
              </button>
            </form>
            <form className="disable-mfa-form" onSubmit={onDisable}>
              <label>
                Kode untuk menonaktifkan MFA
                <input name="code" inputMode="numeric" pattern="\d{6}" required />
              </label>
              <button className="button button-danger" type="submit">
                Nonaktifkan MFA
              </button>
            </form>
          </>
        ) : null}
      </div>
      <div className="panel">
        <p className="eyebrow">Session security</p>
        <h3>Perlindungan akun aktif</h3>
        <dl className="detail-list">
          <div><dt>Access token</dt><dd>15 menit</dd></div>
          <div><dt>Refresh rotation</dt><dd>Aktif</dd></div>
          <div><dt>Reuse detection</dt><dd>Aktif</dd></div>
          <div><dt>Recovery code tersisa</dt><dd>{recoveryCodesRemaining}</dd></div>
          <div><dt>Perangkat tepercaya</dt><dd>{trustedDevices}</dd></div>
          <div><dt>Password hashing</dt><dd>Argon2id</dd></div>
        </dl>
        {trustedDevices ? (
          <button
            className="button button-small button-danger"
            onClick={onRevokeTrustedDevices}
            type="button"
          >
            Cabut semua perangkat tepercaya
          </button>
        ) : null}
      </div>
    </section>
  );
}
