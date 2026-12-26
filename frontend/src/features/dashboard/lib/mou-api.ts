import type { Contact, Employee, MouDocumentStatusCode, MouRecord } from "@/types";
import type { MouCompany } from "./types";

/**
 * ตัวแปลระหว่างแถวของ mous (ภาษาของ API) กับสิ่งที่หน้า MOU แสดง
 *
 * สถานะเอกสารในฐานข้อมูลเป็นรหัสภาษาอังกฤษ ส่วน dashboard (ตัวกรอง กราฟ คิวงาน)
 * ทำงานกับป้ายภาษาไทยชุดเดียวกับชีตต้นฉบับ (mou-statuses.ts) ลำดับในนี้จึงต้อง
 * ตรงกับ MOU_DOCUMENT_STATUSES และกับ enum ฝั่ง backend
 */
export const MOU_STATUS_LABELS: Record<MouDocumentStatusCode, string> = {
  under_revision_by_chula_legal_counsel: "แก้ไขที่นิติกรจุฬาฯ",
  under_review_by_company_legal_counsel: "นิติกรบริษัท",
  authorization: "มอบอำนาจ",
  awaiting_mou_signing: "รอลงนาม",
  signed: "ลงนามแล้ว",
  signed_at_university_level: "ลงนามกับมหาวิทยาลัย",
  signed_affiliated_company: "ลงนามแล้ว (บ.ในเครือ)",
  internal_chula_unit: "หน่วยงานจุฬาฯ",
  declined_to_sign: "ปฏิเสธการลงนาม",
  not_yet_signed: "ยังไม่ได้ลงนาม",
};

const STATUS_CODES = new Map<string, MouDocumentStatusCode>(
  (Object.entries(MOU_STATUS_LABELS) as [MouDocumentStatusCode, string][]).map(([code, label]) => [label, code]),
);

export function mouStatusLabel(code: MouDocumentStatusCode | string): string {
  return MOU_STATUS_LABELS[code as MouDocumentStatusCode] ?? code;
}

export function mouStatusCode(label: string): MouDocumentStatusCode | null {
  return STATUS_CODES.get(label) ?? null;
}

/** mous.is_authorized: true = มอบอำนาจแล้ว, false = โดนยกเลิก, null = ไม่ระบุสถานะ */
export const AUTHORIZATION_OPTIONS = [
  { value: "true", label: "มอบอำนาจแล้ว" },
  { value: "false", label: "โดนยกเลิก" },
  { value: "", label: "ไม่ระบุสถานะ" },
] as const;

export function authorizationLabel(value: boolean | null): string {
  return value === true ? "มอบอำนาจแล้ว" : value === false ? "โดนยกเลิก" : "ไม่ระบุสถานะ";
}

export function authorizationValue(value: boolean | null): "true" | "false" | "" {
  return value === true ? "true" : value === false ? "false" : "";
}

export function parseAuthorization(value: string): boolean | null {
  return value === "true" ? true : value === "false" ? false : null;
}

export function authorizationTone(value: boolean | null): string {
  return value === true ? "tone-green" : value === false ? "tone-red" : "tone-neutral";
}

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/**
 * "YYYY-MM-DD" -> วัน เดือน ปี พ.ศ. อ่านเลขเองแทน new Date(iso) เพราะ Date
 * ตีความสตริงวันที่ล้วนเป็น UTC แล้วเวลาไทยอาจเลื่อนวันได้
 */
export function parseIsoDate(iso: string | null | undefined): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
}

export function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function formatMouDate(iso: string | null | undefined): string | null {
  const parts = parseIsoDate(iso);
  if (!parts) return null;
  return `${parts.day} ${THAI_MONTHS[parts.month]} ${parts.year + 543}`;
}

export const THAI_MONTH_NAMES = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

const blank = (value: string | null | undefined) => !value || value.trim() === "";
export const filled = (value: string | null | undefined): string | null => (blank(value) ? null : value!.trim());

/** ชื่อบริษัทตามกติกาของคอลัมน์ บริษัท: มีทั้งสองภาษา -> ไทยเป็นหลัก อังกฤษเป็นรอง */
export function mouCompanyNames(record: Pick<MouRecord, "companyTh" | "companyEn">): { primary: string; secondary: string | null } {
  const th = filled(record.companyTh);
  const en = filled(record.companyEn);
  return { primary: th ?? en ?? "ไม่ระบุชื่อบริษัท", secondary: th && en ? en : null };
}

export function mouAliases(record: Pick<MouRecord, "aliases">): string[] {
  return (record.aliases ?? []).map((alias) => alias.trim()).filter(Boolean);
}

/**
 * ช่องเอกสาร + วันที่ ของคอลัมน์ในตาราง
 *
 * ไม่มีทั้งคู่ -> ข้อความว่างของคอลัมน์นั้น (`empty`) แถวเดียว
 * มีอย่างใดอย่างหนึ่ง -> ช่องที่ขาดแสดง ไม่ระบุ Template / ไม่ระบุวันที่
 */
export function docDateCell(doc: string | null, date: string | null, empty: string): {
  empty: string | null;
  doc: string | null;
  docMissing: boolean;
  date: string | null;
  dateMissing: boolean;
} {
  const document = filled(doc);
  const shownDate = formatMouDate(date);
  if (!document && !shownDate) return { empty, doc: null, docMissing: true, date: null, dateMissing: true };
  return { empty: null, doc: document ?? "ไม่ระบุ Template", docMissing: !document, date: shownDate ?? "ไม่ระบุวันที่", dateMissing: !shownDate };
}

/** ชื่อผู้ประสานงาน: มีทั้งสองภาษา -> ไทย, มีภาษาเดียว -> ภาษานั้น, ตามด้วย (ชื่อเล่น) */
export function employeeDisplayName(person: Pick<Employee, "nameTh" | "nameEn" | "nickname">): string {
  const name = filled(person.nameTh) ?? filled(person.nameEn) ?? "ไม่ระบุชื่อ";
  const nickname = filled(person.nickname);
  return nickname ? `${name} (${nickname})` : name;
}

export function contactDisplayName(person: Pick<Contact, "name" | "nickname">): string {
  const name = filled(person.name) ?? "ไม่ระบุชื่อ";
  const nickname = filled(person.nickname);
  return nickname ? `${name} (${nickname})` : name;
}

/** แถวของ dashboard: รูปแบบ MouCompany เดิม (KPI กราฟ คิวงาน ใช้ต่อได้) + แถวจริงจาก API */
export type MouRow = MouCompany & { record: MouRecord };

export function toMouRow(record: MouRecord): MouRow {
  const names = mouCompanyNames(record);
  return {
    id: String(record.id),
    rowNumber: record.id,
    companyThai: names.primary,
    companyEnglish: filled(record.companyEn) ?? "",
    shortNames: mouAliases(record),
    documentStatus: mouStatusLabel(record.documentStatus),
    revised: record.isEdited ? "Y" : "N",
    template: filled(record.mouTemplate),
    revisionRequest: filled(record.mouRevisionDoc),
    revisionSentDate: formatMouDate(record.mouRevisionDate),
    legalReviewResult: filled(record.legalReviewResult),
    reviewStatus: "pending",
    authorizationRequest: filled(record.powerOfAttorneyDoc),
    authorizationSentDate: formatMouDate(record.powerOfAttorneyDate),
    authorizationStatus: record.isAuthorized === null ? null : authorizationLabel(record.isAuthorized),
    note: filled(record.note),
    coordinator: null,
    raw: {},
    record,
  };
}
