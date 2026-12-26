"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { Icon } from "@/components/icons";
import { formatMouDate, parseIsoDate, THAI_MONTH_NAMES, toIsoDate, todayIsoDate } from "@/features/dashboard/lib/mou-api";

const WEEKDAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

/**
 * ช่องวันที่ของฟอร์ม MOU: เลือกจากปฏิทินเท่านั้น ไม่ต้องพิมพ์เอง
 *
 * กดไอคอนปฏิทินแล้วเปิดที่เดือนของวันที่ที่บันทึกไว้ (ไม่เคยระบุ -> เดือนนี้
 * โดยวันนี้ถูกเลือกไว้ก่อน) กดวันไหนก็ได้วันนั้น ปุ่ม × ล้างกลับเป็นไม่ระบุ
 * ค่าเป็น "YYYY-MM-DD" หรือ "" เหมือน API
 */
export function MouDateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const shown = formatMouDate(value);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      // ปิดปฏิทินอย่างเดียว ไม่ให้ <dialog> ข้างล่างถือว่าเป็นการปิดหน้ารายละเอียด
      event.preventDefault();
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="mou-date-field" ref={root}>
      <span id={labelId}>{label}</span>
      <div className="mou-date-control">
        <button type="button" className={`mou-date-display${shown ? "" : " is-empty"}`} aria-labelledby={labelId} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
          {shown ?? "ไม่ระบุวันที่"}
        </button>
        {value && (
          <button type="button" className="mou-date-clear" aria-label={`ล้าง${label}`} title="ล้างวันที่" onClick={() => { onChange(""); setOpen(false); }}>
            <Icon name="x" className="size-3.5" />
          </button>
        )}
        <button type="button" className="mou-date-trigger" aria-label={`เลือก${label}จากปฏิทิน`} title="เลือกจากปฏิทิน" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
          <Icon name="calendar" className="size-4" />
        </button>
      </div>
      {open && (
        <MouCalendar
          label={label}
          value={value}
          onPick={(picked) => { onChange(picked); setOpen(false); }}
        />
      )}
    </div>
  );
}

function MouCalendar({ label, value, onPick }: { label: string; value: string; onPick: (value: string) => void }) {
  const today = todayIsoDate();
  // ไม่เคยระบุ -> วันนี้คือค่าเริ่มต้นที่เลือกไว้ให้ก่อน
  const selected = value || today;
  const start = parseIsoDate(selected)!;
  const [view, setView] = useState({ year: start.year, month: start.month });
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    grid.current?.querySelector<HTMLButtonElement>("[data-selected=true]")?.focus();
  }, []);

  const firstWeekday = new Date(view.year, view.month, 1).getDay();
  const days = new Date(view.year, view.month + 1, 0).getDate();
  const selectedInView = start.year === view.year && start.month === view.month;
  const cells: (number | null)[] = [...Array(firstWeekday).fill(null), ...Array.from({ length: days }, (_, index) => index + 1)];

  function shift(months: number) {
    setView((current) => {
      const next = new Date(current.year, current.month + months, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    const focused = document.activeElement as HTMLButtonElement | null;
    const day = Number(focused?.dataset.day);
    if (!day) return;
    event.preventDefault();
    const target = new Date(view.year, view.month, day + step);
    if (target.getMonth() !== view.month || target.getFullYear() !== view.year) {
      setView({ year: target.getFullYear(), month: target.getMonth() });
    }
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${target.getDate()}"]`)?.focus());
  }

  return (
    <div className="mou-calendar" role="dialog" aria-label={`ปฏิทิน ${label}`}>
      <div className="mou-calendar-head">
        <button type="button" onClick={() => shift(-1)} aria-label="เดือนก่อนหน้า">‹</button>
        <strong>{THAI_MONTH_NAMES[view.month]} {view.year + 543}</strong>
        <button type="button" onClick={() => shift(1)} aria-label="เดือนถัดไป">›</button>
      </div>
      <div className="mou-calendar-grid" ref={grid} onKeyDown={onGridKey}>
        {WEEKDAYS.map((day) => <span key={day} className="mou-calendar-weekday">{day}</span>)}
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />;
          const iso = toIsoDate(view.year, view.month, day);
          const isSelected = iso === selected;
          return (
            <button
              key={iso}
              type="button"
              data-day={day}
              data-selected={isSelected}
              className={`mou-calendar-day${isSelected ? " is-selected" : ""}${iso === today ? " is-today" : ""}`}
              aria-pressed={isSelected}
              aria-label={formatMouDate(iso) ?? iso}
              tabIndex={(selectedInView ? isSelected : day === 1) ? 0 : -1}
              onClick={() => onPick(iso)}
            >
              {day}
            </button>
          );
        })}
      </div>
      <div className="mou-calendar-foot">
        <button type="button" className="text-button" onClick={() => onPick(today)}>วันนี้</button>
      </div>
    </div>
  );
}
