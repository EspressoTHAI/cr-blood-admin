import { apiFetch } from "../api/apiClient";
import { RefillPagination, RefillStepCell, RefillSummaryCards } from "../components/RefillStatus";
import RefillAcknowledgeModal from "../components/RefillAcknowledgeModal";
import RefillAppointmentSlip from "../components/RefillAppointmentSlip";
import RefillSlipSizeModal from "../components/RefillSlipSizeModal";
import { loadSlipSize, resolveSlipPage, saveSlipSize } from "../components/refillSlipSize";
import { REFILL_CARDS, formatPhone, formatThaiDate, isMyRefillTask, matchesRefillCard } from "../components/refillStage";
import { useState, useEffect, useEffectEvent } from "react";
import * as XLSX from "xlsx";
import Icon from "../components/Icon";
import {
  DEFAULT_BLOOD_PRODUCTS,
  fetchBloodProducts,
  getBloodProductLabel,
  getDefaultProductCode,
  matchProductCode,
} from "../api/bloodProductsApi";

// ตั้งขนาดหน้ากระดาษของใบนัด (สร้าง <style> ใน <head>; ใบนำส่ง พขร. ใช้ @page A4 แนวนอนจาก style ของหน้า)
// ความยาวแบบ "ตามเนื้อหา" วัดจากความสูงของใบนัดจริงที่ความกว้างกระดาษนั้น แล้วบวกระยะเผื่อ
function applySlipPageStyle(page) {
  const id = "prf-slip-page-style";
  let el = document.getElementById(id);
  if (!page) {
    if (el) el.remove();
    return;
  }
  let heightMm = page.height;
  const doc = document.getElementById("printable-refill-doc");
  if (!heightMm && doc) {
    const prev = doc.getAttribute("style") || "";
    doc.setAttribute(
      "style",
      `display:block;position:absolute;left:-10000px;top:0;width:${page.width - page.margin * 2}mm;visibility:hidden;`
    );
    const px = doc.getBoundingClientRect().height;
    doc.setAttribute("style", prev);
    heightMm = Math.ceil((px * 25.4) / 96 + page.margin * 2 + 3);
  }
  if (!heightMm) heightMm = 297;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  // จำกัด html/body ให้เท่าหน้ากระดาษ: ส่วนอื่นของโปรแกรม (ซ่อนด้วย visibility) จะไม่ดันให้เกิดหน้าว่าง
  // และไม่ทำให้ Chrome ย่อทั้งหน้าเพื่อให้พอดีความกว้าง (ตัวอักษรบนใบเสร็จจะเล็กลง)
  const innerW = page.width - page.margin * 2;
  const innerH = heightMm - page.margin * 2;
  el.textContent = `@media print {
    @page { size: ${page.width}mm ${heightMm}mm; margin: ${page.margin}mm; }
    html, body { width: ${innerW}mm !important; min-width: 0 !important; height: ${innerH}mm !important; overflow: hidden !important; }
    #printable-refill-doc { position: fixed !important; left: 0 !important; top: 0 !important; width: ${innerW}mm !important; }
  }`;
}

function PatientRefillView({ user, hospitals, apiBaseUrl, showToast }) {
  // 'inbox' | 'outbox' | 'create'
  const [activeTab, setActiveTab] = useState("inbox");
  const [refillList, setRefillList] = useState([]);
  const [outboxList, setOutboxList] = useState([]); // 🎯 รายการประวัติส่งออก (Outbox)
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedIdsForExport, setSelectedIdsForExport] = useState([]);

  // ข้อมูลเพิ่มเติม (เบอร์โทร / วันที่รับเลือด) ใช้ได้เมื่อติดตั้ง Scripts/003 แล้ว
  const [detailsAvailable, setDetailsAvailable] = useState(false);
  // Card ที่เลือกกรองรายการ (key ใน REFILL_CARDS) / รายการที่กำลังกดรับทราบ / เอกสารที่จะพิมพ์
  const [cardFilter, setCardFilter] = useState(null);
  const [ackItem, setAckItem] = useState(null);
  const [printMode, setPrintMode] = useState("handover"); // "handover" = ใบนำส่ง พขร. | "slip" = ใบนัดผู้ป่วย
  const [slipItem, setSlipItem] = useState(null);
  // ขนาดกระดาษใบนัด (A5 / ใบเสร็จ 80 มม. / กำหนดเอง) + รายการที่กำลังเลือกขนาด
  const [slipSize, setSlipSize] = useState(() => loadSlipSize());
  const [slipSizeItem, setSlipSizeItem] = useState(null);
  const slipPage = resolveSlipPage(slipSize);
  // แบ่งหน้าตาราง (แยกหน้าของแต่ละแท็บ ใช้จำนวนแถวต่อหน้าร่วมกัน)
  const [outboxPage, setOutboxPage] = useState(1);
  const [inboxPage, setInboxPage] = useState(1);
  const [refillPageSize, setRefillPageSize] = useState(20);

  // 🎯 Filter สำหรับ Inbox และ Outbox
  const [filterStartDate, setFilterStartDate] = useState("");
  const [filterEndDate, setFilterEndDate] = useState("");
  const [filterHospitalId, setFilterHospitalId] = useState(""); // 🎯 Filter โรงพยาบาลปลายทาง

  // 🎯 Modal สำหรับบันทึกการจ่ายเลือด (HUB_ADMIN)
  const [selectedItemForDispense, setSelectedItemForDispense] = useState(null);
  const [dispenseData, setDispenseData] = useState({
    bagNumbers: "",
    dispensedDate: new Date().toISOString().split("T")[0],
  });

  // 🎯 Modal สำหรับบันทึกการให้เลือดผู้ป่วย (รพ.ปลายทาง)
  const [selectedItemForTransfuse, setSelectedItemForTransfuse] =
    useState(null);
  const [transfuseData, setTransfuseData] = useState({
    transfusedDate: new Date().toISOString().split("T")[0],
  });

  // 🎯 Modal แสดง Tracking Timeline
  const [trackingItem, setTrackingItem] = useState(null);

  // สั่งพิมพ์หลังเอกสารที่เลือก (ใบนำส่ง / ใบนัด) แสดงผลแล้ว
  const [printRequest, setPrintRequest] = useState(0);
  useEffect(() => {
    if (printRequest === 0) return undefined;
    let cancelled = false;
    // ฟอนต์ TH Sarabun New ถูกใช้เฉพาะตอนพิมพ์ เบราว์เซอร์จึงยังไม่โหลดไว้
    // ต้องโหลดให้เสร็จก่อนเปิดหน้าต่างพิมพ์ ไม่เช่นนั้นครั้งแรกจะได้ฟอนต์สำรอง (รอไม่เกิน 2 วินาที)
    const loadPrintFonts = document.fonts?.load
      ? Promise.all([
          document.fonts.load('16pt "TH Sarabun New"', "ก"),
          document.fonts.load('bold 16pt "TH Sarabun New"', "ก"),
        ]).catch(() => null)
      : Promise.resolve();
    const timeout = new Promise((resolve) => window.setTimeout(resolve, 2000));
    Promise.race([loadPrintFonts, timeout]).then(() => {
      if (cancelled) return;
      applySlipPageStyle(printMode === "slip" ? slipPage : null);
      window.setTimeout(() => window.print(), 50);
    });
    return () => {
      cancelled = true;
    };
  }, [printRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // Check สิทธิ์ว่าเป็น HUB_ADMIN หรือไม่
  const isHubAdmin = user?.role === "HUB_ADMIN" || user?.role === "SUPER_ADMIN";

  // ฟอร์มบันทึกส่งต่อ (รพ.เชียงราย)
  const [formData, setFormData] = useState({
    patientIdCard: "",
    patientName: "",
    hn: "",
    patientPhone: "",
    bloodType: "O",
    productCode: "PRC",
    amount: 1,
    bagNumbers: "",
    destinationHospitalId: "",
    appointmentDate: "",
    pickupStartDate: "",
    pickupEndDate: "",
  });

  const myHospitalId = user?.hospitalId || user?.hospital_id || 1;

  // โหลดรายการ Inbox (สำหรับ รพ.ปลายทาง/ทั่วไป)
  const loadInboxData = () => {
    apiFetch(`${apiBaseUrl}/api/BloodBank/patient-refill/inbox/${myHospitalId}`)
      .then((res) => {
        if (!res.ok) throw new Error("ดึงข้อมูลไม่สำเร็จ");
        return res.json();
      })
      .then((data) => {
        setRefillList(data.items || []);
        setUnreadCount(data.unreadCount || 0);
        if (typeof data.detailsAvailable === "boolean") setDetailsAvailable(data.detailsAvailable);
      })
      .catch((err) => console.error("Error loading refills:", err));
  };

  // 🎯 โหลดรายการ Outbox (ประวัติการส่งออกทั้งหมด สำหรับ HUB_ADMIN)
  const loadOutboxData = () => {
    apiFetch(`${apiBaseUrl}/api/BloodBank/patient-refill/outbox/${myHospitalId}`)
      .then((res) => {
        if (!res.ok) throw new Error("ดึงข้อมูล Outbox ไม่สำเร็จ");
        return res.json();
      })
      .then((data) => {
        setOutboxList(data.items || data || []);
        if (typeof data.detailsAvailable === "boolean") setDetailsAvailable(data.detailsAvailable);
      })
      .catch((err) => console.error("Error loading outbox:", err));
  };

  // เรียกสรุปของ HUB เพื่อให้หลังบ้านตรวจรายการใกล้กำหนดรับและแจ้งเตือน รพ.ปลายทาง
  // (ตัวเลขบน Card คำนวณจากรายการที่โหลดแล้ว ไม่ใช้ค่าจาก endpoint นี้)
  const loadHubSummary = () => {
    apiFetch(`${apiBaseUrl}/api/BloodBank/patient-refill/hub-summary`)
      .catch((err) => console.error("Error loading summary:", err));
  };

  // useEffectEvent: โหลดใหม่เฉพาะเมื่อ apiBaseUrl / รพ. / สิทธิ์เปลี่ยน (เหมือนเดิม) แต่ใช้ฟังก์ชันตัวล่าสุด
  const onLoadRefillData = useEffectEvent(() => {
    loadInboxData();
    if (isHubAdmin) {
      loadOutboxData();
      loadHubSummary();
    }
  });

  useEffect(() => {
    onLoadRefillData();
  }, [apiBaseUrl, myHospitalId, isHubAdmin]);

  // 🎯 ชนิดผลิตภัณฑ์จากทะเบียน bloodproducts (ถ้าโหลดไม่สำเร็จใช้ PRC / FFP / PC / CRYO)
  const [bloodProducts, setBloodProducts] = useState(DEFAULT_BLOOD_PRODUCTS);
  const defaultProductCode = getDefaultProductCode(bloodProducts);

  useEffect(() => {
    if (!apiBaseUrl) return;
    let cancelled = false;
    fetchBloodProducts(apiBaseUrl).then(({ products }) => {
      if (cancelled) return;
      setBloodProducts(products);
      setFormData((prev) => ({
        ...prev,
        productCode:
          matchProductCode(products, prev.productCode) ||
          getDefaultProductCode(products),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  // 🎯 กรองรายการ Outbox ตามช่วงวันที่ และ โรงพยาบาล
  const filteredOutboxList = outboxList.filter((item) => {
    const appDate = item.appointmentDate?.split("T")[0];

    if (filterStartDate && appDate < filterStartDate) return false;
    if (filterEndDate && appDate > filterEndDate) return false;
    if (
      filterHospitalId &&
      String(item.destinationHospitalId) !== String(filterHospitalId)
    )
      return false;
    if (cardFilter && !matchesRefillCard(item, cardFilter)) return false;

    return true;
  });

  // 🎯 กรองรายการ Inbox ตามช่วงวันที่
  const filteredRefillList = refillList.filter((item) => {
    const appDate = item.appointmentDate?.split("T")[0];
    if (filterStartDate && appDate < filterStartDate) return false;
    if (filterEndDate && appDate > filterEndDate) return false;
    if (cardFilter && !matchesRefillCard(item, cardFilter)) return false;
    return true;
  });

  // หน้าปัจจุบันถูกจำกัดไม่ให้เกินจำนวนหน้าหลังกรอง (เช่น เปลี่ยนตัวกรองแล้วรายการลดลง)
  const outboxTotalPages = Math.max(1, Math.ceil(filteredOutboxList.length / refillPageSize));
  const safeOutboxPage = Math.min(outboxPage, outboxTotalPages);
  const pagedOutboxList = filteredOutboxList.slice((safeOutboxPage - 1) * refillPageSize, safeOutboxPage * refillPageSize);
  const inboxTotalPages = Math.max(1, Math.ceil(filteredRefillList.length / refillPageSize));
  const safeInboxPage = Math.min(inboxPage, inboxTotalPages);
  const pagedRefillList = filteredRefillList.slice((safeInboxPage - 1) * refillPageSize, safeInboxPage * refillPageSize);
  const changeRefillPageSize = (size) => {
    setRefillPageSize(size);
    setOutboxPage(1);
    setInboxPage(1);
  };

  // Submit ฟอร์มสร้างเคสเติมเลือด
  const handleSubmitRefill = (e) => {
    e.preventDefault();

    if (!isHubAdmin) {
      showToast("⚠️ คุณไม่มีสิทธิ์สร้างรายการส่งผู้ป่วยเติมเลือด");
      return;
    }

    const payload = {
      ...formData,
      destinationHospitalId: parseInt(formData.destinationHospitalId, 10) || 0,
      amount: parseInt(formData.amount, 10) || 1,
      appointmentDate: formData.appointmentDate
        ? new Date(formData.appointmentDate).toISOString()
        : new Date().toISOString(),
      pickupStartDate: formData.pickupStartDate
        ? new Date(formData.pickupStartDate).toISOString()
        : new Date().toISOString(),
      pickupEndDate: formData.pickupEndDate
        ? new Date(formData.pickupEndDate).toISOString()
        : new Date().toISOString(),
      createdBy: user?.name || user?.username || "Staff",
    };

    if (!payload.destinationHospitalId) {
      showToast("⚠️ กรุณาเลือกโรงพยาบาลปลายทาง");
      return;
    }

    if (detailsAvailable) {
      const phoneDigits = String(formData.patientPhone || "").replace(/\D/g, "");
      if (phoneDigits.length < 9 || phoneDigits.length > 10) {
        showToast("⚠️ กรุณากรอกเบอร์โทรผู้ป่วยเป็นตัวเลข 9-10 หลัก");
        return;
      }
      payload.patientPhone = phoneDigits;
    } else {
      delete payload.patientPhone;
    }

    apiFetch(`${apiBaseUrl}/api/BloodBank/patient-refill/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            data.message || `Error ${res.status}: ข้อมูลไม่ถูกต้อง`,
          );
        }
        return data;
      })
      .then((data) => {
        showToast(
          `${data.message || "✅ ส่งข้อมูลเติมเลือดเรียบร้อยแล้ว"} กด "ใบนัด" ในรายการเพื่อพิมพ์ใบนัดให้ผู้ป่วย`,
        );
        setActiveTab("outbox");
        setFormData({
          patientIdCard: "",
          patientName: "",
          hn: "",
          patientPhone: "",
          bloodType: "O",
          productCode: defaultProductCode,
          amount: 1,
          bagNumbers: "",
          destinationHospitalId: "",
          appointmentDate: "",
          pickupStartDate: "",
          pickupEndDate: "",
        });
        loadInboxData();
        loadOutboxData();
        loadHubSummary();
      })
      .catch((err) =>
        showToast(`❌ ${err.message || "ไม่สามารถส่งข้อมูลได้"}`),
      );
  };

  // 🎯 บันทึกจ่ายเลือด (Dispense Blood)
  const handleSaveDispense = () => {
    if (!selectedItemForDispense) return;
    if (!dispenseData.bagNumbers.trim()) {
      showToast("⚠️ กรุณากรอกเลขถุงเลือด");
      return;
    }

    apiFetch(
      `${apiBaseUrl}/api/BloodBank/patient-refill/dispense/${selectedItemForDispense.id}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bagNumbers: dispenseData.bagNumbers,
          dispensedDate: new Date(dispenseData.dispensedDate).toISOString(),
          dispensedBy: user?.name || user?.username || "HUB Staff",
        }),
      },
    )
      .then((res) => res.json())
      .then((data) => {
        if (data.success || data.message) {
          showToast("✅ บันทึกการจ่ายเลือดเรียบร้อยแล้ว");
          setSelectedItemForDispense(null);
          setDispenseData({
            bagNumbers: "",
            dispensedDate: new Date().toISOString().split("T")[0],
          });
          loadOutboxData();
          loadInboxData();
          loadHubSummary();
        } else {
          showToast("❌ เกิดข้อผิดพลาดในการบันทึกจ่ายเลือด");
        }
      })
      .catch(() => showToast("❌ ไม่สามารถบันทึกการจ่ายเลือดได้"));
  };

  // 🎯 บันทึกการให้เลือดผู้ป่วย (รพ.ปลายทาง)
  const handleSaveTransfuse = () => {
    if (!selectedItemForTransfuse) return;

    apiFetch(
      `${apiBaseUrl}/api/BloodBank/patient-refill/transfuse/${selectedItemForTransfuse.id}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfusedDate: new Date(transfuseData.transfusedDate).toISOString(),
          transfusedBy: user?.name || user?.username || "Community Staff",
        }),
      },
    )
      .then((res) => res.json())
      .then(() => {
        showToast("✅ บันทึกการให้เลือดผู้ป่วยสำเร็จ");
        setSelectedItemForTransfuse(null);
        loadInboxData();
        if (isHubAdmin) {
          loadOutboxData();
          loadHubSummary();
        }
      })
      .catch(() => showToast("❌ บันทึกการให้เลือดไม่สำเร็จ"));
  };

  // รับทราบ / เปลี่ยนวันที่รับ: เปิดหน้าต่าง RefillAcknowledgeModal
  const handleAcknowledgeSaved = (result, { keepOpen }) => {
    if (!keepOpen) showToast(result?.message || "✅ รับทราบรายการเรียบร้อย");
    loadInboxData();
    if (isHubAdmin) {
      loadOutboxData();
      loadHubSummary();
    }
  };

  const toggleSelectRefill = (id) => {
    if (selectedIdsForExport.includes(id)) {
      setSelectedIdsForExport(
        selectedIdsForExport.filter((item) => item !== id),
      );
    } else {
      setSelectedIdsForExport([...selectedIdsForExport, id]);
    }
  };

  const handleExportExcel = (targetList = filteredRefillList) => {
    const selectedItems = targetList.filter((item) =>
      selectedIdsForExport.includes(item.id),
    );

    if (selectedItems.length === 0) {
      showToast("⚠️ กรุณาเลือกรายการคนไข้อย่างน้อย 1 รายการเพื่อ Export Excel");
      return;
    }

    const excelData = selectedItems.map((item, index) => ({
      ลำดับที่: index + 1,
      เลขบัตรประชาชน: item.patientIdCard,
      HN: item.hn || "-",
      "ชื่อ-นามสกุล ผู้ป่วย": item.patientName,
      หมู่เลือด: item.bloodType,
      ชนิดเลือด: item.productCode,
      "จำนวน (ถุง)": item.amount,
      เลขถุงเลือด: item.bagNumbers || "ยังไม่ได้บันทึก",
      "รพ. ปลายทาง": item.destinationHospitalName,
      วันที่นัดมาเติม: item.appointmentDate?.split("T")[0],
      วันที่เริ่มรับได้: item.pickupStartDate?.split("T")[0],
      วันที่สุดท้ายที่รับได้: item.pickupEndDate?.split("T")[0],
      วันที่จ่ายเลือด: item.dispensedDate?.split("T")[0] || "-",
      วันที่ให้เลือดผู้ป่วย: item.transfusedDate?.split("T")[0] || "-",
      สถานะ:
        item.status === "Transfused"
          ? "ให้เลือดผู้ป่วยสำเร็จ"
          : item.status === "Dispensed"
            ? "จ่ายเลือดแล้ว"
            : item.status === "Pending"
              ? "รอรับทราบ"
              : "รับทราบแล้ว",
    }));

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "รายการส่งต่อเติมเลือด");

    const dateStr = new Date().toISOString().split("T")[0];
    XLSX.writeFile(workbook, `ใบนำส่งเติมเลือด_พขร_${dateStr}.xlsx`);
    showToast("✅ Export Excel เรียบร้อยแล้ว");
  };

  const handlePrintForm = () => {
    if (selectedIdsForExport.length === 0) {
      showToast("⚠️ กรุณาเลือกรายการคนไข้อย่างน้อย 1 รายการเพื่อออกใบนำส่ง");
      return;
    }
    setPrintMode("handover");
    setSlipItem(null);
    setPrintRequest((n) => n + 1);
  };

  // ใบนัดผู้ป่วย (HUB พิมพ์ให้ผู้ป่วย 1 คน / 1 ใบ): เลือกขนาดกระดาษก่อนพิมพ์
  const handlePrintSlip = (item) => {
    setSlipSizeItem(item);
  };

  const handleConfirmSlipSize = (size) => {
    saveSlipSize(size);
    setSlipSize(size);
    setPrintMode("slip");
    setSlipItem(slipSizeItem);
    setSlipSizeItem(null);
    setPrintRequest((n) => n + 1);
  };

  return (
    <div className="tab-core patient-refill-responsive" style={{ padding: "20px" }}>
      {/* CSS สำหรับการพิมพ์ A4 แนวนอน + บังคับใช้ฟอนต์ราชการ */}
      <style>
        {`
          @media print {
            ${printMode === "slip" ? "" : "@page { size: A4 landscape; margin: 10mm; }"}

            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: white !important;
              font-family: 'TH Sarabun New', 'TH Sarabun PSK', 'Angsana New', 'AngsanaUPC', sans-serif !important;
            }

            .tab-core > *:not(#printable-refill-doc) {
              display: none !important;
            }

            #printable-refill-doc, #printable-refill-doc * {
              font-family: 'TH Sarabun New', 'TH Sarabun PSK', 'Angsana New', 'AngsanaUPC', sans-serif !important;
              color: #000 !important;
            }

            #printable-refill-doc {
              display: block !important;
              position: absolute;
              top: 0;
              left: 0;
              width: 100%;
              height: auto;
              background: white;
              box-sizing: border-box;
              padding: 0;
              margin: 0;
              font-size: 16pt !important;
            }

            #printable-refill-doc h2 { font-size: 22pt !important; font-weight: bold !important; }
            #printable-refill-doc p { font-size: 16pt !important; }
            #printable-refill-doc table th { font-size: 16pt !important; font-weight: bold !important; padding: 6px !important; }
            #printable-refill-doc table td { font-size: 15pt !important; padding: 6px !important; }

            tr { page-break-inside: avoid; }
            table { page-break-inside: auto; }
          }
        `}
      </style>

      {/* Card สรุปสถานะ (ทุกบทบาท) — HUB เห็นทุกโรงพยาบาล / รพ.ปลายทางเห็นเฉพาะของตนเอง กดเพื่อกรองรายการ */}
      <RefillSummaryCards
        items={isHubAdmin ? outboxList : refillList}
        activeKey={cardFilter}
        scopeLabel={isHubAdmin ? "สรุปรายการเติมเลือดทุกโรงพยาบาล (กด Card เพื่อกรองรายการ)" : "สรุปรายการเติมเลือดของโรงพยาบาลเรา (กด Card เพื่อกรองรายการ)"}
        onSelect={(key) => {
          setCardFilter(key);
          setOutboxPage(1);
          setInboxPage(1);
          if (key) setActiveTab(isHubAdmin ? "outbox" : "inbox");
        }}
      />

      {/* แถบ Tab เมนูหลัก */}
      <div
        style={{
          display: "flex",
          gap: "12px",
          marginBottom: "20px",
          borderBottom: "2px solid #e2e8f0",
          paddingBottom: "10px",
        }}
      >
        <button
          onClick={() => setActiveTab("inbox")}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            border: "none",
            background: activeTab === "inbox" ? "#2563eb" : "#f1f5f9",
            color: activeTab === "inbox" ? "#fff" : "#475569",
            fontWeight: "bold",
            cursor: "pointer",
            position: "relative",
          }}
        >
          <><Icon name="inbox" size={16} style={{ verticalAlign: "middle", marginRight: "6px" }} />รายการส่งต่อเติมเลือด (Inbox)</>
          {unreadCount > 0 && (
            <span
              style={{
                position: "absolute",
                top: "-5px",
                right: "-5px",
                background: "#ef4444",
                color: "#fff",
                borderRadius: "50%",
                padding: "2px 7px",
                fontSize: "11px",
                fontWeight: "bold",
              }}
            >
              {unreadCount}
            </span>
          )}
        </button>

        {/* 🎯 ปุ่มเฉพาะ HUB_ADMIN: ดูประวัติการส่งออก (Outbox) */}
        {isHubAdmin && (
          <button
            onClick={() => setActiveTab("outbox")}
            style={{
              padding: "10px 18px",
              borderRadius: "8px",
              border: "none",
              background: activeTab === "outbox" ? "#2563eb" : "#f1f5f9",
              color: activeTab === "outbox" ? "#fff" : "#475569",
              fontWeight: "bold",
              cursor: "pointer",
            }}
          >
            <><Icon name="outbox" size={16} style={{ verticalAlign: "middle", marginRight: "6px" }} />ประวัติการส่งผู้ป่วยเติมเลือด (Outbox)</>
          </button>
        )}

        {/* 🎯 ปุ่มเฉพาะ HUB_ADMIN: สร้างรายการใหม่ */}
        {isHubAdmin && (
          <button
            onClick={() => setActiveTab("create")}
            style={{
              padding: "10px 18px",
              borderRadius: "8px",
              border: "none",
              background: activeTab === "create" ? "#2563eb" : "#f1f5f9",
              color: activeTab === "create" ? "#fff" : "#475569",
              fontWeight: "bold",
              cursor: "pointer",
            }}
          >
            <><Icon name="plus" size={16} style={{ verticalAlign: "middle", marginRight: "6px" }} />สร้างรายการส่งผู้ป่วยเติมเลือด</>
          </button>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 🎯 TAB 1: OUTBOX - ประวัติส่งออก + บันทึกจ่ายเลือด (สำหรับ HUB_ADMIN) */}
      {/* ========================================================================= */}
      {activeTab === "outbox" && isHubAdmin && (
        <div>
          {/* Filter ประวัติส่งออก */}
          <div
            style={{
              background: "#f8fafc",
              padding: "15px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              marginBottom: "15px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  fontWeight: "bold",
                  fontSize: "14px",
                  color: "#334155",
                }}
              >
                <><Icon name="search" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />ตัวกรองประวัติการส่งออก:</>
              </span>

              {/* Filter วันที่ */}
              <input
                type="date"
                value={filterStartDate}
                onChange={(e) => setFilterStartDate(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                }}
              />
              <span style={{ color: "#64748b" }}>ถึง</span>
              <input
                type="date"
                value={filterEndDate}
                onChange={(e) => setFilterEndDate(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                }}
              />

              {/* Filter เลือก รพ. ปลายทาง */}
              <select
                value={filterHospitalId}
                onChange={(e) => setFilterHospitalId(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                }}
              >
                <option value="">-- แสดงทุกโรงพยาบาลปลายทาง --</option>
                {hospitals.map((h) => (
                  <option
                    key={h.id || h.hospitalId}
                    value={h.id || h.hospitalId}
                  >
                    {h.name || h.hospitalName}
                  </option>
                ))}
              </select>

              {(filterStartDate || filterEndDate || filterHospitalId) && (
                <button
                  onClick={() => {
                    setFilterStartDate("");
                    setFilterEndDate("");
                    setFilterHospitalId("");
                  }}
                  style={{
                    padding: "6px 12px",
                    background: "#94a3b8",
                    color: "#fff",
                    border: "none",
                    borderRadius: "6px",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  <><Icon name="refresh" size={14} style={{ verticalAlign: "middle", marginRight: "5px" }} />ล้างการกรอง</>
                </button>
              )}
            </div>

            <div style={{ fontSize: "13px", color: "#64748b" }}>
              พบข้อมูล {filteredOutboxList.length} จาก {outboxList.length}{" "}
              รายการ
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "15px",
            }}
          >
            <h3 style={{ margin: 0, color: "#1e293b" }}>
              <><Icon name="outbox" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />รายการส่งผู้ป่วยเติมเลือดที่ รพ.เชียงรายฯ ส่งออกแล้ว</>
            </h3>
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                onClick={() => handleExportExcel(filteredOutboxList)}
                style={{
                  padding: "8px 14px",
                  background: "#16a34a",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                <><Icon name="chart" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />Export Excel ({selectedIdsForExport.length})</>
              </button>
              <button
                onClick={handlePrintForm}
                style={{
                  padding: "8px 14px",
                  background: "#2563eb",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                <><Icon name="print" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />พิมพ์ใบนำส่ง พขร. ({selectedIdsForExport.length})</>
              </button>
            </div>
          </div>

          {cardFilter && (
            <div className="prf-filter-chip">
              กำลังแสดงเฉพาะ: <b>{REFILL_CARDS.find((c) => c.key === cardFilter)?.label}</b>
              <button type="button" onClick={() => setCardFilter(null)}>แสดงทั้งหมด</button>
            </div>
          )}
          <div className="patient-refill-table-scroll"><table className="modern-white-table prf-table" style={{ width: "100%" }}>
            <thead>
              <tr style={{ background: "#f8fafc" }}>
                <th style={{ padding: "10px" }}>เลือก</th>
                <th style={{ padding: "10px" }}>วันที่นัด</th>
                <th style={{ padding: "10px" }}>ชื่อผู้ป่วย / เลขบัตร</th>
                <th style={{ padding: "10px" }}>ส่วนประกอบเลือด</th>
                <th style={{ padding: "10px" }}>รพ. ปลายทาง</th>
                <th style={{ padding: "10px" }}>การจ่ายเลือด</th>
                <th style={{ padding: "10px" }}>ขั้นตอน</th>
                <th style={{ padding: "10px" }}>ดำเนินการ</th>
              </tr>
            </thead>
            <tbody>
              {filteredOutboxList.length === 0 ? (
                <tr>
                  <td
                    colSpan="8"
                    style={{
                      textAlign: "center",
                      padding: "20px",
                      color: "#64748b",
                    }}
                  >
                    ไม่พบรายการส่งตัวเติมเลือด
                  </td>
                </tr>
              ) : (
                pagedOutboxList.map((item, idx) => (
                  <tr key={item.id || idx} className={isMyRefillTask(item, true) ? "prf-row-mine" : undefined}>
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={selectedIdsForExport.includes(item.id)}
                        onChange={() => toggleSelectRefill(item.id)}
                      />
                    </td>
                    <td>
                      <strong>{item.appointmentDate?.split("T")[0]}</strong>
                    </td>
                    <td>
                      <div style={{ fontWeight: "bold" }}>
                        {item.patientName}
                      </div>
                      <div style={{ fontSize: "11px", color: "#64748b" }}>
                        {item.patientIdCard} {item.hn && `(${item.hn})`}
                      </div>
                    </td>
                    <td>
                      <div style={{ whiteSpace: "nowrap" }}>{item.productCode} หมู่ {item.bloodType}</div>
                      <div className="prf-cell-sub">{item.amount} ถุง</div>
                    </td>
                    <td>{item.destinationHospitalName}</td>
                    <td>
                      {item.bagNumbers ? (
                        <span className="prf-bag-numbers">{item.bagNumbers}</span>
                      ) : (
                        <span style={{ color: "#94a3b8", fontSize: "12px" }}>
                          ยังไม่จ่าย
                        </span>
                      )}
                      {item.dispensedDate && (
                        <div className="prf-cell-sub">จ่าย {item.dispensedDate.split("T")[0]}</div>
                      )}
                    </td>
                    <td>
                      <RefillStepCell item={item} isHub />
                    </td>
                    <td>
                      <div className="prf-action-buttons">
                        <button
                          onClick={() => setTrackingItem(item)}
                          style={{
                            padding: "4px 8px",
                            borderRadius: "4px",
                            background: "#64748b",
                            color: "#fff",
                            border: "none",
                            fontSize: "11px",
                            cursor: "pointer",
                          }}
                        >
                          <><Icon name="location" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />Tracking</>
                        </button>
                        <button
                          onClick={() => handlePrintSlip(item)}
                          title="พิมพ์ใบนัดให้ผู้ป่วย (ไม่มีหมายเลขถุงเลือด)"
                          style={{
                            padding: "4px 8px",
                            borderRadius: "4px",
                            background: "#0f766e",
                            color: "#fff",
                            border: "none",
                            fontSize: "11px",
                            cursor: "pointer",
                          }}
                        >
                          <><Icon name="print" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />ใบนัด</>
                        </button>
                        {item.status !== "Dispensed" &&
                        item.status !== "Transfused" ? (
                          <button
                            onClick={() => {
                              setSelectedItemForDispense(item);
                              setDispenseData({
                                bagNumbers: item.bagNumbers || "",
                                dispensedDate: new Date()
                                  .toISOString()
                                  .split("T")[0],
                              });
                            }}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "5px",
                              background: "#dc2626",
                              color: "#fff",
                              border: "none",
                              fontSize: "11px",
                              fontWeight: "bold",
                              cursor: "pointer",
                            }}
                          >
                            <><Icon name="bloodDrop" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />จ่ายเลือด</>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table></div>
          <RefillPagination
            page={safeOutboxPage}
            totalItems={filteredOutboxList.length}
            pageSize={refillPageSize}
            onPageChange={setOutboxPage}
            onPageSizeChange={changeRefillPageSize}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: INBOX - สำหรับรับรายการ (รพ.ปลายทาง) */}
      {/* ========================================================================= */}
      {activeTab === "inbox" && (
        <div>
          <div
            style={{
              background: "#f8fafc",
              padding: "15px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              marginBottom: "15px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  fontWeight: "bold",
                  fontSize: "14px",
                  color: "#334155",
                }}
              >
                <><Icon name="search" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />กรองตามวันที่นัดมาเติม:</>
              </span>
              <input
                type="date"
                value={filterStartDate}
                onChange={(e) => setFilterStartDate(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                }}
              />
              <span style={{ color: "#64748b" }}>ถึง</span>
              <input
                type="date"
                value={filterEndDate}
                onChange={(e) => setFilterEndDate(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                }}
              />
              {(filterStartDate || filterEndDate) && (
                <button
                  onClick={() => {
                    setFilterStartDate("");
                    setFilterEndDate("");
                  }}
                  style={{
                    padding: "6px 12px",
                    background: "#94a3b8",
                    color: "#fff",
                    border: "none",
                    borderRadius: "6px",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  <><Icon name="refresh" size={14} style={{ verticalAlign: "middle", marginRight: "5px" }} />ล้างการกรอง</>
                </button>
              )}
            </div>

            <div style={{ fontSize: "13px", color: "#64748b" }}>
              แสดงข้อมูล {filteredRefillList.length} จาก {refillList.length}{" "}
              รายการ
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "15px",
            }}
          >
            <h3 style={{ margin: 0, color: "#1e293b" }}>
              <><Icon name="clipboard" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />รายชื่อผู้ป่วยนัดเติมเลือด ณ โรงพยาบาลเครือข่าย</>
            </h3>
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                onClick={() => handleExportExcel(filteredRefillList)}
                style={{
                  padding: "8px 14px",
                  background: "#16a34a",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                <><Icon name="chart" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />Export Excel ({selectedIdsForExport.length})</>
              </button>
              <button
                onClick={handlePrintForm}
                style={{
                  padding: "8px 14px",
                  background: "#2563eb",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                <><Icon name="print" size={15} style={{ verticalAlign: "middle", marginRight: "5px" }} />พิมพ์ใบนำส่ง พขร. ({selectedIdsForExport.length})</>
              </button>
            </div>
          </div>

          {cardFilter && (
            <div className="prf-filter-chip">
              กำลังแสดงเฉพาะ: <b>{REFILL_CARDS.find((c) => c.key === cardFilter)?.label}</b>
              <button type="button" onClick={() => setCardFilter(null)}>แสดงทั้งหมด</button>
            </div>
          )}
          <div className="patient-refill-table-scroll"><table className="modern-white-table prf-table" style={{ width: "100%" }}>
            <thead>
              <tr style={{ background: "#f8fafc" }}>
                <th style={{ padding: "10px" }}>เลือก</th>
                <th style={{ padding: "10px" }}>ลำดับที่</th>
                <th style={{ padding: "10px" }}>วันนัด / ช่วงรับเลือด</th>
                <th style={{ padding: "10px" }}>ผู้รับบริการ</th>
                <th style={{ padding: "10px" }}>ส่วนประกอบเลือด</th>
                <th style={{ padding: "10px" }}>ขั้นตอน</th>
                <th style={{ padding: "10px" }}>ดำเนินการ</th>
              </tr>
            </thead>
            <tbody>
              {filteredRefillList.length === 0 ? (
                <tr>
                  <td
                    colSpan="7"
                    style={{
                      textAlign: "center",
                      padding: "20px",
                      color: "#64748b",
                    }}
                  >
                    ไม่พบข้อมูลรายการส่งต่อเติมเลือด
                  </td>
                </tr>
              ) : (
                pagedRefillList.map((item, idx) => (
                  <tr key={item.id || idx} className={isMyRefillTask(item, isHubAdmin) ? "prf-row-mine" : undefined}>
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={selectedIdsForExport.includes(item.id)}
                        onChange={() => toggleSelectRefill(item.id)}
                      />
                    </td>
                    <td>{(safeInboxPage - 1) * refillPageSize + idx + 1}</td>
                    <td>
                      <strong>{item.appointmentDate?.split("T")[0]}</strong>
                      <div className="prf-cell-sub prf-cell-pickup">
                        รับ {item.pickupStartDate?.split("T")[0]} ถึง {item.pickupEndDate?.split("T")[0]}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: "bold" }}>{item.patientName}</div>
                      <div className="prf-cell-sub">
                        {item.patientIdCard} {item.hn && `(${item.hn})`}
                      </div>
                    </td>
                    <td>
                      <div style={{ whiteSpace: "nowrap" }}>{item.productCode} หมู่ {item.bloodType}</div>
                      <div className="prf-cell-sub">{item.amount} ถุง</div>
                    </td>
                    <td>
                      <RefillStepCell item={item} isHub={isHubAdmin} />
                    </td>
                    <td>
                      <div className="prf-action-buttons">
                        <button
                          onClick={() => setTrackingItem(item)}
                          style={{
                            padding: "4px 8px",
                            borderRadius: "4px",
                            background: "#64748b",
                            color: "#fff",
                            border: "none",
                            fontSize: "11px",
                            cursor: "pointer",
                          }}
                        >
                          <><Icon name="location" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />Tracking</>
                        </button>

                        {item.status === "Pending" && (
                          <button
                            onClick={() => setAckItem(item)}
                            style={{
                              padding: "4px 8px",
                              borderRadius: "4px",
                              fontSize: "11px",
                              fontWeight: "bold",
                              background: "#fef3c7",
                              color: "#d97706",
                              border: "1px solid #f59e0b",
                              cursor: "pointer",
                            }}
                          >
                            <Icon name="hourglass" size={14} style={{ display: "inline-block", verticalAlign: "middle", marginRight: "4px" }} /> กดรับทราบ
                          </button>
                        )}

                        {item.status === "Acknowledged" && detailsAvailable && (
                          <button
                            onClick={() => setAckItem(item)}
                            title="เปลี่ยนวันที่จะมารับเลือดที่โรงพยาบาลศูนย์"
                            style={{
                              padding: "4px 8px",
                              borderRadius: "4px",
                              fontSize: "11px",
                              fontWeight: "bold",
                              background: item.pickupOutOfRange ? "#ffedd5" : "#fff",
                              color: item.pickupOutOfRange ? "#c2410c" : "#334155",
                              border: `1px solid ${item.pickupOutOfRange ? "#fb923c" : "#cbd5e1"}`,
                              cursor: "pointer",
                            }}
                          >
                            <Icon name="calendar" size={14} style={{ display: "inline-block", verticalAlign: "middle", marginRight: "4px" }} />
                            {item.pickupOutOfRange ? "เลื่อนนัด" : "เปลี่ยนวันรับ"}
                          </button>
                        )}

                        {item.status === "Dispensed" && (
                          <button
                            onClick={() => {
                              setSelectedItemForTransfuse(item);
                              setTransfuseData({
                                transfusedDate: new Date()
                                  .toISOString()
                                  .split("T")[0],
                              });
                            }}
                            style={{
                              padding: "4px 8px",
                              borderRadius: "4px",
                              fontSize: "11px",
                              background: "#16a34a",
                              color: "#fff",
                              border: "none",
                              fontWeight: "bold",
                              cursor: "pointer",
                            }}
                          >
                            <><Icon name="syringe" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />ให้เลือดผู้ป่วย</>
                          </button>
                        )}

                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table></div>
          <RefillPagination
            page={safeInboxPage}
            totalItems={filteredRefillList.length}
            pageSize={refillPageSize}
            onPageChange={setInboxPage}
            onPageSizeChange={changeRefillPageSize}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: CREATE FORM - สร้างรายการส่งตัว (เฉพาะ HUB_ADMIN) */}
      {/* ========================================================================= */}
      {activeTab === "create" && isHubAdmin && (
        <form
          onSubmit={handleSubmitRefill}
          style={{
            background: "#fff",
            padding: "20px",
            borderRadius: "10px",
            border: "1px solid #e2e8f0",
            maxWidth: "700px",
          }}
        >
          <h3 style={{ marginTop: 0, color: "#1e293b", marginBottom: "15px" }}>
            <><Icon name="note" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />กรอกข้อมูลส่งตัวผู้ป่วยกลับไปเติมเลือด</>
          </h3>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "15px",
              marginBottom: "15px",
            }}
          >
            <div>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                เลขบัตรประชาชน (13 หลัก)*:
              </label>
              <input
                type="text"
                required
                maxLength="13"
                value={formData.patientIdCard}
                onChange={(e) =>
                  setFormData({ ...formData, patientIdCard: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
            <div>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                HN:
              </label>
              <input
                type="text"
                value={formData.hn}
                onChange={(e) =>
                  setFormData({ ...formData, hn: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
          </div>

          {detailsAvailable && (
            <div style={{ marginBottom: "15px" }}>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                เบอร์โทรผู้ป่วย*:
              </label>
              <input
                type="tel"
                inputMode="numeric"
                required
                maxLength={12}
                placeholder="เช่น 0812345678"
                value={formData.patientPhone}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    patientPhone: e.target.value.replace(/[^\d-]/g, ""),
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
              <div style={{ fontSize: "11px", color: "#64748b", marginTop: "4px" }}>
                ใช้พิมพ์ในใบนัด และให้ รพ.ปลายทางโทรเลื่อนนัดเมื่อวันรับเลือดอยู่นอกช่วงที่กำหนด
              </div>
            </div>
          )}

          <div style={{ marginBottom: "15px" }}>
            <label style={{ fontSize: "13px", fontWeight: "bold" }}>
              ชื่อ-นามสกุล ผู้รับบริการ*:
            </label>
            <input
              type="text"
              required
              value={formData.patientName}
              onChange={(e) =>
                setFormData({ ...formData, patientName: e.target.value })
              }
              style={{
                width: "100%",
                padding: "8px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                marginTop: "4px",
              }}
            />
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "15px",
              marginBottom: "15px",
            }}
          >
            <div>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                หมู่เลือด*:
              </label>
              <select
                value={formData.bloodType}
                onChange={(e) =>
                  setFormData({ ...formData, bloodType: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              >
                <option value="O">O</option>
                <option value="A">A</option>
                <option value="B">B</option>
                <option value="AB">AB</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                ชนิดผลิตภัณฑ์*:
              </label>
              <select
                required
                value={formData.productCode}
                onChange={(e) =>
                  setFormData({ ...formData, productCode: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              >
                {bloodProducts.map((p) => (
                  <option key={p.id} value={p.productCode}>
                    {getBloodProductLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                จำนวน (ถุง)*:
              </label>
              <input
                type="number"
                min="1"
                required
                value={formData.amount}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    amount: parseInt(e.target.value) || 1,
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
          </div>

          <div style={{ marginBottom: "15px" }}>
            <label style={{ fontSize: "13px", fontWeight: "bold" }}>
              โรงพยาบาลปลายทางที่จะไปเติมเลือด*:
            </label>
            <select
              required
              value={formData.destinationHospitalId}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  destinationHospitalId: e.target.value,
                })
              }
              style={{
                width: "100%",
                padding: "8px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                marginTop: "4px",
              }}
            >
              <option value="">-- เลือกโรงพยาบาลปลายทาง --</option>
              {hospitals.map((h) => (
                <option key={h.id || h.hospitalId} value={h.id || h.hospitalId}>
                  {h.name || h.hospitalName}
                </option>
              ))}
            </select>
          </div>

          <div
            className="patient-refill-date-grid"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: "15px",
              marginBottom: "20px",
            }}
          >
            <div className="patient-refill-date-field">
              <label style={{ fontSize: "12px", fontWeight: "bold" }}>
                วันที่นัดมาเติม*:
              </label>
              <input
                className="patient-refill-date-input"
                type="date"
                required
                value={formData.appointmentDate}
                onChange={(e) =>
                  setFormData({ ...formData, appointmentDate: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
            <div className="patient-refill-date-field">
              <label style={{ fontSize: "12px", fontWeight: "bold" }}>
                เริ่มรับเลือดได้ตั้งแต่*:
              </label>
              <input
                className="patient-refill-date-input"
                type="date"
                required
                value={formData.pickupStartDate}
                onChange={(e) =>
                  setFormData({ ...formData, pickupStartDate: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
            <div className="patient-refill-date-field">
              <label style={{ fontSize: "12px", fontWeight: "bold" }}>
                วันที่สุดท้ายที่รับได้*:
              </label>
              <input
                className="patient-refill-date-input"
                type="date"
                required
                value={formData.pickupEndDate}
                onChange={(e) =>
                  setFormData({ ...formData, pickupEndDate: e.target.value })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
          </div>

          <button
            type="submit"
            style={{
              width: "100%",
              padding: "12px",
              background: "#2563eb",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              fontWeight: "bold",
              fontSize: "14px",
              cursor: "pointer",
            }}
          >
            <><Icon name="rocket" size={16} style={{ verticalAlign: "middle", marginRight: "6px" }} />บันทึกและส่งข้อมูลเข้า Inbox โรงพยาบาลปลายทาง</>
          </button>
        </form>
      )}

      {/* ========================================================================= */}
      {/* 🎯 MODAL: TRACKING TIMELINE (ระบบติดตามสถานะ) */}
      {/* ========================================================================= */}
      {trackingItem && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "25px",
              borderRadius: "10px",
              width: "500px",
              boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
            }}
          >
            <h3 style={{ marginTop: 0, color: "#1e293b" }}>
              <><Icon name="location" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />สถานะการติดตามการส่งตัวเติมเลือด</>
            </h3>
            <p style={{ fontSize: "13px", color: "#64748b" }}>
              ผู้ป่วย: <strong>{trackingItem.patientName}</strong> (
              {trackingItem.productCode} หมู่ {trackingItem.bloodType})
              {trackingItem.patientPhone && (
                <>
                  <br />
                  เบอร์โทรผู้ป่วย:{" "}
                  <a href={`tel:${trackingItem.patientPhone}`} style={{ color: "#2563eb", fontWeight: "bold" }}>
                    {formatPhone(trackingItem.patientPhone)}
                  </a>
                </>
              )}
            </p>

            <div
              style={{
                margin: "20px 0",
                paddingLeft: "15px",
                borderLeft: "3px solid #2563eb",
              }}
            >
              <div style={{ marginBottom: "15px" }}>
                <div style={{ fontWeight: "bold", color: "#1e293b" }}>
                  <><span>1. </span><Icon name="note" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />สร้างรายการส่งตัว</>
                </div>
                <div style={{ fontSize: "12px", color: "#64748b" }}>
                  โดย: {trackingItem.createdBy} (
                  {trackingItem.createdAt?.split("T")[0]})
                </div>
              </div>

              <div
                style={{
                  marginBottom: "15px",
                  opacity: trackingItem.status !== "Pending" ? 1 : 0.4,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#1e293b" }}>
                  <><span>2. </span><Icon name="inbox" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />รพ.ปลายทาง รับทราบเคสแล้ว</>
                </div>
                <div style={{ fontSize: "12px", color: "#64748b" }}>
                  สถานะ:{" "}
                  {trackingItem.status === "Pending"
                    ? "รอรับทราบ"
                    : "รับทราบเรียบร้อย"}
                  {trackingItem.acknowledgedBy && (
                    <> โดย: {trackingItem.acknowledgedBy} ({trackingItem.acknowledgedAt})</>
                  )}
                </div>
                {trackingItem.plannedPickupDate && (
                  <div style={{ fontSize: "12px", color: trackingItem.pickupOutOfRange ? "#c2410c" : "#64748b" }}>
                    นัดมารับเลือดที่ HUB: {formatThaiDate(trackingItem.plannedPickupDate)}
                    {trackingItem.pickupOutOfRange && " (นอกช่วงที่กำหนด — ต้องเลื่อนนัดผู้ป่วย)"}
                  </div>
                )}
              </div>

              <div
                style={{
                  marginBottom: "15px",
                  opacity: trackingItem.dispensedDate ? 1 : 0.4,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#1e293b" }}>
                  <><span>3. </span><Icon name="deliveryTruck" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />HUB จ่ายเลือดส่งมอบ พขร.</>
                </div>
                <div style={{ fontSize: "12px", color: "#64748b" }}>
                  เลขถุง: {trackingItem.bagNumbers || "-"} | วันที่จ่าย:{" "}
                  {trackingItem.dispensedDate || "-"}
                </div>
              </div>

              <div style={{ opacity: trackingItem.transfusedDate ? 1 : 0.4 }}>
                <div style={{ fontWeight: "bold", color: "#1e293b" }}>
                  <><span>4. </span><Icon name="syringe" size={14} style={{ verticalAlign: "middle", marginRight: "4px" }} />รพ.ปลายทาง บันทึกให้เลือดผู้ป่วย</>
                </div>
                <div style={{ fontSize: "12px", color: "#64748b" }}>
                  วันที่ให้เลือด: {trackingItem.transfusedDate || "-"}
                </div>
              </div>
            </div>

            <button
              onClick={() => setTrackingItem(null)}
              style={{
                width: "100%",
                padding: "8px",
                background: "#e2e8f0",
                border: "none",
                borderRadius: "6px",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 🎯 MODAL: ฟอร์มกรอกเลขถุงเลือด + วันที่จ่ายเลือด */}
      {/* ========================================================================= */}
      {selectedItemForDispense && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "20px",
              borderRadius: "10px",
              width: "420px",
              boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
            }}
          >
            <h3 style={{ marginTop: 0, color: "#1e293b" }}>
              <><Icon name="bloodDrop" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />บันทึกการจ่ายเลือด</>
            </h3>
            <p style={{ fontSize: "13px", color: "#64748b" }}>
              ผู้ป่วย: <strong>{selectedItemForDispense.patientName}</strong> (
              {selectedItemForDispense.productCode} Group{" "}
              {selectedItemForDispense.bloodType}{" "}
              {selectedItemForDispense.amount} ถุง)
            </p>

            <div style={{ marginBottom: "15px" }}>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                เลขถุงเลือด (คั่นด้วยเครื่องหมายจุลภาค ,)*:
              </label>
              <input
                type="text"
                placeholder="เช่น 6710293, 6710294"
                value={dispenseData.bagNumbers}
                onChange={(e) =>
                  setDispenseData({
                    ...dispenseData,
                    bagNumbers: e.target.value,
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>

            <div style={{ marginBottom: "20px" }}>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                วันที่จ่ายเลือด*:
              </label>
              <input
                type="date"
                value={dispenseData.dispensedDate}
                onChange={(e) =>
                  setDispenseData({
                    ...dispenseData,
                    dispensedDate: e.target.value,
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                onClick={() => setSelectedItemForDispense(null)}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  background: "#e2e8f0",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                ยกเลิก
              </button>
              <button
                onClick={handleSaveDispense}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                บันทึกจ่ายเลือด
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 🎯 MODAL: บันทึกการให้เลือดผู้ป่วย (รพ.ชุมชน) */}
      {/* ========================================================================= */}
      {selectedItemForTransfuse && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "20px",
              borderRadius: "10px",
              width: "420px",
              boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
            }}
          >
            <h3 style={{ marginTop: 0, color: "#1e293b" }}>
              <><Icon name="syringe" size={18} style={{ verticalAlign: "middle", marginRight: "6px" }} />บันทึกการให้เลือดผู้ป่วย</>
            </h3>
            <p style={{ fontSize: "13px", color: "#64748b" }}>
              ผู้ป่วย: <strong>{selectedItemForTransfuse.patientName}</strong>{" "}
              (ถุงเลือด: {selectedItemForTransfuse.bagNumbers || "ไม่ระบุ"})
            </p>
            <div style={{ marginBottom: "20px" }}>
              <label style={{ fontSize: "13px", fontWeight: "bold" }}>
                วันที่ให้เลือดผู้ป่วยจริง*:
              </label>
              <input
                type="date"
                value={transfuseData.transfusedDate}
                onChange={(e) =>
                  setTransfuseData({
                    ...transfuseData,
                    transfusedDate: e.target.value,
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  marginTop: "4px",
                }}
              />
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                onClick={() => setSelectedItemForTransfuse(null)}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  background: "#e2e8f0",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                ยกเลิก
              </button>
              <button
                onClick={handleSaveTransfuse}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  background: "#16a34a",
                  color: "#fff",
                  border: "none",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                ยืนยันให้เลือด
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 🖨️ TEMPLATE เอกสารใบนำส่ง พขร. (แสดงเฉพาะสั่งพิมพ์) */}
      {/* ========================================================================= */}
      <style>{`
        .patient-refill-responsive,
        .patient-refill-responsive * { box-sizing: border-box; }
        .patient-refill-responsive {
          width: 100%;
          min-width: 0;
          max-width: 100%;
          overflow-x: clip;
        }
        .patient-refill-responsive > div,
        .patient-refill-responsive form { min-width: 0; max-width: 100%; }
        .patient-refill-responsive .patient-refill-table-scroll {
          display: block;
          width: 100%;
          max-width: 100%;
          min-width: 0;
          overflow-x: auto;
          overflow-y: hidden;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior-x: contain;
          scrollbar-width: thin;
        }
        .patient-refill-responsive .patient-refill-table-scroll table {
          width: max-content !important;
          min-width: 100%;
          max-width: none;
          table-layout: auto;
        }
        .patient-refill-responsive .patient-refill-table-scroll th,
        .patient-refill-responsive .patient-refill-table-scroll td {
          white-space: nowrap;
        }
        .patient-refill-responsive button,
        .patient-refill-responsive input,
        .patient-refill-responsive select,
        .patient-refill-responsive textarea { max-width: 100%; }
        .patient-refill-responsive button { overflow-wrap: anywhere; }
        .patient-refill-responsive .patient-refill-date-grid {
          grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
          width: 100%;
          min-width: 0;
        }
        .patient-refill-responsive .patient-refill-date-field { min-width: 0; }
        .patient-refill-responsive .patient-refill-date-input {
          display: block;
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          box-sizing: border-box;
        }
        @media (max-width: 900px) {
          .patient-refill-responsive { padding: 16px !important; }
          .patient-refill-responsive .patient-refill-table-scroll table {
            min-width: 900px;
          }
          .patient-refill-responsive .patient-refill-table-scroll th,
          .patient-refill-responsive .patient-refill-table-scroll td {
            white-space: nowrap !important;
            overflow-wrap: normal;
            word-break: normal;
          }
          .patient-refill-responsive h2,
          .patient-refill-responsive h3 { overflow-wrap: anywhere; }
        }
        @media (max-width: 600px) {
          .patient-refill-responsive { padding: 12px !important; }
          .patient-refill-responsive .patient-refill-date-grid {
            grid-template-columns: minmax(0, 1fr) !important;
            gap: 12px !important;
          }
          .patient-refill-responsive .patient-refill-date-field label {
            display: block;
            line-height: 1.45;
            overflow-wrap: anywhere;
          }
          .patient-refill-responsive .patient-refill-date-input {
            width: 100% !important;
            min-width: 0 !important;
            padding: 10px 8px !important;
          }
          .patient-refill-responsive button { min-height: 40px; }
          .patient-refill-responsive input,
          .patient-refill-responsive select,
          .patient-refill-responsive textarea { font-size: 16px !important; }
          .patient-refill-responsive > div:not(#printable-refill-doc) { min-width: 0; }
          .patient-refill-responsive .patient-refill-table-scroll th,
          .patient-refill-responsive .patient-refill-table-scroll td {
            padding: 7px 6px !important;
            font-size: 11px !important;
          }
          .patient-refill-responsive [style*="justify-content: space-between"] {
            flex-wrap: wrap; gap: 10px;
          }
          .patient-refill-responsive [style*="gap: 10px"] { flex-wrap: wrap; }
        }
      `}</style>

      {slipSizeItem && (
        <RefillSlipSizeModal
          item={slipSizeItem}
          initialSize={slipSize}
          onCancel={() => setSlipSizeItem(null)}
          onConfirm={handleConfirmSlipSize}
        />
      )}

      {ackItem && (
        <RefillAcknowledgeModal
          item={ackItem}
          apiBaseUrl={apiBaseUrl}
          detailsAvailable={detailsAvailable}
          onClose={() => setAckItem(null)}
          onSaved={handleAcknowledgeSaved}
        />
      )}

      <div id="printable-refill-doc" style={{ display: "none" }}>
        {printMode === "slip" ? (
          <RefillAppointmentSlip item={slipItem} issuedBy={slipItem?.createdBy} compact={slipPage.compact} />
        ) : (
        <>
        <div style={{ textAlign: "center", marginBottom: "20px" }}>
          <h2 style={{ margin: "0 0 5px 0" }}>
            ใบนำส่งผู้ป่วยรับบริการเติมเลือด (พขร.)
          </h2>
          <p style={{ margin: 0, fontSize: "14px" }}>
            ระบบสารสนเทศเครือข่ายคลังโลหิต จังหวัดเชียงราย (CRHRBU)
          </p>
          <p style={{ margin: "5px 0 0 0", fontSize: "12px", color: "#555" }}>
            วันที่ออกเอกสาร: {new Date().toLocaleDateString("th-TH")}
          </p>
        </div>

        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            marginBottom: "30px",
          }}
        >
          <thead>
            <tr style={{ background: "#f2f2f2" }}>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                ลำดับ
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                วันที่นัดเติม
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                ช่วงวันที่รับได้
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                เลขบัตรประชาชน / HN
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                ชื่อ-นามสกุล ผู้ป่วย
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                ส่วนประกอบเลือด
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                เลขถุงเลือด
              </th>
              <th style={{ border: "1px solid #000", padding: "8px" }}>
                รพ. ปลายทาง
              </th>
            </tr>
          </thead>
          <tbody>
            {(activeTab === "outbox" ? filteredOutboxList : filteredRefillList)
              .filter((item) => selectedIdsForExport.includes(item.id))
              .map((item, idx) => (
                <tr key={item.id || idx}>
                  <td style={{ border: "1px solid #000", textAlign: "center" }}>
                    {idx + 1}
                  </td>
                  <td style={{ border: "1px solid #000", textAlign: "center" }}>
                    {item.appointmentDate?.split("T")[0]}
                  </td>
                  <td
                    style={{
                      border: "1px solid #000",
                      textAlign: "center",
                      fontSize: "11px",
                    }}
                  >
                    {item.pickupStartDate?.split("T")[0]} ถึง{" "}
                    {item.pickupEndDate?.split("T")[0]}
                  </td>
                  <td style={{ border: "1px solid #000" }}>
                    {item.patientIdCard} {item.hn && `(${item.hn})`}
                  </td>
                  <td style={{ border: "1px solid #000", fontWeight: "bold" }}>
                    {item.patientName}
                  </td>
                  <td style={{ border: "1px solid #000", textAlign: "center" }}>
                    {item.productCode} หมู่ {item.bloodType} ({item.amount} ถุง)
                  </td>
                  <td style={{ border: "1px solid #000", textAlign: "center" }}>
                    {item.bagNumbers || "-"}
                  </td>
                  <td style={{ border: "1px solid #000" }}>
                    {item.destinationHospitalName}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: "25px",
          }}
        >
          <div style={{ textAlign: "center", width: "45%" }}>
            <p style={{ margin: "4px 0" }}>
              ลงชื่อ..........................................................ผู้ส่งมอบ
            </p>
            <p style={{ margin: "4px 0" }}>
              (..........................................................)
            </p>
            <p style={{ margin: "4px 0" }}>
              ตำแหน่ง เจ้าหน้าที่ห้องปฏิบัติการคลังเลือด
            </p>
          </div>
          <div style={{ textAlign: "center", width: "45%" }}>
            <p style={{ margin: "4px 0" }}>
              ลงชื่อ..........................................................พนักงานขับรถ
              (พขร.)
            </p>
            <p style={{ margin: "4px 0" }}>
              (..........................................................)
            </p>
            <p style={{ margin: "4px 0" }}>
              วันที่ ........../..................../..........
            </p>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}

export default PatientRefillView;
