"use client";

import { lazy, useDeferredValue, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { ImportDataButton } from "@/components/groups/ImportDataButton";
import { DashboardModuleNav } from "@/features/dashboard/components/app-nav";
import { DeferredRecordDialog } from "@/features/dashboard/components/deferred-record-dialog";
import { EmptyResult } from "@/features/dashboard/components/empty-result";
import { FilterFields } from "@/features/dashboard/components/filter-fields";
import { FilterSummary } from "@/features/dashboard/components/filter-summary";
import { PageSections } from "@/features/dashboard/components/page-sections";
import { PAGE_SIZE, Pager } from "@/features/dashboard/components/pager";
import { PriorityKpi } from "@/features/dashboard/components/priority-kpi";
import { QueueFilterGroup } from "@/features/dashboard/components/queue-filter";
import { ResultAnnouncer } from "@/features/dashboard/components/result-announcer";
import { StatusToast, useStatusToast } from "@/features/dashboard/components/status-toast";
import { allowedValue, QUEUE_VALUES } from "@/features/dashboard/lib/filter-values";
import { display, formatNumber } from "@/features/dashboard/lib/format";
import {
  AUTHORIZATION_OPTIONS,
  authorizationLabel,
  authorizationTone,
  authorizationValue,
  contactDisplayName,
  docDateCell,
  employeeDisplayName,
  filled,
  mouAliases,
  mouCompanyNames,
  mouStatusCode,
  parseAuthorization,
  toMouRow,
  type MouRow,
} from "@/features/dashboard/lib/mou-api";
import { statusClass, type FilterValue, type SortOption } from "@/features/dashboard/lib/mou-presentation";
import { isPending, isSigned, nextAction, queueKind } from "@/features/dashboard/lib/mou-stats";
import { MOU_DOCUMENT_STATUSES, sortMouStatuses } from "@/features/dashboard/lib/mou-statuses";
import { QUEUE_META, queueRank, type QueueKind } from "@/features/dashboard/lib/queue";
import type { MouCompany } from "@/features/dashboard/lib/types";
import { useMouRecords } from "@/features/dashboard/lib/use-mou-records";
import { useRecordDialog } from "@/features/dashboard/lib/use-record-dialog";
import { useUrlFilters } from "@/features/dashboard/lib/use-url-filters";
import { companyService } from "@/lib/services/company";
import { describeError } from "@/lib/services/errors";
import { useConsole } from "@/store/console-store";
import type { CompanyInput, MouUpdate } from "@/types";
import type { MouDetailDraft } from "./mou-detail-dialog";

const MouDetailDialog = lazy(() => import("./mou-detail-dialog").then(module => ({ default: module.MouDetailDialog })));

/** ผู้ประสานงาน/ผู้ติดต่อที่แสดงในตารางได้สูงสุดกี่คน ที่เหลือเป็น +N */
const PEOPLE_SHOWN = 2;

export function MouDashboard() {
  const mou = useMouRecords();
  const { employeesOf, companyContacts, reloadEmployees, notify } = useConsole();
  const companies = useMemo(() => mou.records.map(toMouRow), [mou.records]);
  const { selected: selectedCompany, dialogRef, open: openCompany, close: closeCompany } = useRecordDialog(companies);
  const { toast, show: showToast, dismiss: dismissToast, holdTimer, resumeTimer } = useStatusToast();
  const [query, setQuery] = useState("");
  // Typing stays responsive as the row count grows; the list catches up.
  const deferredQuery = useDeferredValue(query);
  const [statusFilter, setStatusFilter] = useState<FilterValue>("all");
  const [templateFilter, setTemplateFilter] = useState<FilterValue>("all");
  const [revisedFilter, setRevisedFilter] = useState<FilterValue>("all");
  const [queueFilter, setQueueFilter] = useState<QueueKind | "all">("all");
  const [sortBy, setSortBy] = useState<SortOption>("default");

  /** ชื่อคนของแต่ละบริษัท (ผู้ประสานงานที่ตรวจแล้ว / ผู้ติดต่อ) ใช้ทั้งตารางและการค้นหา */
  const peopleOf = (companyId: number) => ({
    coordinators: employeesOf(companyId).filter((person) => person.status !== "pending").map(employeeDisplayName),
    contacts: (companyContacts[companyId] ?? []).map(contactDisplayName),
  });

  const statuses = useMemo(() => sortMouStatuses([...MOU_DOCUMENT_STATUSES, ...companies.map((company) => company.documentStatus)]), [companies]);
  const templates = useMemo(() => [...new Set(companies.map((company) => company.template).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "th")), [companies]);

  const filteredCompanies = useMemo(() => {
    const normalizedQuery = deferredQuery.trim().toLowerCase();
    return companies.filter((company) => {
      const r = company.record;
      const people = normalizedQuery ? [
        ...employeesOf(r.companyId).filter((person) => person.status !== "pending").map(employeeDisplayName),
        ...(companyContacts[r.companyId] ?? []).map(contactDisplayName),
      ] : [];
      const searchable = [r.companyTh, r.companyEn, ...company.shortNames, company.documentStatus, r.mouTemplate, r.mouRevisionDoc, r.legalReviewResult, r.preAuthRequestDoc, r.preAuthApprovalDoc, r.powerOfAttorneyDoc, r.note, ...people].filter(Boolean).join(" ").toLowerCase();
      const matchesQuery = !normalizedQuery || searchable.includes(normalizedQuery);
      const matchesStatus = statusFilter === "all" || company.documentStatus === statusFilter;
      const matchesTemplate = templateFilter === "all" || company.template === templateFilter;
      const matchesRevised = revisedFilter === "all" || company.revised === revisedFilter;
      const matchesQueue = queueFilter === "all" || (isPending(company) && queueKind(company) === queueFilter);
      return matchesQuery && matchesStatus && matchesTemplate && matchesRevised && matchesQueue;
    });
  }, [companies, companyContacts, deferredQuery, employeesOf, queueFilter, revisedFilter, statusFilter, templateFilter]);

  const total = filteredCompanies.length;
  const signed = filteredCompanies.filter(isSigned).length;
  const queueRef = useRef<HTMLElement>(null);
  const pending = filteredCompanies.filter(isPending);
  const revised = filteredCompanies.filter((company) => company.revised === "Y").length;
  const authorizationDone = filteredCompanies.filter((company) => company.record.isAuthorized === true).length;
  const signedRate = total ? Math.round((signed / total) * 100) : 0;
  const statusCounts = statuses.map((status) => [status, filteredCompanies.filter((company) => company.documentStatus === status).length] as const).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "th"));
  const maxStatusCount = Math.max(...statusCounts.map(([, count]) => count), 1);
  const queueCounts: Record<QueueKind, number> = {
    BLOCKED: pending.filter((company) => queueKind(company) === "BLOCKED").length,
    WAITING: pending.filter((company) => queueKind(company) === "WAITING").length,
    IN_PROGRESS: pending.filter((company) => queueKind(company) === "IN_PROGRESS").length,
  };
  const queueCompanies = [...pending].sort((left, right) => {
    const rank = (company: MouCompany) => queueRank(queueKind(company));
    return rank(left) - rank(right) || left.companyThai.localeCompare(right.companyThai, "th");
  });
  const hasFilters = Boolean(query.trim()) || statusFilter !== "all" || templateFilter !== "all" || revisedFilter !== "all" || queueFilter !== "all";

  useUrlFilters({
    q: query.trim(),
    status: statusFilter === "all" ? "" : statusFilter,
    template: templateFilter === "all" ? "" : templateFilter,
    revised: revisedFilter === "all" ? "" : revisedFilter,
    queue: queueFilter === "all" ? "" : queueFilter,
    sort: sortBy === "default" ? "" : sortBy,
  }, (found) => {
    if (found.q) setQuery(found.q);
    setStatusFilter(allowedValue(found.status, [...MOU_DOCUMENT_STATUSES]) ?? "all");
    if (found.template) setTemplateFilter(found.template);
    setRevisedFilter(allowedValue(found.revised, ["Y", "N"]) ?? "all");
    setQueueFilter(allowedValue(found.queue, QUEUE_VALUES) ?? "all");
    setSortBy(allowedValue(found.sort, ["default", "document_status", "next_action", "company"] as const) ?? "default");
  });
  const queueOrder = (company: MouCompany) => isSigned(company) ? 3 : queueKind(company) === "BLOCKED" ? 0 : queueKind(company) === "WAITING" ? 1 : 2;
  const displayCompanies = sortBy === "default" ? filteredCompanies : [...filteredCompanies].sort((left, right) => {
    if (sortBy === "next_action") return queueOrder(left) - queueOrder(right) || left.companyThai.localeCompare(right.companyThai, "th");
    if (sortBy === "company") return left.companyThai.localeCompare(right.companyThai, "th");
    return left.documentStatus.localeCompare(right.documentStatus, "th") || left.companyThai.localeCompare(right.companyThai, "th");
  });

  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(displayCompanies.length / PAGE_SIZE));
  const activePage = Math.min(page, pageCount);
  const pagedCompanies = pageCount > 1 ? displayCompanies.slice((activePage - 1) * PAGE_SIZE, activePage * PAGE_SIZE) : displayCompanies;

  // Any change to the filters puts the reader back at the first page; without
  // this a narrowed result set can land on a page that no longer exists.
  const pageScope = JSON.stringify([query, statusFilter, templateFilter, revisedFilter, queueFilter, sortBy]);
  const [previousPageScope, setPreviousPageScope] = useState(pageScope);
  if (previousPageScope !== pageScope) { setPreviousPageScope(pageScope); setPage(1); }

  const showFollowUps = () => {
    setQueueFilter("all");
    queueRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const resetFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setTemplateFilter("all");
    setRevisedFilter("all");
    setQueueFilter("all");
    setSortBy("default");
  };

  /** PATCH ช่องเดียวจากตาราง แล้วแจ้งผลด้วย toast ของหน้า */
  const patchRow = async (company: MouRow, patch: MouUpdate, success: string) => {
    const result = await mou.update(company.record.id, patch);
    showToast(result.ok ? success : result.message);
    return result.ok;
  };

  const updateCompanyDocumentStatus = (company: MouRow, label: string) => {
    const code = mouStatusCode(label);
    if (!code || code === company.record.documentStatus) return;
    void patchRow(company, { documentStatus: code }, `${company.companyThai} · สถานะเอกสารเป็น "${label}"`);
  };

  const updateCompanyAuthorization = (company: MouRow, value: string) => {
    const next = parseAuthorization(value);
    if (next === company.record.isAuthorized) return;
    void patchRow(company, { isAuthorized: next }, `${company.companyThai} · สถานะมอบอำนาจเป็น "${authorizationLabel(next)}"`);
  };

  const saveNote = (company: MouRow, note: string) =>
    patchRow(company, { note: note.trim() || null }, `${company.companyThai} · บันทึกหมายเหตุแล้ว`);

  /** ปุ่ม บันทึกการแก้ไข ของแท็บรายละเอียด - โยน Error ให้ฟอร์มแสดงข้อความของ server */
  const saveDetails = async (id: string, draft: MouDetailDraft) => {
    const company = companies.find((item) => item.id === id);
    if (!company) throw new Error("ไม่พบรายการนี้แล้ว กรุณาโหลดข้อมูลใหม่");
    const text = (value: string) => value.trim() || null;
    const date = (value: string) => value || null;
    const result = await mou.update(company.record.id, {
      mouTemplate: text(draft.mouTemplate),
      isEdited: draft.isEdited === "" ? null : draft.isEdited === "true",
      mouRevisionDoc: text(draft.mouRevisionDoc),
      mouRevisionDate: date(draft.mouRevisionDate),
      legalReviewResult: text(draft.legalReviewResult),
      legalReviewDate: date(draft.legalReviewDate),
      preAuthRequestDoc: text(draft.preAuthRequestDoc),
      preAuthRequestDate: date(draft.preAuthRequestDate),
      preAuthApprovalDoc: text(draft.preAuthApprovalDoc),
      preAuthApprovalDate: date(draft.preAuthApprovalDate),
      powerOfAttorneyDoc: text(draft.powerOfAttorneyDoc),
      powerOfAttorneyDate: date(draft.powerOfAttorneyDate),
      isAuthorized: parseAuthorization(draft.isAuthorized),
      note: text(draft.note),
    });
    if (!result.ok) throw new Error(result.message);
    notify({ kind: "success", message: `บันทึกข้อมูล MOU ของ ${company.companyThai} แล้ว` });
    return true;
  };

  const renameCompany = async (companyId: number, input: CompanyInput) => {
    try {
      await companyService.update(companyId, input);
      await mou.reload();
      notify({ kind: "success", message: "แก้ไขชื่อบริษัทเรียบร้อย" });
      return true;
    } catch (error) {
      notify({
        kind: "error",
        message: describeError(error, "แก้ไขชื่อบริษัทไม่สำเร็จ", {
          network: "แก้ไขชื่อบริษัทไม่สำเร็จ: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้",
          unknown: "แก้ไขชื่อบริษัทไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
        }),
      });
      return false;
    }
  };

  const ready = mou.loaded && !mou.loading;
  const connection = mou.loading ? "กำลังอ่านทะเบียน MOU…" : mou.error ? "อ่านข้อมูลไม่สำเร็จ" : mou.lastUpdated ? `อ่านข้อมูลล่าสุด ${new Date(mou.lastUpdated).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.` : "ยังไม่ได้รับข้อมูล";

  return (
    <div className="app-shell mou-shell" data-ready={ready}>
      <header className="topbar">
        <DashboardModuleNav />
      </header>

      <main id="main-content" tabIndex={-1} className="page-content">
        <div className="mou-workspace-toolbar">
          <PageSections />
          <div className="mou-toolbar-actions">
            <ImportDataButton
              className="secondary-button"
              onImported={() => { void mou.reload(); void reloadEmployees(); }}
            />
          </div>
        </div>
        <p className="panel-caption mou-connection" role="status"><span className={`tone-dot ${mou.error ? "tone-orange" : "tone-green"}`} aria-hidden="true" />ฐานข้อมูลกลาง · {connection}</p>
        {mou.error && <div className="mou-alert" role="alert"><strong>อ่านทะเบียน MOU ไม่สำเร็จ</strong><p>{mou.error}</p><button className="secondary-button" type="button" onClick={() => void mou.reload()}>ลองอ่านอีกครั้ง</button></div>}

        <section id="dashboard-overview" tabIndex={-1} className="intro-row">
          <div><h2>ภาพรวมคู่สัญญา MOU</h2><p className="intro-copy">สถานะเอกสาร งานตรวจแก้ และการมอบอำนาจจากทะเบียน MOU</p></div>
        </section>

        <section className="kpi-grid" aria-label="ตัวชี้วัด MOU">
          <PriorityKpi label="ต้องติดตาม" count={pending.length} counts={queueCounts} note="ดูรายการที่ต้องทำต่อ" onClick={showFollowUps} />
          <article className="kpi-card blue"><div className="kpi-topline"><span className="kpi-label">บริษัททั้งหมด</span><span className="kpi-context">ตามตัวกรอง</span></div><div className="kpi-value">{formatNumber(total)}</div><div className="kpi-note">คู่สัญญาที่อยู่ในทะเบียนนี้</div></article>
          <article className="kpi-card green"><div className="kpi-topline"><span className="kpi-label">ลงนามแล้ว</span><span className="kpi-context">{signedRate}%</span></div><div className="kpi-value">{formatNumber(signed)} / {formatNumber(total)}</div><span className="kpi-progress" role="progressbar" aria-label="สัดส่วน MOU ที่ลงนามแล้ว" aria-valuemin={0} aria-valuemax={100} aria-valuenow={signedRate}><i className="kpi-progress-fill green" style={{ width: `${signedRate}%` }} /></span><div className="kpi-note">พร้อมใช้เป็นข้อตกลงความร่วมมือ</div></article>
          <article className="kpi-card purple"><div className="kpi-topline"><span className="kpi-label">มอบอำนาจแล้ว</span><span className="kpi-context">{total ? Math.round((authorizationDone / total) * 100) : 0}%</span></div><div className="kpi-value">{formatNumber(authorizationDone)}</div><div className="kpi-note">จาก {formatNumber(total)} บริษัท</div></article>
          <article className="kpi-card orange"><div className="kpi-topline"><span className="kpi-label">อยู่ระหว่างแก้ไข</span><span className="kpi-context">{total ? Math.round((revised / total) * 100) : 0}%</span></div><div className="kpi-value">{formatNumber(revised)}</div><div className="kpi-note">รายการที่มีการแก้ไข</div></article>
        </section>

        <section id="dashboard-analysis" tabIndex={-1} className="analytics-grid">
          <article className="panel chart-panel"><div className="panel-heading"><div><p className="section-kicker">สัดส่วนสถานะ</p><h3>สถานะเอกสาร MOU</h3></div><span className="panel-caption">จาก {formatNumber(total)} บริษัท · กดแถบเพื่อกรอง</span></div><div className="bar-chart" aria-label="กราฟสถานะเอกสาร MOU">{statusCounts.length === 0 ? <EmptyResult message="ไม่มีบริษัทให้แสดงตามตัวกรองปัจจุบัน" hasFilters={hasFilters} onClear={resetFilters} /> : statusCounts.map(([status, count]) => <button className={`bar-row ${statusFilter === status ? "is-active" : ""}`} key={status} type="button" onClick={() => setStatusFilter(statusFilter === status ? "all" : status)} aria-pressed={statusFilter === status}><span className="bar-label"><span className={`tone-dot ${statusClass(status)}`} /> <span>{status}</span><strong>{formatNumber(count)} · {total ? Math.round((count / total) * 100) : 0}%</strong></span><span className="bar-track"><span className="bar-fill" style={{ width: `${(count / maxStatusCount) * 100}%` }} /></span></button>)}</div></article>
          <article className="panel chart-panel"><div className="panel-heading"><div><p className="section-kicker">ความคืบหน้า</p><h3>ความครบถ้วนของกระบวนการ</h3></div><span className="panel-caption">ตรวจจากทะเบียน MOU</span></div><div className="mou-process-summary">{[
            ["มี Template MoU", filteredCompanies.filter((company) => Boolean(company.template)), "blue"],
            ["มีผลพิจารณาจากศูนย์กฎหมาย", filteredCompanies.filter((company) => Boolean(company.legalReviewResult)), "purple"],
            ["มอบอำนาจแล้ว", filteredCompanies.filter((company) => company.record.isAuthorized === true), "green"],
            ["ลงนามแล้ว", filteredCompanies.filter(isSigned), "orange"],
          ].map(([label, items, tone]) => { const count = (items as MouRow[]).length; const percentage = total ? Math.round((count / total) * 100) : 0; return <div className="mou-process-summary-row" key={label as string}><span className={`legend-dot ${tone}`} /><span>{label as string}</span><strong>{formatNumber(count)}</strong><span className="mou-process-track"><i className={`mou-process-fill ${tone}`} style={{ width: `${percentage}%` }} /></span><small>{percentage}%</small></div>; })}</div></article>
        </section>

        <section id="dashboard-filters" tabIndex={-1} className="control-panel" aria-label="ตัวกรองข้อมูล MOU">
          <div className="control-heading"><div><h3>ค้นหาและกรองข้อมูล</h3></div><button className="text-button" type="button" onClick={resetFilters} disabled={!hasFilters}>ล้างตัวกรอง</button></div>
          <FilterFields activeCount={[statusFilter, templateFilter, revisedFilter].filter(value => value !== "all").length} search={<label className="search-field"><span>ค้นหาบริษัท ผู้ประสานงาน ผู้ติดต่อ หรือเลขที่เอกสาร</span><input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder="เช่น ชื่อบริษัท, ชื่อเล่นบริษัท, คพ.1003…" /></label>}>
            <label><span>สถานะเอกสาร</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">ทุกสถานะ</option>{statuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
            <label><span>Template MoU</span><select value={templateFilter} onChange={(event) => setTemplateFilter(event.target.value)}><option value="all">ทุก Template</option>{templates.map((template) => <option key={template} value={template}>{template}</option>)}</select></label>
            <label><span>มีการแก้ไข</span><select value={revisedFilter} onChange={(event) => setRevisedFilter(event.target.value)}><option value="all">ทุกสถานะการแก้ไข</option><option value="Y">มีการแก้ไข</option><option value="N">ไม่มีการแก้ไข</option></select></label>
          </FilterFields>
          <ResultAnnouncer message={`พบ ${formatNumber(total)} บริษัทตามตัวกรองปัจจุบัน`} />
          <FilterSummary
            summary={hasFilters ? `พบ ${formatNumber(total)} บริษัทตามตัวกรอง` : `แสดงทั้งหมด ${formatNumber(total)} บริษัท`}
            filters={[
              ...(query.trim() ? [{ label: "ค้นหา", value: query.trim(), onClear: () => setQuery("") }] : []),
              ...(statusFilter !== "all" ? [{ label: "สถานะ", value: statusFilter, onClear: () => setStatusFilter("all") }] : []),
              ...(templateFilter !== "all" ? [{ label: "Template", value: templateFilter, onClear: () => setTemplateFilter("all") }] : []),
              ...(revisedFilter !== "all" ? [{ label: "แก้ไข", value: revisedFilter === "Y" ? "มีการแก้ไข" : "ไม่มีการแก้ไข", onClear: () => setRevisedFilter("all") }] : []),
              ...(queueFilter !== "all" ? [{ label: "คิว", value: QUEUE_META[queueFilter].label, onClear: () => setQueueFilter("all") }] : []),
            ]}
          />
        </section>

        <section id="action-queue" tabIndex={-1} className="panel follow-up-panel" ref={queueRef} aria-labelledby="mou-queue-heading">
          <div className="panel-heading"><div><p className="section-kicker">งานที่ต้องทำ</p><h3 id="mou-queue-heading">รายการ MOU ที่ต้องติดตาม</h3></div><span className="count-chip">{formatNumber(pending.length)} รายการ</span></div>
          <QueueFilterGroup label="กรองระดับความเร่งด่วนของ MOU ที่ต้องติดตาม" value={queueFilter} counts={queueCounts} total={pending.length} onChange={setQueueFilter} />
          <div className="follow-up-list mou-follow-up-list">{queueCompanies.length ? queueCompanies.map((company) => { const meta = QUEUE_META[queueKind(company)]; return <button className="follow-up-item" key={company.id} type="button" onClick={(event) => openCompany(company.id, event.currentTarget)}><span className={`follow-up-icon ${meta.className}`} aria-hidden="true">{meta.icon}</span><span className="follow-up-copy"><span className={`follow-up-severity ${meta.className}`}>{meta.label}</span><strong>{company.companyThai}</strong><small>{company.companyEnglish ? `${company.companyEnglish} · ` : ""}{nextAction(company)}</small></span><span className="chevron" aria-hidden="true">›</span></button>; }) : <EmptyResult message="ไม่มีรายการ MOU ที่ต้องติดตามตามตัวกรองปัจจุบัน" hasFilters={hasFilters} onClear={resetFilters} />}</div>
        </section>

        <section id="dashboard-directory" tabIndex={-1} className="panel table-panel" aria-labelledby="mou-directory-heading" aria-busy={mou.loading}>
          <div className="panel-heading table-heading"><div><p className="section-kicker">รายการทั้งหมด</p><h3 id="mou-directory-heading">ทะเบียนบริษัทและสถานะเอกสาร</h3></div><div className="table-heading-actions"><label className="table-sort"><span>เรียงตาม</span><select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortOption)} aria-label="เรียงรายการบริษัท"><option value="default">ชื่อบริษัท (ค่าเริ่มต้น)</option><option value="next_action">งานที่ต้องทำก่อน</option><option value="document_status">สถานะเอกสาร</option><option value="company">ชื่อบริษัท</option></select></label><span className="panel-caption">{formatNumber(total)} รายการ</span></div></div>
          <div className="table-scroll-note">เลื่อนตารางซ้าย-ขวาได้ · บนมือถือจะแสดงเป็นการ์ด</div>
          <div className="table-wrap mou-table-wrap"><table className="mou-table"><caption className="sr-only">ทะเบียนบริษัทและสถานะ MOU</caption><thead><tr>
            <th scope="col">บริษัท</th>
            <th scope="col">สถานะเอกสาร</th>
            <th scope="col">Template MoU</th>
            <th scope="col">คพ.บันทึกขอตรวจแก้ MoU</th>
            <th scope="col">อว.ผลพิจารณาจากศูนย์กฎหมาย</th>
            <th scope="col">คพ.บันทึกส่งอนุมัติก่อนมอบอำนาจ</th>
            <th scope="col">อว.อนุมัติก่อนมอบอำนาจ</th>
            <th scope="col">คพ.ขอมอบอำนาจ</th>
            <th scope="col">ผู้ประสานงาน</th>
            <th scope="col">ผู้ติดต่อ</th>
            <th scope="col">หมายเหตุ</th>
            <th scope="col" className="mou-sticky-cell"><span className="sr-only">รายละเอียด</span></th>
          </tr></thead><tbody>{pagedCompanies.length ? pagedCompanies.map((company) => {
            const r = company.record;
            const names = mouCompanyNames(r);
            const aliases = mouAliases(r);
            const people = peopleOf(r.companyId);
            return <tr key={company.id}>
              <td className="mou-company-cell"><button className="course-link" type="button" onClick={(event) => openCompany(company.id, event.currentTarget)}><strong>{names.primary}</strong>{names.secondary && <span className="mou-company-secondary">{names.secondary}</span>}<span className={`mou-company-aliases${aliases.length ? "" : " is-empty"}`}>{aliases.length ? aliases.join(", ") : "ไม่มีชื่อเล่น"}</span></button></td>
              <td><select className={`status-select status-pill ${statusClass(company.documentStatus)}`} value={company.documentStatus} onChange={(event) => updateCompanyDocumentStatus(company, event.target.value)} aria-label={`อัปเดตสถานะเอกสาร MOU ของ ${company.companyThai}`}>{statuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></td>
              <td><span className="provider-name">{display(r.mouTemplate)}</span><small className={r.isEdited ? "mou-revised" : ""}>{r.isEdited ? "มีการแก้ไข" : "ไม่มีการแก้ไข"}</small></td>
              <td><DocDate {...docDateCell(r.mouRevisionDoc, r.mouRevisionDate, "ไม่ตรวจแก้")} /></td>
              <td><DocDate {...docDateCell(r.legalReviewResult, r.legalReviewDate, "ไม่มีผลพิจารณา")} /></td>
              <td><DocDate {...docDateCell(r.preAuthRequestDoc, r.preAuthRequestDate, "ไม่มี")} /></td>
              <td><DocDate {...docDateCell(r.preAuthApprovalDoc, r.preAuthApprovalDate, "ไม่มี")} /></td>
              <td><DocDate {...docDateCell(r.powerOfAttorneyDoc, r.powerOfAttorneyDate, "")} forceParts /><select className={`status-select status-pill mou-auth-select ${authorizationTone(r.isAuthorized)}`} value={authorizationValue(r.isAuthorized)} onChange={(event) => updateCompanyAuthorization(company, event.target.value)} aria-label={`อัปเดตสถานะมอบอำนาจของ ${company.companyThai}`}>{AUTHORIZATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></td>
              <td><PeopleCell names={people.coordinators} empty="ไม่มีผู้ประสานงาน" /></td>
              <td><PeopleCell names={people.contacts} empty="ไม่มีผู้ติดต่อ" /></td>
              <td className="mou-note-cell"><MouNoteCell key={`${r.id}:${r.updatedAt}`} note={r.note} companyName={company.companyThai} onSave={(note) => saveNote(company, note)} /></td>
              <td className="mou-sticky-cell"><button className="row-action" type="button" onClick={(event) => openCompany(company.id, event.currentTarget)} aria-label={`ดูรายละเอียด MOU ของ ${company.companyThai}`}>รายละเอียด</button></td>
            </tr>;
          }) : <tr><td colSpan={12}>{mou.loading && !mou.loaded ? <p className="empty-result" role="status">กำลังอ่านทะเบียน MOU…</p> : <EmptyResult message={companies.length ? "ไม่พบบริษัทที่ตรงกับตัวกรอง" : "ยังไม่มีข้อมูล MOU · เริ่มได้ด้วยปุ่มนำเข้าข้อมูล"} hasFilters={hasFilters} onClear={resetFilters} />}</td></tr>}</tbody></table></div>
          <div className="mobile-course-list mou-mobile-list">{pagedCompanies.length ? pagedCompanies.map((company) => { const r = company.record; const names = mouCompanyNames(r); const aliases = mouAliases(r); const people = peopleOf(r.companyId); return <article className="mobile-course-card" key={company.id}><div className="mobile-course-card-header"><button className="course-link mobile-course-link" type="button" onClick={(event) => openCompany(company.id, event.currentTarget)}><strong>{names.primary}</strong>{names.secondary && <span className="mou-company-secondary">{names.secondary}</span>}<span className={`mou-company-aliases${aliases.length ? "" : " is-empty"}`}>{aliases.length ? aliases.join(", ") : "ไม่มีชื่อเล่น"}</span></button><label className="mobile-status-field"><span>สถานะเอกสาร</span><select className={`status-select status-pill ${statusClass(company.documentStatus)}`} value={company.documentStatus} onChange={(event) => updateCompanyDocumentStatus(company, event.target.value)} aria-label={`อัปเดตสถานะเอกสาร MOU ของ ${company.companyThai}`}>{statuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label></div><div className="mobile-course-meta"><span>{filled(r.mouTemplate) ?? "ไม่ระบุ Template"}</span><span>ผู้ประสานงาน: {people.coordinators.slice(0, PEOPLE_SHOWN).join(", ") || "ไม่มี"}{people.coordinators.length > PEOPLE_SHOWN ? ` +${people.coordinators.length - PEOPLE_SHOWN}` : ""}</span><span>{r.isEdited ? "มีการแก้ไข" : "ไม่มีการแก้ไข"}</span></div><div className="mobile-status-fields"><label><span>สถานะมอบอำนาจ</span><select className={`status-select status-pill ${authorizationTone(r.isAuthorized)}`} value={authorizationValue(r.isAuthorized)} onChange={(event) => updateCompanyAuthorization(company, event.target.value)} aria-label={`อัปเดตสถานะมอบอำนาจของ ${company.companyThai}`}>{AUTHORIZATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label></div><div className="mobile-course-next"><span>งานถัดไป</span><strong>{isSigned(company) ? "ทุกขั้นตอนเสร็จแล้ว" : nextAction(company)}</strong></div><button className="row-action mobile-detail-action" type="button" onClick={(event) => openCompany(company.id, event.currentTarget)} aria-label={`ดูรายละเอียด MOU ของ ${company.companyThai}`}>ดูรายละเอียด</button></article>; }) : <EmptyResult message={companies.length ? "ไม่พบบริษัทที่ตรงกับตัวกรอง" : mou.loading ? "กำลังอ่านทะเบียน MOU…" : "ยังไม่มีข้อมูล MOU"} hasFilters={hasFilters} onClear={resetFilters} />}</div>
          <Pager page={activePage} pageCount={pageCount} total={displayCompanies.length} unit="บริษัท" onChange={setPage} />
        </section>
      </main>

      {selectedCompany && <DeferredRecordDialog dialogRef={dialogRef} onClose={closeCompany}><MouDetailDialog key={selectedCompany.id} company={selectedCompany} dialogRef={dialogRef} onClose={closeCompany} onSave={saveDetails} onRenameCompany={renameCompany} /></DeferredRecordDialog>}
      <StatusToast toast={toast} onDismiss={dismissToast} onHold={holdTimer} onResume={resumeTimer} />
    </div>
  );
}

/** ช่องเอกสาร + วันที่ ตามผลของ docDateCell - ไม่มีทั้งคู่แสดงข้อความว่างของคอลัมน์ */
function DocDate({ empty, doc, docMissing, date, dateMissing, forceParts = false }: ReturnType<typeof docDateCell> & { forceParts?: boolean }) {
  if (empty !== null && !forceParts) return <span className="mou-missing">{empty}</span>;
  return <>
    <span className={`mou-reference-cell${docMissing || !doc ? " mou-missing" : ""}`}>{doc ?? "ไม่ระบุ Template"}</span>
    <small className={dateMissing || !date ? "mou-missing" : ""}>{date ?? "ไม่ระบุวันที่"}</small>
  </>;
}

/** ชื่อสูงสุด PEOPLE_SHOWN คน ที่เหลือเป็น +N (ชื่อเต็มอยู่ใน title) */
function PeopleCell({ names, empty }: { names: string[]; empty: string }) {
  if (!names.length) return <span className="mou-missing">{empty}</span>;
  const shown = names.slice(0, PEOPLE_SHOWN);
  const rest = names.slice(PEOPLE_SHOWN);
  return <div className="mou-people-cell">
    {shown.map((name, index) => <span key={`${name}-${index}`}>{name}</span>)}
    {rest.length > 0 && <span className="mou-people-more" title={rest.join(", ")}>+{rest.length}</span>}
  </div>;
}

/**
 * หมายเหตุในตาราง: ดินสอเปิดช่องแก้ในเซลล์เลย ไม่ต้องเข้าหน้ารายละเอียด
 * (หน้ารายละเอียดยังแก้หมายเหตุได้เหมือนเดิม)
 */
function MouNoteCell({ note, companyName, onSave }: { note: string | null; companyName: string; onSave: (note: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note ?? "");
  const [saving, setSaving] = useState(false);
  const text = filled(note);

  async function save() {
    if (saving) return;
    if ((draft.trim() || null) === text) { setEditing(false); return; }
    setSaving(true);
    try {
      if (await onSave(draft)) setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return <div className="mou-note-editor">
      <textarea value={draft} rows={3} autoFocus disabled={saving} aria-label={`หมายเหตุของ ${companyName}`} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setDraft(note ?? ""); setEditing(false); } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); } }} />
      <div className="mou-note-actions">
        <button className="secondary-button" type="button" disabled={saving} onClick={() => { setDraft(note ?? ""); setEditing(false); }}>ยกเลิก</button>
        <button className="primary-button" type="button" disabled={saving} onClick={() => void save()}>{saving ? "กำลังบันทึก…" : "บันทึก"}</button>
      </div>
    </div>;
  }

  return <div className="mou-note-view">
    <span className={text ? "mou-note-text" : "mou-missing"} title={text ?? undefined}>{text ?? "ไม่มีหมายเหตุ"}</span>
    <button className="mou-note-edit" type="button" onClick={() => { setDraft(note ?? ""); setEditing(true); }} aria-label={`แก้ไขหมายเหตุของ ${companyName}`} title="แก้ไขหมายเหตุ"><Icon name="pencil" className="size-3.5" /></button>
  </div>;
}
