"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { describeError } from "@/lib/services/errors";
import { mouService } from "@/lib/services/mou";
import type { MouRecord, MouUpdate } from "@/types";

export type MouWriteResult = { ok: true; record: MouRecord } | { ok: false; message: string };

/**
 * ทะเบียน MoU จากตาราง mous: อ่านครั้งแรกตอน mount, อ่านใหม่เมื่อสั่ง และแก้
 * ทีละแถวด้วย PATCH แล้วเอาแถวที่ server ตอบกลับมาแทนที่ในรายการ - หน้าจอจึง
 * แสดงค่าที่บันทึกจริงเสมอ ไม่ใช่ค่าที่เดาเอาเอง
 */
export function useMouRecords() {
  const [records, setRecords] = useState<MouRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  // ผลของการอ่านที่เก่ากว่าต้องไม่ทับผลของการอ่านที่ใหม่กว่า
  const ticket = useRef(0);

  const reload = useCallback(async () => {
    const id = ++ticket.current;
    setLoading(true);
    try {
      const items = await mouService.list();
      if (id !== ticket.current) return;
      setRecords(items);
      setLoaded(true);
      setError(null);
      setLastUpdated(new Date().toISOString());
    } catch (cause) {
      if (id !== ticket.current) return;
      setError(describeError(cause, "อ่านทะเบียน MOU ไม่สำเร็จ", {
        network: "อ่านทะเบียน MOU ไม่สำเร็จ: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้",
        unknown: "อ่านทะเบียน MOU ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      }));
    } finally {
      if (id === ticket.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // เรียกครั้งแรกหลัง mount - setState เกิดหลัง await จึงไม่ใช่ setState ใน effect ตรง ๆ
    const start = setTimeout(() => void reload(), 0);
    return () => clearTimeout(start);
  }, [reload]);

  const update = useCallback(async (id: number, patch: MouUpdate): Promise<MouWriteResult> => {
    try {
      const record = await mouService.update(id, patch);
      setRecords((current) => current.map((item) => (item.id === record.id ? record : item)));
      return { ok: true, record };
    } catch (cause) {
      return {
        ok: false,
        message: describeError(cause, "บันทึกข้อมูล MOU ไม่สำเร็จ", {
          network: "บันทึกข้อมูล MOU ไม่สำเร็จ: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้",
          unknown: "บันทึกข้อมูล MOU ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
        }),
      };
    }
  }, []);

  return { records, loaded, loading, error, lastUpdated, reload, update };
}
