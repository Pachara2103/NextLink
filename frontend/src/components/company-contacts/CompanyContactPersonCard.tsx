"use client";

import { useState } from "react";

import { CompanyContactForm } from "@/components/company-contacts/CompanyContactForm";
import { PersonCard, type PersonCardField } from "@/components/contacts/ContactCard";
import { Icon, type IconName } from "@/components/icons";
import { Badge } from "@/components/ui/Badge";
import { ConfirmModal, Modal } from "@/components/ui/Modal";
import { CONTACT_ROLE_LABELS, CONTACT_STATUS_LABELS } from "@/lib/constants";
import { formatThaiDate, isBlank } from "@/lib/utils";
import { useConsole } from "@/store/console-store";
import type { Contact, ContactPersonStatus } from "@/types";

/** Same tones as CompanyContactCard: only "active" is good news. */
const STATUS_TONE: Record<
  ContactPersonStatus,
  { badge: "matched" | "neutral" | "unmatched"; icon: IconName }
> = {
  active: { badge: "matched", icon: "check-circle" },
  resigned: { badge: "unmatched", icon: "log-out" },
  transferred: { badge: "unmatched", icon: "arrow-right" },
  inactive: { badge: "neutral", icon: "x" },
};

const orNull = (value: string | null) => (isBlank(value) ? null : value!.trim());

/**
 * One company contact (ตาราง contacts) laid out like an employee card —
 * the MOU dashboard's ผู้ติดต่อ tab lists both kinds of person one above the
 * other, so they share `PersonCard`.
 *
 * Two differences, both because contacts carry different fields: ตำแหน่ง is
 * replaced by ความเกี่ยวข้อง (contacts.role), and there is no
 * กิจกรรมที่เกี่ยวข้อง. แก้ไข opens the same form as จัดการผู้ติดต่อ on
 * ผู้ติดต่อและบุคคลในบริษัท.
 */
export function CompanyContactPersonCard({
  companyId,
  person,
}: {
  companyId: number;
  person: Contact;
}) {
  const { deleteCompanyContact } = useConsole();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const status = STATUS_TONE[person.status];

  async function onDelete() {
    setDeleting(true);
    try {
      // deleteCompanyContact swallows its own errors into a toast, so the
      // dialog closes either way — a row that survived stays on screen.
      await deleteCompanyContact(companyId, person.id);
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }

  const fields: PersonCardField[] = [
    { key: "nickname", label: "ชื่อเล่น", icon: "user", value: orNull(person.nickname) },
    { key: "role", label: "ความเกี่ยวข้อง", icon: "briefcase", value: CONTACT_ROLE_LABELS[person.role] ?? null },
    { key: "phone", label: "เบอร์โทร", icon: "phone", value: orNull(person.phone), mono: true },
    { key: "email", label: "อีเมล", icon: "mail", value: orNull(person.email), mono: true },
  ];

  return (
    <PersonCard
      title={person.name}
      muted={person.status !== "active"}
      timeLabel={`แก้ไขล่าสุด ${formatThaiDate(person.updatedAt)}`}
      menuLabel={`ตัวเลือกเพิ่มเติมของ ${person.name}`}
      onEdit={() => setEditing(true)}
      onDelete={() => setConfirmingDelete(true)}
      fields={fields}
      badges={
        <Badge tone={status.badge}>
          <Icon name={status.icon} className="size-3" />
          {CONTACT_STATUS_LABELS[person.status]}
        </Badge>
      }
    >
      {editing && (
        <Modal
          open
          icon="pencil"
          maxWidth="640px"
          title="แก้ไขข้อมูลผู้ติดต่อ"
          subtitle={person.name}
          onClose={() => setEditing(false)}
        >
          <CompanyContactForm
            companyId={companyId}
            editing={person}
            onDone={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        </Modal>
      )}

      <ConfirmModal
        open={confirmingDelete}
        icon="trash"
        tone="danger"
        title="ลบผู้ติดต่อ"
        confirmLabel="ลบผู้ติดต่อ"
        loading={deleting}
        onConfirm={onDelete}
        onCancel={() => setConfirmingDelete(false)}
      >
        ต้องการลบ <strong className="font-semibold text-text">{person.name}</strong>{" "}
        ออกจากรายชื่อผู้ติดต่อใช่หรือไม่? การลบไม่สามารถย้อนกลับได้
      </ConfirmModal>
    </PersonCard>
  );
}
