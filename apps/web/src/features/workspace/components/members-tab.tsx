import { useState, type FormEvent } from "react";
import type { Invitation, Membership, Role } from "../types";
import { initials } from "../utils";

export function MembersTab({
  members,
  invitations,
  roles,
  onCreate,
  onUpdate,
  sessionMembershipId,
  canManageRoles,
  onResend,
  onRevoke
}: {
  members: Membership[];
  invitations: Invitation[];
  roles: Role[];
  onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onUpdate: (
    membershipId: string,
    event: FormEvent<HTMLFormElement>
  ) => Promise<boolean>;
  sessionMembershipId: string;
  canManageRoles: boolean;
  onResend: (invitationId: string) => void;
  onRevoke: (invitationId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = members.find((member) => member.id === selectedId) ?? null;

  async function update(event: FormEvent<HTMLFormElement>) {
    if (!selected) return;
    if (await onUpdate(selected.id, event)) setSelectedId(null);
  }

  return (
    <section className="management-grid">
      <div className="panel wide-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Team directory</p><h3>Anggota workspace</h3></div>
          <span className="count-badge">{members.length}</span>
        </div>
        <div className="member-list">
          {members.map((member) => (
            <div className="member-row" key={member.id}>
              <span className="avatar">{initials(member.user.fullName)}</span>
              <div className="member-main">
                <strong>{member.user.fullName}</strong>
                <small>{member.user.email}</small>
              </div>
              <div className="member-role">
                {member.roles.map((role) => role.role.name).join(", ") ||
                  "Tanpa role"}
              </div>
              <span className={`status-pill ${member.status.toLowerCase()}`}>
                {member.status}
              </span>
              <button
                className="button button-small button-secondary"
                onClick={() => setSelectedId(member.id)}
                type="button"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
        {invitations.some((invitation) => invitation.status === "PENDING") ? (
          <>
            <div className="panel-heading invitation-heading">
              <div>
                <p className="eyebrow">Menunggu konfirmasi</p>
                <h3>Undangan aktif</h3>
              </div>
            </div>
            <div className="member-list">
              {invitations
                .filter((invitation) => invitation.status === "PENDING")
                .map((invitation) => (
                  <div className="member-row" key={invitation.id}>
                    <span className="avatar">
                      {initials(invitation.fullName)}
                    </span>
                    <div className="member-main">
                      <strong>{invitation.fullName}</strong>
                      <small>{invitation.email}</small>
                    </div>
                    <div className="member-role">
                      {invitation.roles.map((role) => role.name).join(", ") ||
                        "Tanpa role"}
                    </div>
                    <span className="status-pill pending">PENDING</span>
                    <div className="inline-actions">
                      <button
                        className="button button-small button-secondary"
                        onClick={() => onResend(invitation.id)}
                        type="button"
                      >
                        Kirim ulang
                      </button>
                      <button
                        className="button button-small button-danger"
                        onClick={() => onRevoke(invitation.id)}
                        type="button"
                      >
                        Cabut
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </>
        ) : null}
      </div>
      {selected ? (
        <form
          className="panel side-form"
          key={selected.id}
          onSubmit={(event) => void update(event)}
        >
          <p className="eyebrow">Edit anggota</p>
          <h3>{selected.user.fullName}</h3>
          <p className="muted">{selected.user.email}</p>
          <label>
            Nomor pegawai
            <input defaultValue={selected.employeeNo ?? ""} name="employeeNo" />
          </label>
          <div className="form-row">
            <label>
              Departemen
              <input defaultValue={selected.department ?? ""} name="department" />
            </label>
            <label>
              Jabatan
              <input defaultValue={selected.position ?? ""} name="position" />
            </label>
          </div>
          {selected.id !== sessionMembershipId ? (
            <label>
              Status
              <select defaultValue={selected.status} name="status">
                <option value="ACTIVE">Aktif</option>
                <option value="SUSPENDED">Nonaktif</option>
              </select>
            </label>
          ) : (
            <p className="field-note">
              Anda tidak dapat mengubah status atau role akun sendiri.
            </p>
          )}
          {canManageRoles && selected.id !== sessionMembershipId ? (
            <fieldset>
              <legend>Role</legend>
              {roles.filter((role) => role.isActive).map((role) => (
                <label className="check-row" key={role.id}>
                  <input
                    defaultChecked={selected.roles.some(
                      (membershipRole) => membershipRole.role.id === role.id
                    )}
                    name="roleIds"
                    type="checkbox"
                    value={role.id}
                  />
                  {role.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="form-actions">
            <button className="button" type="submit">Simpan perubahan</button>
            <button
              className="button button-secondary"
              onClick={() => setSelectedId(null)}
              type="button"
            >
              Batal
            </button>
          </div>
        </form>
      ) : (
        <form className="panel side-form" onSubmit={onCreate}>
          <p className="eyebrow">Anggota baru</p>
          <h3>Kirim undangan</h3>
          <label>Nama lengkap<input name="fullName" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Nomor pegawai<input name="employeeNo" /></label>
          <div className="form-row">
            <label>Departemen<input name="department" /></label>
            <label>Jabatan<input name="position" /></label>
          </div>
          {canManageRoles ? (
            <fieldset>
              <legend>Role</legend>
              {roles.filter((role) => role.isActive).map((role) => (
                <label className="check-row" key={role.id}>
                  <input name="roleIds" type="checkbox" value={role.id} />
                  {role.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          <p className="field-note">
            Penerima akan menentukan kata sandinya sendiri melalui tautan
            undangan.
          </p>
          <button className="button" type="submit">Kirim undangan</button>
        </form>
      )}
    </section>
  );
}
