import { useState, type FormEvent } from "react";
import type { Permission, Role } from "../types";

export function RolesTab({
  roles,
  permissions,
  onCreate,
  onUpdate,
  onDelete
}: {
  roles: Role[];
  permissions: Permission[];
  onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onUpdate: (
    roleId: string,
    event: FormEvent<HTMLFormElement>
  ) => Promise<boolean>;
  onDelete: (roleId: string) => Promise<boolean>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = roles.find((role) => role.id === selectedId);

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    if (selected && (await onUpdate(selected.id, event))) setSelectedId(null);
  }

  async function handleDelete() {
    if (!selected) return;
    if (
      !window.confirm(
        `Hapus role "${selected.name}"? Tindakan ini tidak dapat dibatalkan.`
      )
    ) return;
    if (await onDelete(selected.id)) setSelectedId(null);
  }

  return (
    <section className="management-grid">
      <div className="panel wide-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Access control</p><h3>Role workspace</h3></div>
          <span className="count-badge">{roles.length}</span>
        </div>
        <div className="role-grid">
          {roles.map((role) => (
            <article className="role-card" key={role.id}>
              <div>
                <span className="role-icon">{role.name.charAt(0)}</span>
                <span
                  className={`status-pill ${
                    role.isActive ? "active" : "suspended"
                  }`}
                >
                  {role.isSystem
                    ? "System"
                    : role.isActive
                      ? "Aktif"
                      : "Nonaktif"}
                </span>
              </div>
              <h4>{role.name}</h4>
              <p>{role.description || "Role khusus workspace"}</p>
              <small>
                {role.permissions.length} permission · {role._count.memberships} anggota
              </small>
              {!role.isSystem ? (
                <button
                  className="button button-secondary role-edit-button"
                  onClick={() => setSelectedId(role.id)}
                  type="button"
                >
                  Edit role
                </button>
              ) : null}
            </article>
          ))}
        </div>
      </div>
      {selected ? (
        <form className="panel side-form" onSubmit={handleUpdate}>
          <p className="eyebrow">Edit role</p>
          <h3>{selected.name}</h3>
          <label>
            Nama role
            <input defaultValue={selected.name} name="name" required />
          </label>
          <label>
            Kode
            <input defaultValue={selected.code} disabled />
          </label>
          <label>
            Deskripsi
            <textarea
              defaultValue={selected.description || ""}
              name="description"
              rows={3}
            />
          </label>
          <label>
            Status
            <select defaultValue={String(selected.isActive)} name="isActive">
              <option value="true">Aktif</option>
              <option value="false">Nonaktif</option>
            </select>
          </label>
          <PermissionFields
            permissions={permissions}
            role={selected}
          />
          <div className="form-actions">
            <button
              className="button button-secondary"
              onClick={() => setSelectedId(null)}
              type="button"
            >
              Batal
            </button>
            <button className="button" type="submit">
              Simpan perubahan
            </button>
          </div>
          <div className="danger-zone">
            <strong>Hapus role</strong>
            <small>
              Role hanya dapat dihapus jika tidak sedang diberikan kepada anggota.
            </small>
            <button
              className="button button-danger"
              disabled={selected._count.memberships > 0}
              onClick={() => void handleDelete()}
              type="button"
            >
              Hapus role
            </button>
          </div>
        </form>
      ) : (
        <form className="panel side-form" onSubmit={onCreate}>
          <p className="eyebrow">Role baru</p>
          <h3>Atur akses khusus</h3>
          <label>Nama role<input name="name" required /></label>
          <label>
            Kode
            <input
              name="code"
              pattern="[a-z0-9]+(?:[._-][a-z0-9]+)*"
              placeholder="finance-reviewer"
              required
            />
          </label>
          <label>Deskripsi<textarea name="description" rows={3} /></label>
          <PermissionFields permissions={permissions} />
          <button className="button" type="submit">Buat role</button>
        </form>
      )}
    </section>
  );
}

function PermissionFields({
  permissions,
  role
}: {
  permissions: Permission[];
  role?: Role;
}) {
  return (
    <fieldset>
      <legend>Permission</legend>
      {permissions.map((permission) => (
        <label className="check-row" key={permission.id}>
          <input
            defaultChecked={role?.permissions.some(
              ({ permission: current }) => current.code === permission.code
            )}
            name="permissionCodes"
            type="checkbox"
            value={permission.code}
          />
          <span>
            <strong>{permission.code}</strong>
            <small>{permission.description}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
