"use client";

import Link from "next/link";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { ContactCard } from "@/components/contacts/ContactCard";
import { CompanyContactPersonCard } from "@/components/company-contacts/CompanyContactPersonCard";
import { CompanyForm } from "@/components/groups/CompanyForm";
import { ToastHost } from "@/components/layout/ToastHost";
import { ModalPortalContext } from "@/components/ui/Modal";
import { DialogEditFooter } from "@/features/dashboard/components/dialog-edit-footer";
import { MouDateField } from "@/features/dashboard/components/mou-date-field";
import { companyKey } from "@/features/dashboard/lib/company-directory";
import {
  AUTHORIZATION_OPTIONS,
  authorizationLabel,
  authorizationValue,
  filled,
  formatMouDate,
  mouAliases,
  mouCompanyNames,
  type MouRow,
} from "@/features/dashboard/lib/mou-api";
import { useRecordEditor } from "@/features/dashboard/lib/use-record-editor";
import { useConsole } from "@/store/console-store";
import type { CompanyInput, MouRecord } from "@/types";

/** ฟอร์ม แก้ไขข้อมูล ของแท็บรายละเอียด - ทุกช่องเป็นสตริง ("" = ไม่ระบุ) */
export type MouDetailDraft = {
  mouTemplate: string;
  isEdited: "true" | "false" | "";
  mouRevisionDoc: string;
  mouRevisionDate: string;
  legalReviewResult: string;
  legalReviewDate: string;
  preAuthRequestDoc: string;
  preAuthRequestDate: string;
  preAuthApprovalDoc: string;
  preAuthApprovalDate: string;
  powerOfAttorneyDoc: string;
  powerOfAttorneyDate: string;
  isAuthorized: "true" | "false" | "";
  note: string;
};

export function toMouDetailDraft(row: MouRow): MouDetailDraft {
  const r = row.record;
  return {
    mouTemplate: r.mouTemplate ?? "",
    isEdited: r.isEdited === true ? "true" : r.isEdited === false ? "false" : "",
    mouRevisionDoc: r.mouRevisionDoc ?? "",
    mouRevisionDate: r.mouRevisionDate ?? "",
    legalReviewResult: r.legalReviewResult ?? "",
    legalReviewDate: r.legalReviewDate ?? "",
    preAuthRequestDoc: r.preAuthRequestDoc ?? "",
    preAuthRequestDate: r.preAuthRequestDate ?? "",
    preAuthApprovalDoc: r.preAuthApprovalDoc ?? "",
    preAuthApprovalDate: r.preAuthApprovalDate ?? "",
    powerOfAttorneyDoc: r.powerOfAttorneyDoc ?? "",
    powerOfAttorneyDate: r.powerOfAttorneyDate ?? "",
    isAuthorized: authorizationValue(r.isAuthorized),
    note: r.note ?? "",
  };
}

const TABS = [{ id: "details", label: "รายละเอียด" }, { id: "contacts", label: "ผู้ติดต่อ" }] as const;
type Tab = typeof TABS[number]["id"];

export function MouDetailDialog({
  company,
  dialogRef,
  onClose,
  onSave,
  onRenameCompany,
}: {
  company: MouRow | null;
  dialogRef: React.Ref<HTMLDialogElement>;
  onClose: () => void;
  /** โยน Error พร้อมข้อความเมื่อบันทึกไม่สำเร็จ แบบฟอร์มจะค้างค่าที่แก้ไว้ */
  onSave: (id: string, draft: MouDetailDraft) => Promise<boolean>;
  /** แก้ชื่อบริษัท (companies) - true เมื่อสำเร็จ */
  onRenameCompany: (companyId: number, input: CompanyInput) => Promise<boolean>;
}) {
  const {
    isEditing, saving, draft, saveMessage, saveError, saveFailed, hasUnsavedEdits, updateDraft,
    startEditing, cancelEditing, saveEditing,
    requestClose, handleCancel, handleBackdropClick,
  } = useRecordEditor<MouRow, MouDetailDraft>({ record: company, toDraft: toMouDetailDraft, onSave, onClose });
  const [tab, setTab] = useState<Tab>("details");
  const [renaming, setRenaming] = useState(false);
  // ที่วางหน้าต่างของ console (แก้ชื่อบริษัท แก้/ลบผู้ติดต่อ) ต้องอยู่ใน <dialog> นี้
  // ไม่งั้นจะโดน inert ตอน <dialog> เปิดอยู่ - ดู ModalPortalContext
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = tab === "details" ? "contacts" : "details";
    setTab(next);
    document.getElementById(`mou-tab-${next}`)?.focus();
  }

  const record = company?.record ?? null;
  const names = record ? mouCompanyNames(record) : null;
  const aliases = record ? mouAliases(record) : [];

  return (
    <dialog
      ref={dialogRef}
      className="mou-dialog"
      tabIndex={-1}
      aria-labelledby="mou-dialog-title"
      onCancel={handleCancel}
      onClick={handleBackdropClick}
    >
      {company && record && names ? (
        <div>
          <ModalPortalContext.Provider value={portalHost}>
            <div className="dialog-header mou-dialog-header">
              <div className="mou-dialog-heading">
                <h2 id="mou-dialog-title">{names.primary}</h2>
                {names.secondary && <p className="mou-dialog-subtitle">{names.secondary}</p>}
                <p className={`mou-dialog-aliases${aliases.length ? "" : " is-empty"}`}>{aliases.length ? aliases.join(", ") : "ไม่มีชื่อเล่น"}</p>
              </div>
              <div className="dialog-header-actions">
                <button className="secondary-button" type="button" onClick={() => setRenaming(true)} disabled={saving}>แก้ไขชื่อบริษัท</button>
                <button className="icon-button" type="button" onClick={requestClose} disabled={saving} aria-label="ปิดรายละเอียด" title="ปิดรายละเอียด">×</button>
              </div>
              <Link className="text-button mou-dialog-history" href={`/dashboard/companies?company=${encodeURIComponent(companyKey("mou", String(record.id)))}`}>ผู้ติดต่อและประวัติบริษัท →</Link>
            </div>

            <div className="mou-dialog-tabbar">
              <div className="io-subtabs" role="tablist" aria-label="ข้อมูล MOU">
                {TABS.map((item) => (
                  <button
                    key={item.id}
                    id={`mou-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    aria-controls={`mou-panel-${item.id}`}
                    tabIndex={tab === item.id ? 0 : -1}
                    disabled={isEditing && item.id !== "details"}
                    onKeyDown={onTabKey}
                    onClick={() => setTab(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {tab === "details" && !isEditing && <button className="secondary-button" type="button" onClick={startEditing}>แก้ไขข้อมูล</button>}
            </div>

            <div className="dialog-content" tabIndex={0}>
              <section id="mou-panel-details" role="tabpanel" aria-labelledby="mou-tab-details" hidden={tab !== "details"}>
                {isEditing && draft ? (
                  <MouDetailForm draft={draft} updateDraft={updateDraft} onSubmit={saveEditing} />
                ) : (
                  <MouDetailView record={record} />
                )}
                {saveMessage ? <p className={`edit-save-message${saveFailed ? " dataset-warning" : ""}`} role="status">{saveFailed ? "" : "✓ "}{saveMessage}</p> : null}
              </section>
              <section id="mou-panel-contacts" role="tabpanel" aria-labelledby="mou-tab-contacts" hidden={tab !== "contacts"}>
                {tab === "contacts" && <MouContactsTab companyId={record.companyId} />}
              </section>
            </div>
            {isEditing && <DialogEditFooter saving={saving} formId="mou-edit-form" onCancel={cancelEditing} dirty={hasUnsavedEdits} error={saveError} savedLabel="บันทึกลงฐานข้อมูลกลาง" />}

            {renaming && (
              <CompanyForm
                target={{ groupId: record.groupId, companyId: record.companyId, companyTh: record.companyTh, companyEn: record.companyEn, aliases: record.aliases }}
                title="แก้ไขชื่อบริษัท"
                onClose={() => setRenaming(false)}
                onSave={async (input) => {
                  const saved = await onRenameCompany(record.companyId, input);
                  if (saved) setRenaming(false);
                  return saved;
                }}
              />
            )}
            <ToastHost />
          </ModalPortalContext.Provider>
          <div ref={setPortalHost} className="mou-dialog-portal" />
        </div>
      ) : null}
    </dialog>
  );
}

function DetailItem({ label, value, empty = "ไม่ระบุ" }: { label: string; value: string | null; empty?: string }) {
  return <div className="detail-block"><span>{label}</span><strong className={value ? "" : "is-empty"}>{value ?? empty}</strong></div>;
}

/** เรียงตามที่ตกลง: เอกสารซ้าย วันที่ขวา เว้นระยะระหว่างกลุ่มให้อ่านง่าย */
function MouDetailView({ record }: { record: MouRecord }) {
  return <>
    <div className="mou-detail-groups">
      <div className="mou-detail-grid">
        <DetailItem label="Template MoU" value={filled(record.mouTemplate)} />
        <DetailItem label="การแก้ไข" value={record.isEdited === true ? "มีการแก้ไข" : record.isEdited === false ? "ไม่มีการแก้ไข" : null} />
        <DetailItem label="คพ.บันทึกขอตรวจแก้ MoU" value={filled(record.mouRevisionDoc)} />
        <DetailItem label="วันที่ขอตรวจแก้ MoU" value={formatMouDate(record.mouRevisionDate)} empty="ไม่ระบุวันที่" />
        <DetailItem label="อว.ผลพิจารณาจากศูนย์กฎหมาย" value={filled(record.legalReviewResult)} />
        <DetailItem label="วันที่ อว.ผลพิจารณาจากศูนย์กฎหมาย" value={formatMouDate(record.legalReviewDate)} empty="ไม่ระบุวันที่" />
      </div>
      <div className="mou-detail-grid">
        <DetailItem label="คพ.บันทึกส่งอนุมัติก่อนมอบอำนาจ" value={filled(record.preAuthRequestDoc)} />
        <DetailItem label="วันที่ส่งอนุมัติก่อนมอบอำนาจ" value={formatMouDate(record.preAuthRequestDate)} empty="ไม่ระบุวันที่" />
        <DetailItem label="อว.อนุมัติก่อนมอบอำนาจ" value={filled(record.preAuthApprovalDoc)} />
        <DetailItem label="วันที่ อว.อนุมัติก่อนมอบอำนาจ" value={formatMouDate(record.preAuthApprovalDate)} empty="ไม่ระบุวันที่" />
      </div>
      <div className="mou-detail-grid">
        <DetailItem label="คพ.ขอมอบอำนาจ" value={filled(record.powerOfAttorneyDoc)} />
        <DetailItem label="วันที่ขอมอบอำนาจ" value={formatMouDate(record.powerOfAttorneyDate)} empty="ไม่ระบุวันที่" />
        <DetailItem label="สถานะมอบอำนาจ" value={authorizationLabel(record.isAuthorized)} />
      </div>
    </div>
    <div className="detail-section note-section"><h3>หมายเหตุ</h3><p>{filled(record.note) ?? "ไม่ระบุ"}</p></div>
  </>;
}

function MouDetailForm({
  draft,
  updateDraft,
  onSubmit,
}: {
  draft: MouDetailDraft;
  updateDraft: <K extends keyof MouDetailDraft>(field: K, value: MouDetailDraft[K]) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}) {
  const text = (field: keyof MouDetailDraft, label: string, placeholder?: string): ReactNode => (
    <label><span>{label}</span><input value={draft[field]} onChange={(event) => updateDraft(field, event.target.value as never)} placeholder={placeholder} /></label>
  );
  const date = (field: keyof MouDetailDraft, label: string): ReactNode => (
    <MouDateField label={label} value={draft[field]} onChange={(value) => updateDraft(field, value as never)} />
  );
  return (
    <form id="mou-edit-form" className="course-edit-form mou-edit-form" onSubmit={onSubmit}>
      <div className="course-edit-grid">
        {text("mouTemplate", "Template MoU", "เช่น อว 64/00314")}
        <label><span>การแก้ไข</span><select value={draft.isEdited} onChange={(event) => updateDraft("isEdited", event.target.value as MouDetailDraft["isEdited"])}><option value="">ไม่ระบุ</option><option value="true">มีการแก้ไข</option><option value="false">ไม่มีการแก้ไข</option></select></label>
        {text("mouRevisionDoc", "คพ.บันทึกขอตรวจแก้ MoU")}
        {date("mouRevisionDate", "วันที่ขอตรวจแก้ MoU")}
        {text("legalReviewResult", "อว.ผลพิจารณาจากศูนย์กฎหมาย")}
        {date("legalReviewDate", "วันที่ อว.ผลพิจารณาจากศูนย์กฎหมาย")}
      </div>
      <div className="course-edit-grid">
        {text("preAuthRequestDoc", "คพ.บันทึกส่งอนุมัติก่อนมอบอำนาจ")}
        {date("preAuthRequestDate", "วันที่ส่งอนุมัติก่อนมอบอำนาจ")}
        {text("preAuthApprovalDoc", "อว.อนุมัติก่อนมอบอำนาจ")}
        {date("preAuthApprovalDate", "วันที่ อว.อนุมัติก่อนมอบอำนาจ")}
      </div>
      <div className="course-edit-grid">
        {text("powerOfAttorneyDoc", "คพ.ขอมอบอำนาจ")}
        {date("powerOfAttorneyDate", "วันที่ขอมอบอำนาจ")}
        <label><span>สถานะมอบอำนาจ</span><select value={draft.isAuthorized} onChange={(event) => updateDraft("isAuthorized", event.target.value as MouDetailDraft["isAuthorized"])}>{AUTHORIZATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      </div>
      <div className="course-edit-grid">
        <label className="edit-field-full"><span>หมายเหตุ</span><textarea value={draft.note} onChange={(event) => updateDraft("note", event.target.value)} rows={3} placeholder="รายละเอียดเพิ่มเติม" /></label>
      </div>
    </form>
  );
}

/**
 * แท็บผู้ติดต่อ: ผู้ประสานงาน (employees) กับผู้ติดต่อ (contacts) แยกกัน
 * การ์ดทั้งสองแบบเป็นแบบเดียวกับหน้า ผู้ติดต่อและบุคคลในบริษัท แก้และลบได้
 * จากตรงนี้เลย ข้อมูลมาจาก store เดียวกับหน้านั้น ตารางด้านหลังจึงเห็นการแก้ทันที
 */
function MouContactsTab({ companyId }: { companyId: number }) {
  const { employeesOf, companyContacts, syncing } = useConsole();
  const employees = employeesOf(companyId).filter((person) => person.status !== "pending");
  const contacts = companyContacts[companyId] ?? [];
  const loading = syncing === "initial" && employees.length === 0 && contacts.length === 0;

  return (
    <div className="mou-contacts-tab">
      <section className="mou-contacts-section" aria-labelledby="mou-coordinators-heading">
        <div className="section-heading-row"><h3 id="mou-coordinators-heading">ผู้ประสานงาน (ผู้ติดต่อในบริษัท)</h3><span className="panel-caption">{employees.length} คน</span></div>
        {employees.length ? (
          <div className="mou-person-list">
            {employees.map((person) => <ContactCard key={person.id} companyId={companyId} person={person} variant="staff" />)}
          </div>
        ) : <p className="mou-empty-note">{loading ? "กำลังอ่านรายชื่อ…" : "ยังไม่มีผู้ประสานงานของบริษัทนี้"}</p>}
      </section>
      <section className="mou-contacts-section" aria-labelledby="mou-contacts-heading">
        <div className="section-heading-row"><h3 id="mou-contacts-heading">ผู้ติดต่อ</h3><span className="panel-caption">{contacts.length} คน</span></div>
        {contacts.length ? (
          <div className="mou-person-list">
            {contacts.map((person) => <CompanyContactPersonCard key={person.id} companyId={companyId} person={person} />)}
          </div>
        ) : <p className="mou-empty-note">{loading ? "กำลังอ่านรายชื่อ…" : "ยังไม่มีผู้ติดต่อของบริษัทนี้"}</p>}
      </section>
    </div>
  );
}
