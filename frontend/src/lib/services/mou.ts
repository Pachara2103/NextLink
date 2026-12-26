import { getJson, patchJson } from "@/lib/services/http";
import type { ListResponse, MouRecord, MouUpdate } from "@/types";

/**
 * ทะเบียน MoU (ตาราง mous) ของหน้า MOU ใน dashboard
 *
 * การแก้ทุกแบบใช้ PATCH เดียว ส่งเฉพาะช่องที่แก้: select สถานะในตาราง,
 * ดินสอแก้หมายเหตุ และปุ่ม แก้ไขข้อมูล ในหน้ารายละเอียด ต่างคนต่างส่งช่องของ
 * ตัวเอง จึงไม่ทับค่าที่อีกที่เพิ่งบันทึก ตอบกลับเป็นแถวที่แก้แล้วทั้งแถว
 */
export const mouService = {
  list: async (): Promise<MouRecord[]> => {
    const body = await getJson<ListResponse<MouRecord>>("/api/v1/mous");
    return body?.items ?? [];
  },

  update: (id: number, payload: MouUpdate) =>
    patchJson<MouRecord>(`/api/v1/mous/${id}`, payload),
};
