import type { Metadata } from "next";
import { MouDashboard } from "@/features/dashboard/components/mou-dashboard";

export const metadata: Metadata = {
  title: "NextLink · MOU",
  description: "Dashboard สำหรับติดตามสถานะ MOU และกระบวนการขอมอบอำนาจ",
};

/** ทะเบียน MOU อ่านจากตาราง mous ฝั่ง client (ต้องใช้ token ของผู้ใช้ที่ล็อกอิน) */
export default function MouPage() {
  return <MouDashboard />;
}
