import { useEffect, useState } from "react";

const NO_REPORT_HOSPITALS = [];
import { apiFetch } from "../api/apiClient";
import Icon from "../components/Icon";
import ProvincialOverviewReport from "../components/ProvincialOverviewReport";
import BloodDemandShortageReport from "../components/BloodDemandShortageReport";
import WaitTimeReport from "../components/WaitTimeReport";
import ExpiryMonitoringReport from "../components/ExpiryMonitoringReport";
import BloodMovementHistoryReport from "../components/BloodMovementHistoryReport";
import BagJourneyReport from "../components/BagJourneyReport";
import HospitalIssueSummaryReport from "../components/HospitalIssueSummaryReport";
import RationalUseReport from "../components/RationalUseReport";
import RelativeDonorReport from "../components/RelativeDonorReport";
import IssuedUnusedReport from "../components/IssuedUnusedReport";
import BloodSourceReport from "../components/BloodSourceReport";
import ReorderReport from "../components/ReorderReport";
import EditHistoryReport from "../components/EditHistoryReport";

function Reports({ apiBaseUrl, currentUser, showToast }) {
  const [activeReport, setActiveReport] = useState("overview");
  const [fetchedReportHospitals, setReportHospitals] = useState([]);
  const isHubAdmin =
    String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  // ผู้ใช้ที่ไม่ใช่ HUB_ADMIN ไม่ใช้รายชื่อ รพ. ในตัวกรองรายงาน (คำนวณจาก role แทนการ setState ใน effect)
  const reportHospitals = isHubAdmin ? fetchedReportHospitals : NO_REPORT_HOSPITALS;

  // Use the hospital directory endpoint for report filters. The App-level `hospitals`
  // prop is populated from stock/summary and is not guaranteed to be a hospital directory.
  useEffect(() => {
    if (!isHubAdmin) return;

    let cancelled = false;
    apiFetch(`${apiBaseUrl}/api/BloodBank/hospitals`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((body) => {
        if (cancelled) return;
        const rows = Array.isArray(body) ? body : (body?.data || body?.items || []);
        setReportHospitals(rows.map((hospital) => ({
          id: hospital.id ?? hospital.Id ?? hospital.hospitalId ?? hospital.HospitalId,
          name: hospital.name ?? hospital.Name ?? hospital.hospitalName ?? hospital.HospitalName,
          type: hospital.type ?? hospital.Type ?? "",
        })).filter((hospital) => hospital.id != null && hospital.name));
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Error fetching report hospital directory:", error);
          setReportHospitals([]);
        }
      });

    return () => { cancelled = true; };
  }, [apiBaseUrl, isHubAdmin]);

  const reports = [
    {
      id: "overview",
      icon: "chart",
      title: "ภาพรวมสถานการณ์เลือดทั้งจังหวัด",
      description: "รายงานภาพรวมจำนวนเลือดคงเหลือ คำขอเลือด และสถานการณ์เลือดโรงพยาบาลเครือข่าย",
    },
    {
      id: "blood-requests",
      icon: "bloodDrop",
      title: "รายงานการขอเลือด",
      description: "สรุปจำนวนถุงที่ร้องขอเทียบกับที่อนุมัติ แยกตามหมู่เลือด ผลิตภัณฑ์ และโรงพยาบาล พร้อมแนวโน้มรายเดือน",
    },
    {
      id: "wait-time",
      icon: "stopwatch",
      title: "รายงานระยะเวลาการดำเนินการคำขอเลือด",
      description: "วิเคราะห์เวลาตั้งแต่ส่งคำขอ รับทราบ จัดสรร จัดส่ง จนถึงดำเนินการเสร็จสิ้น",
    },
    {
      id: "logistics",
      icon: "deliveryTruck",
      title: "เส้นทางถุงเลือด",
      description: "ค้นเลขถุงแล้วดูลำดับเหตุการณ์ตั้งแต่อนุมัติ ส่ง รับ จนใช้",
    },
    {
      id: "expiry-monitoring",
      icon: "calendar",
      title: "รายงานติดตามวันหมดอายุและการสูญเสียเลือด",
      description: "แยกเลือดใกล้หมดอายุ หมดอายุ หลักฐานการทำลาย และรายการที่ต้องตรวจสอบ",
    },
    {
      id: "blood-movement-history",
      icon: "clock",
      title: "รายงานประวัติการเคลื่อนไหวเลือด",
      description: "ตรวจสอบประวัติการเปลี่ยนแปลงตามข้อมูล BloodUnitHistory ที่บันทึกจริง",
    },
    {
      id: "hospital-issue-summary",
      icon: "documentScroll",
      title: "ใบสรุปปริมาณการจ่ายเลือด",
      description: "เอกสารประกอบการตรวจสอบหนังสือเรียกเก็บ แสดงยอดรายถุงแยกตามโรงพยาบาลปลายทาง",
    },
    {
      id: "rational-use",
      icon: "syringe",
      title: "ข้อมูลประกอบการใช้เลือดอย่างสมเหตุผล",
      description: "สัดส่วนคำขอสำรองคลังกับรายผู้ป่วย และการกระจายระดับ Hb ก่อนขอเลือด PRC",
    },
    {
      id: "relative-donors",
      icon: "family",
      title: "ญาติบริจาคทดแทน",
      description: "คำขอรายผู้ป่วยที่มีญาติบริจาคทดแทน ราย รพ. รายเดือน และตัวชี้วัดปี 2569",
    },
    {
      id: "issued-unused",
      icon: "package",
      title: "ถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้",
      description: "ถุงที่ HUB จ่ายออก แยกว่าให้ผู้ป่วยแล้ว เลยวันหมดอายุ หรือยังไม่มีบันทึกใช้ ราย รพ.ปลายทาง",
    },
    {
      id: "blood-sources",
      icon: "globe",
      title: "แหล่งที่มาของโลหิตจังหวัด",
      description: "การรับเลือดเข้าคลังแยกตามแหล่ง (รพ.ศูนย์ กาชาด และแหล่งอื่น) ทั้งรายถุงและไม่มีเลขถุง ราย รพ.",
    },
    {
      id: "reorders",
      icon: "alarmClock",
      title: "รายงาน Re-order ต่อเวลารับเลือด",
      description: "การต่อเวลารับเลือดของใบที่เลยกำหนดรับ แยกราย รพ. ผู้กด ระยะห่างจากกำหนดรับครั้งแรก และผลหลัง Re-order",
    },
    {
      id: "edit-history",
      icon: "pen",
      title: "รายงานประวัติการแก้ไข",
      description: "ใครแก้อะไร เมื่อไร เพราะอะไร ทั้งใบคำขอ ถุงเลือด การส่งขนส่ง รับเข้าคลัง การใช้เลือด แลกเปลี่ยน และปรับยอดคลัง",
    },
  ];

  const selected = reports.find((x) => x.id === activeReport) || reports[0];

  return (
    <div className={`tab-core crhrbu-reports-responsive${activeReport === "hospital-issue-summary" ? " his-report-active" : ""}`} style={{ padding: "20px" }}>
      <div className="report-page-heading" style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: 0, color: "#1e293b", fontSize: "20px" }}>
          <><Icon name="documentScroll" size={20} style={{ verticalAlign: "middle", marginRight: "6px" }} />รายงานต่างๆ</>
        </h2>
        <p style={{ margin: "6px 0 0", color: "#64748b", fontSize: "13px" }}>
          ศูนย์รวมรายงานสถานการณ์เลือด การติดตามวันหมดอายุ และประวัติการเคลื่อนไหว
        </p>
      </div>

      <div
        className="report-selector-grid"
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
            <div style={{ marginBottom: "8px", display: "flex", alignItems: "center" }}><Icon name={report.icon} size={25} /></div>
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
        className="report-active-panel"
        style={{
          background: "#fff",
          border: "1px solid #e2e8f0",
          borderRadius: "12px",
          padding: "24px",
          minHeight: "260px",
        }}
      >
        <div className="report-panel-heading" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
          <span style={{ display: "inline-flex", alignItems: "center" }}><Icon name={selected.icon} size={28} /></span>
          <div>
            <h3 style={{ margin: 0, color: "#1e293b" }}>{selected.title}</h3>
            <div style={{ fontSize: "12px", color: "#64748b" }}>{selected.description}</div>
          </div>
        </div>

        {activeReport === "overview" ? (
          <ProvincialOverviewReport
            onOpenReport={setActiveReport}
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
            showToast={showToast}
          />
        ) : activeReport === "blood-requests" ? (
          <BloodDemandShortageReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "expiry-monitoring" ? (
          <ExpiryMonitoringReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "blood-movement-history" ? (
          <BloodMovementHistoryReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
          />
        ) : activeReport === "wait-time" ? (
          <WaitTimeReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "logistics" ? (
          <BagJourneyReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "hospital-issue-summary" ? (
          <HospitalIssueSummaryReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "rational-use" ? (
          <RationalUseReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "relative-donors" ? (
          <RelativeDonorReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "issued-unused" ? (
          <IssuedUnusedReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "blood-sources" ? (
          <BloodSourceReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "reorders" ? (
          <ReorderReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : activeReport === "edit-history" ? (
          <EditHistoryReport
            apiBaseUrl={apiBaseUrl}
            currentUser={currentUser}
            hospitals={reportHospitals}
          />
        ) : (
          <div
            style={{
              border: "1px dashed #cbd5e1",
              borderRadius: "10px",
              padding: "45px 20px",
              textAlign: "center",
              background: "#f8fafc",
            }}
          >
            <div style={{ marginBottom: "10px", display: "flex", justifyContent: "center" }}><Icon name="clipboard" size={38} /></div>
            <div style={{ fontWeight: "bold", color: "#334155", marginBottom: "5px" }}>
              พื้นที่เตรียมรายงาน: {selected.title}
            </div>
            <div style={{ fontSize: "12px", color: "#64748b" }}>
              เมนูนี้เตรียมไว้สำหรับพัฒนารายงานในระยะถัดไป โดยยังไม่เปลี่ยนแปลงข้อมูลหรือ Business Logic ของระบบปัจจุบัน
            </div>
          </div>
        )}
      </div>
      <style>{`
        .crhrbu-reports-responsive {
          width: 100%;
          max-width: 100%;
          min-width: 0;
          box-sizing: border-box;
          overflow-wrap: anywhere;
        }
        .crhrbu-reports-responsive *,
        .crhrbu-reports-responsive *::before,
        .crhrbu-reports-responsive *::after {
          box-sizing: border-box;
        }
        .crhrbu-reports-responsive > .report-selector-grid {
          min-width: 0;
        }
        .crhrbu-reports-responsive button {
          min-width: 0;
          max-width: 100%;
          overflow-wrap: anywhere;
        }
        @media (max-width: 768px) {
          .crhrbu-reports-responsive {
            padding: 16px !important;
          }
          .crhrbu-reports-responsive > .report-selector-grid {
            grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)) !important;
            gap: 10px !important;
          }
          .crhrbu-reports-responsive > .report-active-panel {
            padding: 18px !important;
          }
          .crhrbu-reports-responsive h3 {
            font-size: 17px;
            overflow-wrap: anywhere;
          }
        }
        @media (max-width: 480px) {
          .crhrbu-reports-responsive {
            padding: 12px !important;
          }
          .crhrbu-reports-responsive > .report-selector-grid {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .crhrbu-reports-responsive > .report-active-panel {
            padding: 14px !important;
          }
          .crhrbu-reports-responsive > .report-active-panel > .hospital-issue-report {
            padding: 24px 12px !important;
          }
          .crhrbu-reports-responsive > .report-active-panel > .report-panel-heading {
            align-items: flex-start !important;
          }
        }
      `}</style>
    </div>
  );
}

export default Reports;
