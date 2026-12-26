"use client";

import { useState, type ReactNode } from "react";

import { ContactForm } from "@/components/contacts/ContactForm";
import { Icon, type IconName } from "@/components/icons";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Badge, JobTitleBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmModal, Modal } from "@/components/ui/Modal";
import {
  EMPLOYEE_FIELD_LABELS,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYEE_STATUS_TONES,
  RELEVANT_LABELS,
  type EmployeeField,
} from "@/lib/constants";
import {
  cn,
  employeeName,
  formatThaiDate,
  isBlank,
  missingFieldCount,
} from "@/lib/utils";
import { useConsole } from "@/store/console-store";
import type { Employee, EmployeeStatus } from "@/types";

/**
 * The fields shown in the summary grid, with the icon each one carries.
 *
 * `relevant` is one of them now. It used to sit in the header as a lone tag
 * beside the name, which made it look like a property of the row rather than
 * one of the person's details — and left the header carrying three different
 * kinds of chip at once. It is a field like the rest, so it reads as one.
 */
const DETAIL_FIELDS: { field: EmployeeField; icon: IconName; mono?: boolean }[] =
  [
    { field: "nickname", icon: "user" },
    { field: "jobTitle", icon: "briefcase" },
    { field: "phone", icon: "phone", mono: true },
    { field: "email", icon: "mail", mono: true },
    { field: "relevant", icon: "tag" },
  ];

/**
 * One employee, in two jobs.
 *
 * Both keep their actions in the card's top-right corner, in the same order:
 * when the row last changed, the buttons, then a ⋮ menu holding ลบข้อมูล —
 * one press away rather than sitting under the cursor of someone working down
 * a list.
 *
 * `pending`: a row awaiting review, on the summary page. ยืนยันและบันทึก and
 * แก้ไข.
 *
 * `staff`: a row that has been reviewed, on the directory page. แก้ไข only,
 * because there is nothing left to approve.
 */
export function ContactCard({
  companyId,
  person,
  variant = "pending",
}: {
  companyId: number;
  person: Employee;
  variant?: "pending" | "staff";
}) {
  const {
    editingContactId,
    startContactEdit,
    cancelContactEdit,
    confirmContact,
    declineContact,
    deleteEmployee,
  } = useConsole();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);

  const staff = variant === "staff";

  // The approval is a graph write, so the button has to say it is working and
  // stop taking clicks — the same contract CompanyForm's ยืนยัน button keeps.
  async function onConfirm() {
    if (saving) return;
    setSaving(true);
    try {
      await confirmContact(companyId, person.id);
    } finally {
      // On success the row leaves this list and this never shows again; on
      // failure confirmContact has raised its toast and the button must come
      // back so the reviewer can try again.
      setSaving(false);
    }
  }

  async function onDelete() {
    setDeleting(true);
    // Both swallow their own errors into a toast, so the dialog closes either
    // way — a row the API refused to delete stays on screen.
    if (staff) await deleteEmployee(companyId, person.id);
    else await declineContact(companyId, person.id);
    setDeleting(false);
    setConfirmingDelete(false);
  }

  const { primary, secondary } = employeeName(person);
  const editing = editingContactId === person.id;
  const missing = missingFieldCount(person);
  const reviewed = person.status !== "pending";
  const statusKey = person.status as EmployeeStatus;

  const fields: PersonCardField[] = DETAIL_FIELDS.map(({ field, icon, mono }) => {
    const raw = person[field];
    // relevant is a closed enum stored by value, so the card has to show
    // its label — the raw "internship" is not what anyone calls it.
    const shown =
      field === "relevant" && !isBlank(raw)
        ? RELEVANT_LABELS[raw as keyof typeof RELEVANT_LABELS]
        : raw;
    return {
      key: field,
      label: EMPLOYEE_FIELD_LABELS[field],
      icon,
      mono,
      value: isBlank(shown) ? null : String(shown),
    };
  });

  return (
    <PersonCard
      title={primary}
      subtitle={secondary}
      muted={reviewed && person.status !== "active"}
      timeLabel={`${staff ? "แก้ไขล่าสุด" : "เข้ามาเมื่อ"} ${formatThaiDate(person.updatedAt)}`}
      busy={saving}
      menuLabel={`ตัวเลือกเพิ่มเติมของ ${primary}`}
      onEdit={() => startContactEdit(person.id)}
      onDelete={() => setConfirmingDelete(true)}
      fields={fields}
      badges={
        <>
            {reviewed ? (
              <Badge tone={EMPLOYEE_STATUS_TONES[statusKey]}>
                {EMPLOYEE_STATUS_LABELS[statusKey]}
              </Badge>
            ) : (
              <Badge tone="pending" className="uppercase">
                รออนุมัติ
              </Badge>
            )}
            {/* One colour per job title, so a company's coordinators can be
                picked out of a long card without reading every line. */}
            <JobTitleBadge value={person.jobTitle} />
            {missing > 0 && !staff && (
              <Badge tone="unmatched">ขาดข้อมูล {missing} ช่อง</Badge>
            )}
        </>
      }
      actions={
        !staff && (
          <Button
            variant="primary"
            icon="check"
            size="sm"
            loading={saving}
            onClick={onConfirm}
          >
            {saving ? "กำลังบันทึก..." : "ยืนยันและบันทึก"}
          </Button>
        )
      }
    >
      {editing && (
        <Modal
          open
          icon="pencil"
          maxWidth="640px"
          title={
            staff ? "แก้ไขข้อมูลบุคคลในบริษัท" : "แก้ไขข้อมูลผู้ประสานงาน"
          }
          subtitle={primary}
          onClose={cancelContactEdit}
        >
      
          <ContactForm
            companyId={companyId}
            person={person}
            mode={staff ? "staff" : "pending"}
            onCancel={cancelContactEdit}
          />
        </Modal>
      )}

      <ConfirmModal
        open={confirmingDelete}
        icon="trash"
        tone="danger"
        title={staff ? "ลบบุคคลในบริษัท" : "ลบข้อมูลผู้ประสานงาน"}
        confirmLabel="ลบข้อมูล"
        loading={deleting}
        onConfirm={onDelete}
        onCancel={() => setConfirmingDelete(false)}
      >
        ต้องการลบ <strong className="font-semibold text-text">{primary}</strong>{" "}
        {staff
          ? "ออกจากรายชื่อบุคคลในบริษัทใช่หรือไม่? การลบไม่สามารถย้อนกลับได้"
          : "ออกจากรายการรออนุมัติใช่หรือไม่?"}
      </ConfirmModal>
    </PersonCard>
  );
}

/** One cell of a person card's summary grid. `value: null` reads "ไม่มีข้อมูล". */
export interface PersonCardField {
  key: string;
  label: string;
  icon: IconName;
  value: string | null;
  mono?: boolean;
}

/**
 * The layout every person card shares — the employee cards above, and the
 * company contacts on the MOU dashboard's ผู้ติดต่อ tab — so a person reads
 * the same wherever they are listed.
 *
 * Every action the card has sits in its corner, in the order they are reached
 * for: when the row last changed, then the buttons, then the ⋮ that holds the
 * one press nobody can take back. `children` is where the card's own dialogs
 * (edit form, delete confirmation) are mounted.
 */
export function PersonCard({
  title,
  subtitle,
  badges,
  muted = false,
  timeLabel,
  actions,
  busy = false,
  menuLabel,
  onEdit,
  onDelete,
  fields,
  children,
}: {
  title: string;
  subtitle?: string | null;
  badges?: ReactNode;
  /** A person who is no longer at the company gets a softer border. */
  muted?: boolean;
  timeLabel: string;
  /** Extra buttons placed before แก้ไข. */
  actions?: ReactNode;
  /** True while a write is in flight: แก้ไข and the ⋮ menu stop taking clicks. */
  busy?: boolean;
  menuLabel: string;
  onEdit: () => void;
  onDelete: () => void;
  fields: PersonCardField[];
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border bg-surface p-4",
        muted ? "border-line-soft" : "border-line",
      )}
    >
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-display text-[15px] font-semibold text-text">
              {title}
            </h4>
            {subtitle && (
              <span className="text-[13px] text-text-3">{subtitle}</span>
            )}
            {badges}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[12px] tabular-nums text-text-3 mr-3">
            <Icon name="clock" className="size-3.5" />
            {timeLabel}
          </span>

          {actions}

          <Button icon="pencil" size="sm" disabled={busy} onClick={onEdit}>
            แก้ไข
          </Button>

          <ActionMenu
            label={menuLabel}
            disabled={busy}
            items={[
              {
                icon: "trash",
                label: "ลบข้อมูล",
                tone: "danger",
                onSelect: onDelete,
              },
            ]}
          />
        </div>
      </div>

      <dl
        className={cn(
          "mt-4 grid grid-cols-1 gap-x-4 gap-y-3.5 border-t border-line pt-4 sm:grid-cols-3",
          fields.length >= 5 ? "lg:grid-cols-5" : "lg:grid-cols-4",
        )}
      >
        {fields.map(({ key, label, icon, value, mono }) => (
          <div key={key} className="flex min-w-0 items-center gap-2">
            {/* Down from size-7: at five columns the glyph was taking room
                the value needs, and a 16px icon still anchors a two-line
                label/value stack. */}
            <Icon name={icon} className="size-6.5 shrink-0 text-text-4" />
            <div className="min-w-0">
              <dt className="font-mono text-[10px] tracking-[0.12em] text-text-3 uppercase">
                {label}
              </dt>
              {value === null ? (
                <dd className="truncate text-[13px] text-text-4 italic">
                  ไม่มีข้อมูล
                </dd>
              ) : (
                <dd
                  // A long email still truncates on a narrow window, so the
                  // full value stays reachable on hover.
                  title={value}
                  className={cn(
                    "truncate text-text",
                    mono
                      ? "font-mono text-[13px] tabular-nums"
                      : "text-[13.5px]",
                  )}
                >
                  {value}
                </dd>
              )}
            </div>
          </div>
        ))}
      </dl>

      {children}
    </div>
  );
}
