/**
 * ตาราง mous ตามที่ API ส่งมา - เขียนมือไว้ก่อน เหมือน contact.ts
 *
 * ตรงกับ backend/schemas/mou.py (MouRecord / MouUpdate) ทุกช่อง เมื่อรัน
 * `npm run gen:api` กับ backend ที่มี /mous แล้ว เปลี่ยน types/index.ts ให้ชี้ไปที่
 * Schemas["MouRecord"] / Schemas["MouUpdate"] แล้วลบไฟล์นี้ได้เลย
 */

/** mous.document_status - ค่าตาม CHECK ของคอลัมน์ (schemas/enums.py::DocumentStatus) */
export type MouDocumentStatusCode =
  | "under_revision_by_chula_legal_counsel"
  | "under_review_by_company_legal_counsel"
  | "authorization"
  | "awaiting_mou_signing"
  | "signed"
  | "signed_at_university_level"
  | "signed_affiliated_company"
  | "internal_chula_unit"
  | "declined_to_sign"
  | "not_yet_signed";

/** หนึ่งแถวของ GET /mous - แถวของ mous พร้อมชื่อบริษัท วันที่เป็น "YYYY-MM-DD" */
export interface MouRecord {
  id: number;
  companyId: number;
  documentStatus: MouDocumentStatusCode;
  /** true = มอบอำนาจแล้ว, false = โดนยกเลิก, null = ไม่ระบุสถานะ */
  isAuthorized: boolean | null;
  isEdited: boolean | null;
  mouTemplate: string | null;
  mouRevisionDoc: string | null;
  mouRevisionDate: string | null;
  legalReviewResult: string | null;
  legalReviewDate: string | null;
  preAuthRequestDoc: string | null;
  preAuthRequestDate: string | null;
  preAuthApprovalDoc: string | null;
  preAuthApprovalDate: string | null;
  powerOfAttorneyDoc: string | null;
  powerOfAttorneyDate: string | null;
  note: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  companyTh: string | null;
  companyEn: string | null;
  aliases: string[] | null;
  groupId: string | null;
}

/** body ของ PATCH /mous/{id} - ส่งเฉพาะช่องที่แก้ ช่องที่เป็น null คือล้างค่า */
export type MouUpdate = Partial<
  Omit<
    MouRecord,
    | "id"
    | "companyId"
    | "createdAt"
    | "updatedAt"
    | "companyTh"
    | "companyEn"
    | "aliases"
    | "groupId"
  >
>;
