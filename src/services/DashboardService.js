// src/services/DashboardService.js
export const DashboardService = {
  // ดึงข้อมูลเริ่มต้นทั้งหมด (Stock, Tracking, Requests)
  fetchDashboardData: async (apiBaseUrl) => {
    const [stockRes, trackingRes, reqRes] = await Promise.all([
      fetch(`${apiBaseUrl}/api/BloodBank/stock/summary`),
      fetch(`${apiBaseUrl}/api/BloodBank/requests/tracking`),
      fetch(`${apiBaseUrl}/api/BloodBank/requests/all`), // เปลี่ยน Endpoint ให้ตรงกับของจริงที่ใช้ดึงรายการคำขอ
    ]);

    if (!stockRes.ok || !trackingRes.ok || !reqRes.ok) {
      throw new Error("Failed to fetch dashboard data");
    }

    return {
      stocks: await stockRes.json(),
      tracking: await trackingRes.json(),
      requests: await reqRes.json(),
    };
  },

  acknowledge: async (apiBaseUrl, requestId) => {
    const res = await fetch(
      `${apiBaseUrl}/api/BloodBank/requests/acknowledge/${requestId}`,
      { method: "POST" },
    );
    if (!res.ok) throw new Error("ไม่สามารถรับทราบคำขอได้");
    return res.json();
  },

  approve: async (apiBaseUrl, requestId, payload) => {
    const res = await fetch(
      `${apiBaseUrl}/api/BloodBank/requests/approve/${requestId}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  cancelRequest: async (apiBaseUrl, requestId) => {
    const res = await fetch(
      `${apiBaseUrl}/api/BloodBank/requests/cancel/${requestId}`,
      { method: "POST" },
    );
    if (!res.ok) throw new Error("ยกเลิกไม่สำเร็จ");
    return res.json();
  },

  reject: async (apiBaseUrl, requestId, reason) => {
    const res = await fetch(
      `${apiBaseUrl}/api/BloodBank/requests/reject/${requestId}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      },
    );
    if (!res.ok) throw new Error("ปฏิเสธคำขอไม่สำเร็จ");
    return res.json();
  },
};
