import React, { useState } from "react";

function Reports({ apiBaseUrl, showToast }) {
  const [activeReport, setActiveReport] = useState("overview");

  const reports = [
    {
      id: "overview",
      icon: "📊",
      title: "ภาพรวมระบบ",
      description: "เตรียมพื้นที่สำหรับสรุปจำนวนคำขอ จ่ายเลือด รับเลือด และงานคงค้าง",
    },
    {
      id: "blood-requests",
      icon: "🩸",
      title: "รายงานการขอเลือด",
      description: "เตรียมสำหรับรายงานคำขอเลือดจากโรงพยาบาลเครือข่าย",
    },
    {
      id: "patient-refill",
      icon: "👤",
      title: "รายงาน Patient Refill",
      description: "เตรียมสำหรับรายงานการส่งเลือดให้ผู้ป่วยรายบุคคล และ Pickup Deadline",
    },
    {
      id: "inventory",
      icon: "📦",
      title: "รายงานคลังเลือด",
      description: "เตรียมสำหรับรายงานคงคลัง การรับเข้า การจ่าย และการคืนเลือด",
    },
    {
      id: "logistics",
      icon: "🚚",
      title: "รายงานการขนส่ง",
      description: "เตรียมสำหรับรายงาน Tracking และระยะเวลาการดำเนินงาน",
    },
  ];

  const selected = reports.find((x) => x.id === activeReport) || reports[0];

  return (
    <div className="tab-core" style={{ padding: "20px" }}>
      <div style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: 0, color: "#1e293b", fontSize: "20px" }}>
          📑 รายงานต่างๆ
        </h2>
        <p style={{ margin: "6px 0 0", color: "#64748b", fontSize: "13px" }}>
          ศูนย์รวมเมนูรายงานสำหรับพัฒนาต่อในอนาคต
        </p>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "14px",
          marginBottom: "20px",
        }}
      >
        {reports.map((report) => (
          <button
            key={report.id}
            type="button"
            onClick={() => setActiveReport(report.id)}
            style={{
              textAlign: "left",
              padding: "16px",
              borderRadius: "12px",
              border: activeReport === report.id ? "2px solid #2563eb" : "1px solid #e2e8f0",
              background: activeReport === report.id ? "#eff6ff" : "#fff",
              cursor: "pointer",
              boxShadow: "0 2px 6px rgba(15,23,42,0.04)",
            }}
          >
            <div style={{ fontSize: "25px", marginBottom: "8px" }}>{report.icon}</div>
            <div style={{ fontWeight: "bold", color: "#1e293b", marginBottom: "5px" }}>
              {report.title}
            </div>
            <div style={{ fontSize: "12px", color: "#64748b", lineHeight: 1.5 }}>
              {report.description}
            </div>
          </button>
        ))}
      </div>

      <div
        style={{
          background: "#fff",
          border: "1px solid #e2e8f0",
          borderRadius: "12px",
          padding: "24px",
          minHeight: "260px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
          <span style={{ fontSize: "28px" }}>{selected.icon}</span>
          <div>
            <h3 style={{ margin: 0, color: "#1e293b" }}>{selected.title}</h3>
            <div style={{ fontSize: "12px", color: "#64748b" }}>{selected.description}</div>
          </div>
        </div>

        <div
          style={{
            border: "1px dashed #cbd5e1",
            borderRadius: "10px",
            padding: "45px 20px",
            textAlign: "center",
            background: "#f8fafc",
          }}
        >
          <div style={{ fontSize: "38px", marginBottom: "10px" }}>📋</div>
          <div style={{ fontWeight: "bold", color: "#334155", marginBottom: "5px" }}>
            พื้นที่เตรียมรายงาน
          </div>
          <div style={{ fontSize: "12px", color: "#64748b" }}>
            เมนูนี้เตรียมไว้สำหรับพัฒนารายงานในระยะถัดไป โดยยังไม่เปลี่ยนแปลงข้อมูลหรือ Business Logic ของระบบปัจจุบัน
          </div>
        </div>
      </div>
    </div>
  );
}

export default Reports;
