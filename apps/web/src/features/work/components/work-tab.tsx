import type { FormEvent } from "react";
import type {
  WorkflowTemplate,
  WorkItem,
  WorkMember,
  WorkNotification,
} from "../types";
import {
  filterWorkCandidates,
  formatWorkDate,
  getRevisionInfo,
  priorityLabels,
  statusLabels,
  toDateTimeLocalValue,
} from "../utils";

type Props = {
  items: WorkItem[];
  selected: WorkItem | null;
  assignees: WorkMember[];
  templates: WorkflowTemplate[];
  notifications: WorkNotification[];
  loading: boolean;
  membershipId: string;
  can: (permission: string) => boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onCreateTemplate: (event: FormEvent<HTMLFormElement>) => void;
  onUpdateDraft: (event: FormEvent<HTMLFormElement>) => void;
  onCommand: (command: string, body?: object, message?: string) => void;
  onAssign: (event: FormEvent<HTMLFormElement>) => void;
  onReject: (event: FormEvent<HTMLFormElement>) => void;
  onCreateTask: (event: FormEvent<HTMLFormElement>) => void;
  onUpdateTask: (taskId: string, status: string) => void;
  onComment: (event: FormEvent<HTMLFormElement>) => void;
  onDelegate: (event: FormEvent<HTMLFormElement>) => void;
  onAttach: (event: FormEvent<HTMLFormElement>) => void;
  onDownload: (id: string, fileName: string) => void;
};

export function WorkTab(props: Props) {
  if (props.selected) return <WorkDetail {...props} item={props.selected} />;

  return (
    <div className="work-home">
      {props.notifications
        .filter((item) => !item.readAt)
        .map((item) => (
          <div className="sla-alert" key={item.id}>
            <strong>{item.title}</strong>
            <span>{item.message}</span>
          </div>
        ))}
      <div className="management-grid work-management">
        <section className="panel wide-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Core workflow</p>
              <h3>Daftar request</h3>
            </div>
            <span className="count-badge">{props.items.length} request</span>
          </div>
          {props.loading ? <p className="muted">Memuat request...</p> : null}
          <div className="work-list">
            {props.items.map((item) => (
              <button
                className="work-row"
                key={item.id}
                onClick={() => props.onOpen(item.id)}
                type="button"
              >
                <span>
                  <strong>{item.number}</strong>
                  <small>{item.createdBy.user.fullName}</small>
                </span>
                <span className="work-title">
                  <strong>{item.title}</strong>
                  <small>
                    {priorityLabels[item.priority]} | {item._count?.tasks ?? 0}{" "}
                    task
                  </small>
                </span>
                <span
                  className={`work-status status-${item.status.toLowerCase()}`}
                >
                  {statusLabels[item.status]}
                </span>
              </button>
            ))}
            {!props.items.length && !props.loading ? (
              <p className="empty-state">
                Belum ada request. Buat request pertama untuk memulai alur
                kerja.
              </p>
            ) : null}
          </div>
        </section>

        {props.can("work.create") ? (
          <form className="panel side-form" onSubmit={props.onCreate}>
            <div>
              <p className="eyebrow">Request baru</p>
              <h3>Catat kebutuhan kerja</h3>
            </div>
            <label>
              Template workflow
              <select defaultValue="" name="templateId">
                <option value="">Tanpa template (pakai Request Umum)</option>
                {props.templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} ({template.slaHours} jam)
                  </option>
                ))}
              </select>
            </label>
            <label>
              Judul
              <input name="title" required minLength={3} />
            </label>
            <label>
              Deskripsi
              <textarea name="description" rows={4} />
            </label>
            <label>
              Prioritas
              <select defaultValue="NORMAL" name="priority">
                <option value="LOW">Rendah</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">Tinggi</option>
                <option value="URGENT">Mendesak</option>
              </select>
            </label>
            <label>
              Target selesai
              <input name="dueAt" type="datetime-local" />
            </label>
            <button className="button" type="submit">
              Simpan sebagai draft
            </button>
          </form>
        ) : null}
      </div>
      {props.can("workflow.manage") ? (
        <form className="panel template-form" onSubmit={props.onCreateTemplate}>
          <div>
            <p className="eyebrow">Workflow builder</p>
            <h3>Buat template dan SLA</h3>
          </div>
          <input name="code" placeholder="kode-template" required />
          <input name="name" placeholder="Nama template" required />
          <input
            min={1}
            name="slaHours"
            placeholder="SLA jam"
            required
            type="number"
          />
          <textarea
            name="steps"
            placeholder={"Pengajuan\nReview\nPersetujuan\nPelaksanaan"}
            required
            rows={4}
          />
          <button className="button button-small" type="submit">
            Simpan template
          </button>
        </form>
      ) : null}
    </div>
  );
}

function WorkDetail({
  item,
  assignees,
  can,
  membershipId,
  templates,
  onClose,
  onCommand,
  onAssign,
  onReject,
  onCreateTask,
  onUpdateTask,
  onComment,
  onDelegate,
  onAttach,
  onDownload,
  onUpdateDraft,
}: Props & { item: WorkItem }) {
  const isCreator = item.createdBy.id === membershipId;
  const isExecutor = item.assignedTo?.id === membershipId;
  const revision = getRevisionInfo(item);
  const taskCandidates = filterWorkCandidates(assignees, [
    item.createdBy.id,
    item.reviewedBy?.id,
  ]);
  const delegationCandidates = filterWorkCandidates(assignees, [
    item.createdBy.id,
    item.reviewedBy?.id,
    item.assignedTo?.id,
  ]);
  return (
    <div className="work-detail">
      <button className="text-button" onClick={onClose} type="button">
        Kembali ke daftar
      </button>
      <section className="panel work-hero">
        <div>
          <div className="work-meta">
            <strong>{item.number}</strong>
            <span className={`work-status status-${item.status.toLowerCase()}`}>
              {statusLabels[item.status]}
            </span>
          </div>
          <h2>{item.title}</h2>
          <p>{item.description || "Tidak ada deskripsi."}</p>
        </div>
        <dl className="detail-list">
          <div>
            <dt>Prioritas</dt>
            <dd>{priorityLabels[item.priority]}</dd>
          </div>
          <div>
            <dt>Pembuat</dt>
            <dd>{item.createdBy.user.fullName}</dd>
          </div>
          <div>
            <dt>Penanggung jawab</dt>
            <dd>{item.assignedTo?.user.fullName ?? "-"}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>{formatWorkDate(item.dueAt)}</dd>
          </div>
          <div>
            <dt>SLA</dt>
            <dd>{formatWorkDate(item.slaDueAt)}</dd>
          </div>
        </dl>
      </section>

      {revision ? (
        <section className="panel revision-panel">
          <div>
            <p className="eyebrow">Alasan penolakan</p>
            <h3>{revision.rejectionNote}</h3>
            <p>
              Ditolak oleh {revision.rejectedBy} pada{" "}
              {formatWorkDate(revision.rejectedAt)}.
            </p>
          </div>
          <span className="revision-state">
            {revision.reopenedAt
              ? `Revisi dibuka ${formatWorkDate(revision.reopenedAt)}`
              : "Menunggu dibuka sebagai draft revisi"}
          </span>
        </section>
      ) : null}

      {item.status === "DRAFT" && isCreator ? (
        <form className="panel revision-form" onSubmit={onUpdateDraft}>
          <div className="panel-heading">
            <div>
              <p className="eyebrow">
                {revision ? "Draft revisi" : "Draft request"}
              </p>
              <h3>Edit detail sebelum diajukan</h3>
            </div>
          </div>
          <label>
            Judul
            <input
              defaultValue={item.title}
              minLength={3}
              name="title"
              required
            />
          </label>
          <label>
            Deskripsi
            <textarea
              defaultValue={item.description ?? ""}
              name="description"
              rows={4}
            />
          </label>
          <label>
            Prioritas
            <select defaultValue={item.priority} name="priority">
              <option value="LOW">Rendah</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">Tinggi</option>
              <option value="URGENT">Mendesak</option>
            </select>
          </label>
          <label>
            Target selesai
            <input
              defaultValue={toDateTimeLocalValue(item.dueAt)}
              name="dueAt"
              type="datetime-local"
            />
          </label>
          <label>
            Template workflow
            <select defaultValue={item.template?.id ?? ""} name="templateId">
              <option value="">Tanpa template (pakai Request Umum)</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} ({template.slaHours} jam)
                </option>
              ))}
            </select>
          </label>
          <button className="button button-small" type="submit">
            Simpan draft
          </button>
        </form>
      ) : null}

      <WorkActions
        assignees={assignees}
        can={can}
        item={item}
        membershipId={membershipId}
        onAssign={onAssign}
        onCommand={onCommand}
        onReject={onReject}
      />

      <div className="work-detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <h3>Task dan progres</h3>
            <span className="count-badge">{item.tasks?.length ?? 0}</span>
          </div>
          <div className="task-list">
            {item.tasks?.map((task) => (
              <div className="task-row" key={task.id}>
                <div>
                  <strong>{task.title}</strong>
                  <small>
                    {task.assignedTo?.user.fullName ?? "Belum ditugaskan"}
                  </small>
                </div>
                <select
                  disabled={
                    task.status === "CANCELLED" ||
                    task.status === "DONE" ||
                    !can("work.execute") ||
                    (task.assignedTo?.id ?? item.assignedTo?.id) !==
                      membershipId
                  }
                  onChange={(event) =>
                    onUpdateTask(task.id, event.target.value)
                  }
                  value={task.status}
                >
                  <option value="TODO">Belum mulai</option>
                  <option value="IN_PROGRESS">Dikerjakan</option>
                  <option value="DONE">Selesai</option>
                  <option value="CANCELLED">Dibatalkan</option>
                </select>
              </div>
            ))}
          </div>
          {can("work.execute") &&
          isExecutor &&
          (item.status === "APPROVED" || item.status === "IN_PROGRESS") ? (
            <form className="inline-work-form" onSubmit={onCreateTask}>
              <input name="title" placeholder="Judul task" required />
              <select defaultValue="" name="assignedToId">
                <option value="">Tanpa assignee</option>
                {taskCandidates.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.user.fullName}
                  </option>
                ))}
              </select>
              <input name="dueAt" type="date" />
              <button className="button button-small" type="submit">
                Tambah
              </button>
            </form>
          ) : null}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h3>Diskusi</h3>
          </div>
          <div className="comment-list">
            {item.comments?.map((comment) => (
              <article key={comment.id}>
                <strong>{comment.author.user.fullName}</strong>
                <small>{formatWorkDate(comment.createdAt)}</small>
                <p>{comment.body}</p>
              </article>
            ))}
          </div>
          <form className="comment-form" onSubmit={onComment}>
            <textarea
              name="body"
              placeholder="Tulis komentar..."
              required
              rows={3}
            />
            <button className="button button-small" type="submit">
              Kirim komentar
            </button>
          </form>
        </section>
      </div>

      <div className="work-detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <h3>Attachment</h3>
          </div>
          <div className="attachment-list">
            {item.attachments?.map((attachment) => (
              <button
                className="attachment-row"
                key={attachment.id}
                onClick={() => onDownload(attachment.id, attachment.fileName)}
                type="button"
              >
                <strong>{attachment.fileName}</strong>
                <small>{Math.ceil(attachment.size / 1024)} KB</small>
              </button>
            ))}
          </div>
          {(can("work.create") || can("work.execute") || can("work.approve")) &&
          ((isCreator &&
            (item.status === "DRAFT" ||
              item.status === "SUBMITTED" ||
              item.status === "REJECTED")) ||
            (isExecutor &&
              (item.status === "APPROVED" || item.status === "IN_PROGRESS")) ||
            (can("work.approve") && item.status === "IN_REVIEW")) ? (
            <form onSubmit={onAttach}>
              <input name="file" required type="file" />
              <button className="button button-small" type="submit">
                Unggah file
              </button>
            </form>
          ) : null}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <h3>Delegation</h3>
          </div>
          {item.delegations?.map((delegation) => (
            <p className="delegation-row" key={delegation.id}>
              <strong>{delegation.fromMember.user.fullName}</strong> ke{" "}
              <strong>{delegation.toMember.user.fullName}</strong>
              <small>
                {delegation.reason || "Tanpa catatan"} |{" "}
                {delegation.endedAt
                  ? `Berakhir ${formatWorkDate(delegation.endedAt)}`
                  : "Aktif"}
              </small>
            </p>
          ))}
          {item.assignedTo &&
          isExecutor &&
          can("work.execute") &&
          (item.status === "APPROVED" || item.status === "IN_PROGRESS") ? (
            <form onSubmit={onDelegate}>
              <select name="membershipId" required defaultValue="">
                <option value="">Pilih penerima delegasi</option>
                {delegationCandidates.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.user.fullName}
                  </option>
                ))}
              </select>
              <input name="reason" placeholder="Alasan delegasi" />
              <button className="button button-small" type="submit">
                Delegasikan
              </button>
            </form>
          ) : null}
        </section>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <h3>Timeline aktivitas</h3>
        </div>
        <div className="activity-list">
          {item.activities?.map((activity) => (
            <div key={activity.id}>
              <span className="audit-icon">OK</span>
              <p>
                <strong>{activity.actor.user.fullName}</strong>{" "}
                {activity.action}
                {activity.fromStatus && activity.toStatus
                  ? ` dari ${statusLabels[activity.fromStatus]} ke ${statusLabels[activity.toStatus]}`
                  : ""}
                {activity.note ? <small>{activity.note}</small> : null}
                <small>{formatWorkDate(activity.createdAt)}</small>
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function WorkActions({
  item,
  assignees,
  can,
  membershipId,
  onCommand,
  onAssign,
  onReject,
}: Pick<
  Props,
  "assignees" | "can" | "membershipId" | "onCommand" | "onAssign" | "onReject"
> & { item: WorkItem }) {
  const isCreator = item.createdBy.id === membershipId;
  const isExecutor = item.assignedTo?.id === membershipId;
  const assignmentCandidates = filterWorkCandidates(assignees, [
    item.createdBy.id,
    item.reviewedBy?.id,
  ]);
  const currentExecutorEligible =
    !item.assignedTo ||
    assignees.some((member) => member.id === item.assignedTo?.id);
  const canRecoverAssignment =
    (item.status === "APPROVED" || item.status === "IN_PROGRESS") &&
    !currentExecutorEligible;
  return (
    <section className="panel work-actions">
      <div>
        <h3>Aksi workflow</h3>
        <p className="muted">
          Aksi yang tersedia mengikuti status dan permission.
        </p>
      </div>
      <div className="workflow-actions">
        {item.status === "DRAFT" && can("work.create") && isCreator ? (
          <button
            className="button button-small"
            onClick={() => onCommand("submit")}
            type="button"
          >
            {item.template ? "Ajukan request" : "Ajukan dengan Request Umum"}
          </button>
        ) : null}
        {item.status === "REJECTED" && can("work.create") && isCreator ? (
          <button
            className="button button-small"
            onClick={() => onCommand("reopen")}
            type="button"
          >
            Revisi kembali
          </button>
        ) : null}
        {(item.status === "SUBMITTED" ||
          item.status === "IN_REVIEW" ||
          canRecoverAssignment) &&
        can("work.manage") ? (
          <form className="compact-form" onSubmit={onAssign}>
            <select
              defaultValue={item.assignedTo?.id ?? ""}
              name="membershipId"
              required
            >
              <option value="">Pilih penanggung jawab</option>
              {assignmentCandidates.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.user.fullName}
                </option>
              ))}
            </select>
            <button className="button button-small" type="submit">
              Tetapkan
            </button>
          </form>
        ) : null}
        {item.status === "IN_REVIEW" &&
        can("work.approve") &&
        !isCreator &&
        !isExecutor ? (
          <>
            <button
              className="button button-small"
              onClick={() => onCommand("approve", {}, "Request disetujui.")}
              type="button"
            >
              Setujui
            </button>
            <form className="compact-form" onSubmit={onReject}>
              <input name="note" placeholder="Alasan penolakan" required />
              <button
                className="button button-small button-danger"
                type="submit"
              >
                Tolak
              </button>
            </form>
          </>
        ) : null}
        {item.status === "APPROVED" && can("work.execute") && isExecutor ? (
          <button
            className="button button-small"
            onClick={() => onCommand("start")}
            type="button"
          >
            Mulai pekerjaan
          </button>
        ) : null}
        {item.status === "IN_PROGRESS" && can("work.execute") && isExecutor ? (
          <button
            className="button button-small"
            onClick={() => onCommand("complete")}
            type="button"
          >
            Tandai selesai
          </button>
        ) : null}
      </div>
    </section>
  );
}
