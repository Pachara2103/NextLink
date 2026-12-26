/**
 * The names the console uses for the API's shapes.
 *
 * Nothing here declares a field. `api.ts` is generated from the backend's
 * /openapi.json (`npm run gen:api`), so a Pydantic model in backend/schemas/ is
 * the only place a employee's or a company's fields are written down — this
 * file just gives those generated shapes short names to import.
 */

import type { components } from "./api";

type Schemas = components["schemas"];

// --- resources -----------------------------------------------------------

/**
 * One LINE group merged with the company row it points at.
 *
 * Merged **here**, not by the API: `line_groups` is in `line_db` and
 * `companies` in `nl_db`, so there is no join to do it server-side.
 * `GET /line/groups` returns the LINE half (`LineGroup`) and
 * `GET /companies` the company half; `lineService.getGroupLines()` puts them
 * together. See `./line.ts`.
 */
export type { GroupLine, LineGroup } from "./line";

/**
 * The same join read company-first: one entry per **company**, with the LINE
 * group it points at folded in and `groupId` nullable. What the cards on
 * กลุ่มไลน์และบริษัท render, so that a company with no group yet still has a
 * card there. See `./line.ts`.
 */
export type { CompanyLine } from "./line";

/** A company row as `GET /companies` returns it. */
export type Company = Schemas["Company"];

/** Body of both company writes — the create and the rename take the same one. */
export type CompanyInput = Schemas["CompanyName"];

/**
 * What a company-scoped button needs to know about the card it sits on — the
 * company id and the names for its dialog's subtitle. Both `GroupLine` and
 * `CompanyLine` satisfy it, so the same buttons serve group-keyed and
 * company-keyed cards.
 */
export interface CompanyRef {
  companyId?: number | null;
  companyTh?: string | null;
  companyEn?: string | null;
  displayName?: string | null;
}

/**
 * คำตอบของ `POST /companies/import` (backend/schemas/mou.py::ImportResult)
 *
 * เขียนมือไว้ก่อน เพราะ api.ts ยังไม่ได้ gen ใหม่ — รัน `npm run gen:api`
 * ตอน backend เปิดอยู่ แล้วเปลี่ยนสองตัวนี้เป็น Schemas["ImportResult"] /
 * Schemas["ImportRowError"] ได้เลย
 */
export interface ImportRowError {
  /** ค่าในคอลัมน์ No ของไฟล์ (ไม่มีก็เป็น "(แถว N ใน excel)") */
  no: string;
  message: string;
}
export interface ImportResult {
  total: number;
  success: number;
  failed: ImportRowError[];
}

/**
 * A employee row as `GET /employees` returns it.
 *
 * Keyed to a **company**, not to a LINE group: `employees.company_id` is the FK
 * the table actually carries, and a group reaches its people through the
 * company row it points at (`GroupLine.companyId`). There is no `groupId` on
 * this shape to join on.
 */
export type Employee = Schemas["Employee"];

/**
 * Body of every employee write — `POST /employees`, `PUT /employees/{id}` and
 * `PUT /employees/{id}/sync` all take the same one.
 *
 * The seven editable fields plus the two the row cannot exist without: which
 * company the person belongs to, and what state they are in. Only `id` and the
 * timestamps are the server's, which is why the client still never has to strip
 * anything off a read model before sending it.
 */
export type EmployeeUpdate = Schemas["EmployeeBase"];

/** Same body, under the name that reads right at the create call site. */
export type EmployeeCreate = Schemas["EmployeeBase"];

/** The activity a employee is attached to. Closed set, enforced in Python. */
export type RelevantType = Schemas["RelevantType"];

/** One note joined with the company and person names needed to render it. */
export type Note = Schemas["Note"];

/** Body of both note writes — POST /notes and PUT /notes/{id} take the same one. */
export type NoteInput = Schemas["NoteCreate"];

export type NoteType = Schemas["NoteType"];
export type NoteSource = Schemas["NoteSource"];
export type Sentiment = Schemas["Sentiment"];

/**
 * `employees.status`. One value means "not reviewed yet" (`pending`); the other
 * four are where a person stands at the company once they have been. There is
 * no `approved` / `declined` any more — an approval writes `active`, and a
 * decline deletes the row.
 */
export type ContactStatus = Schemas["ContactStatus"];

/** The four states a reviewed employee can be in — everything but `pending`. */
export type EmployeeStatus = Exclude<ContactStatus, "pending">;

/**
 * Company contacts — the people we know *at* a company, entered by hand.
 * Nothing to do with Employee, which is what the extraction pass produces
 * from LINE chat. Hand-written for now; see the note in `contact.ts`.
 */
export type {
  Contact,
  ContactCreate,
  ContactPersonStatus,
  ContactRole,
  ContactUpdate,
} from "./contact";

/** ตาราง mous (หน้า MOU ใน dashboard) - เขียนมือไว้ก่อน ดู `./mou.ts` */
export type { MouDocumentStatusCode, MouRecord, MouUpdate } from "./mou";

/** One press of "อัปเดตข้อมูล", as `GET /line/update_logs` returns it. */
export type { UpdateLog } from "./line";

/** ร่างผลสรุปของกลุ่มที่ยังไม่ผูกบริษัท — see `types/line.ts`. */
export type {
  CommitDraftRequest,
  CommitDraftResult,
  CompanyCandidate,
  ContactMatch,
  CoordinatorAction,
  CoordinatorDecision,
  DraftComparison,
  DraftContact,
  LineSummaryDraft,
} from "./line";

// --- elective planner ----------------------------------------------------

/**
 * The wire shapes of "จัดตารางวิชาเลือก".
 *
 * These are the API's words, not the planner's: an `Elective` has a numeric id
 * and a `companyId`, where a `PlanCourse` has a string id and a `provider`
 * name. Nothing outside `features/elective-plan/lib/plan-api.ts` should see
 * both vocabularies — that file is the only translator, so a field that moves
 * moves in one place.
 *
 * Hand-written for now; see the note at the top of `elective.ts`.
 */
export type {
  DeliveryMode,
  DoneStatus,
  Elective,
  ElectiveChecklist,
  ElectiveChecklistUpdate,
  ElectivePerson,
  ElectivePlan,
  ElectiveRoom,
  ElectiveRoomBlock,
  ElectiveRoomWrite,
  ElectiveSession,
  ElectiveSessionWrite,
  ElectiveSlot,
  ElectiveTerm,
  ElectiveTermCreate,
  ElectiveWrite,
  ReceiptStatus,
  RoomType,
  SessionSource,
  TermStatus,
} from "./elective";

/**
 * คุณขวัญใจ — one turn of a conversation, and the progress of one run.
 * Hand-written for now; see the note at the top of `agent.ts`.
 */
export type {
  AgentEvent,
  AgentHandlers,
  AgentStep,
  AgentStepState,
  ChatMessage,
  ChatRole,
  ChatStatus,
  ChatThread,
  ChatThreadHistory,
} from "./agent";

// --- auth ----------------------------------------------------------------

/**
 * The signed-in user as the console shows them. UserProfile, not AuthUser:
 * AuthUser is only what the bearer token proves, and displayName can change
 * while a token is still valid, so the profile is what /auth/me reads back.
 */
export type AuthUser = Schemas["UserProfile"];
export type ProfileUpdate = Schemas["ProfileUpdate"];
export type LoginRequest = Schemas["LoginRequest"];
export type LoginResponse = Schemas["LoginResponse"];

// --- envelopes -----------------------------------------------------------

/**
 * Every list endpoint answers with this one shape, so unwrapping is `.items`
 * everywhere instead of a different key per resource. Written generically
 * because FastAPI emits one concrete `ListResponse_X_` per element type.
 */
export interface ListResponse<T> {
  items: T[];
  total?: number | null;
}

/** Every write that has nothing to return answers with this. */
export type StatusResponse = Schemas["StatusResponse"];

// --- UI-only -------------------------------------------------------------

export type {
  GroupLayout,
  PanelKey,
  PeopleSearchMode,
  SortOption,
  SyncScope,
  Toast,
  ToastItem,
  ToastKind,
} from "./ui";
