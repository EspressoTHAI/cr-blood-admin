import { apiFetch } from "../api/apiClient";
import Icon from "../components/Icon";
import { useState, useEffect, useEffectEvent } from "react";

// ข้อความมาตรฐานเมื่อปฏิเสธประวัติแพ้เลือด (ตรงกับข้อมูลที่บันทึกอยู่เดิม)
const ALLERGY_DENY_TEXT = "ปฏิเสธการแพ้เลือด";

function BloodRequestForm({ user, apiBaseUrl, showToast, onFormSuccess }) {
  // --- MODULE 1 (v2.0): State สำหรับประเภทการขอเบิก ('patient' | 'stock') ---
  const [requestType, setRequestType] = useState("patient");

  // --- 1. State สำหรับฟอร์มใบขอเบิกโลหิต (ปรับปรุงตามเงื่อนไข: ตัด HN, AN, อายุ, เพศ, ICD10, ผู้ประสานงาน, หมายเหตุ HUB ออก และเปลี่ยน Ward เป็น Textbox เหมือนเดิม) ---
  const [requestForm, setRequestForm] = useState({
    patientName: "",
    diagnosis: "",
    ward: "",
    hb: "",
    hct: "",
    allergyHistory: "",
    allergyStatus: "", // "deny" = ปฏิเสธการแพ้เลือด, "has" = มีประวัติ (กรอกรายละเอียดใน allergyHistory)
    urgency: "Normal",
    bloodType: "O",
    rhFactor: "Positive",
    productCode: "",
    amount: 1,
    requestReason: "",
    otherReason: "", // สำหรับกรณีเลือก "อื่นๆ" ในเหตุผลสำรองคลัง
  });

  // 🎯 State สำหรับผู้บริจาคโลหิตทดแทน (One-to-Many Array)
  const initialDonorState = {
    relativeName: "",
    relationship: "",
    telephone: "",
    donationDate: "",
    donationBagNumber: "",
    donationHospitalId: "",
    remark: "",
  };

  const [donors, setDonors] = useState([{ ...initialDonorState }]);

  // 🎯 โหมดสำรองคลัง: กรอกจำนวนเป็นตาราง หมู่เลือด × ส่วนประกอบ (คีย์ "หมู่|รหัสส่วนประกอบ")
  const [stockItems, setStockItems] = useState({});
  const STOCK_BLOOD_GROUPS = ["O", "A", "B", "AB"];
  const stockKey = (group, code) => `${group}|${code}`;
  const updateStockItem = (group, code, value) => {
    const clean = value.replace(/[^\d]/g, "").slice(0, 4);
    setStockItems((prev) => ({ ...prev, [stockKey(group, code)]: clean }));
  };
  const buildStockItemList = () =>
    STOCK_BLOOD_GROUPS.flatMap((group) =>
      bloodProducts
        .map((p) => ({
          bloodType: group,
          productCode: p.productCode,
          amount: parseInt(stockItems[stockKey(group, p.productCode)] || "0", 10) || 0,
        }))
        .filter((item) => item.amount > 0),
    );

  const [bloodProducts, setBloodProducts] = useState([]);
  const [isGuidelineModalOpen, setIsGuidelineModalOpen] = useState(false);
  const [isAgreed, setIsAgreed] = useState(false);

  // --- State สำหรับจัดการผลิตภัณฑ์ (Admin) ---
  const [newProduct, setNewProduct] = useState({
    productCode: "",
    productName: "",
  });
  const [isSubmittingProduct, setIsSubmittingProduct] = useState(false);

  // 🎯 Helper Functions สำหรับจัดการ Donors Array
  const addDonor = () => {
    setDonors((prev) => [...prev, { ...initialDonorState }]);
  };

  const removeDonor = (index) => {
    if (donors.length <= 1) return;
    setDonors((prev) => prev.filter((_, i) => i !== index));
  };

  const updateDonor = (index, field, value) => {
    setDonors((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const resetDonors = () => {
    setDonors([{ ...initialDonorState }]);
  };

  // 🎯 Helper เช็ครายชื่อญาติผู้บริจาคซ้ำในฟอร์ม
  const hasDuplicateDonors = () => {
    if (requestType !== "patient") return false;
    const names = donors
      .map((d) => d.relativeName.trim().toLowerCase())
      .filter((n) => n !== "");
    return new Set(names).size !== names.length;
  };

  // ดึงข้อมูลผลิตภัณฑ์โลหิต
  const loadBloodProducts = () => {
    apiFetch(`${apiBaseUrl}/api/bloodbank/products`)
      .then((res) => {
        if (!res.ok) throw new Error("HTTP Status " + res.status);
        return res.json();
      })
      .then((rawResponse) => {
        let actualList = [];
        if (Array.isArray(rawResponse)) {
          actualList = rawResponse;
        } else if (rawResponse && Array.isArray(rawResponse.value)) {
          actualList = rawResponse.value;
        } else if (rawResponse && Array.isArray(rawResponse.data)) {
          actualList = rawResponse.data;
        }

        const normalizedProducts = actualList.map((item, index) => {
          const cleanItem = {};
          Object.keys(item).forEach((key) => {
            cleanItem[key.toLowerCase()] = item[key];
          });

          return {
            id:
              cleanItem.id ||
              cleanItem.product_id ||
              cleanItem.productid ||
              index,
            productCode: cleanItem.product_code || cleanItem.productcode || "",
            productName: cleanItem.product_name || cleanItem.productname || "",
          };
        });

        setBloodProducts(normalizedProducts);

        if (normalizedProducts.length > 0) {
          const firstCode = normalizedProducts[0].productCode;
          setRequestForm((prev) => ({
            ...prev,
            productCode: prev.productCode || firstCode,
          }));
        }
      })
      .catch((err) => {
        console.error("❌ Error loading blood products:", err);
        showToast(
          "⚠️ ระบบคลังไม่พบข้อมูลชิ้นส่วนโลหิต หรือยังไม่ได้เปิด Endpoint หลังบ้าน",
        );
      });
  };

  // useEffectEvent: โหลดใหม่เฉพาะเมื่อ apiBaseUrl เปลี่ยน (เหมือนเดิม) แต่ใช้ฟังก์ชันตัวล่าสุด
  const onLoadBloodProducts = useEffectEvent(() => {
    loadBloodProducts();
  });

  useEffect(() => {
    onLoadBloodProducts();
  }, [apiBaseUrl]);

  // --- ตรวจข้อมูลผู้ใช้ก่อนส่งใบคำขอ (ต้องมีโรงพยาบาลต้นสังกัดและเลขบัตรประจำตัวประชาชน) ---
  // null = ยังไม่ทราบ/ตรวจไม่สำเร็จ (ไม่บล็อกที่หน้าบ้าน หลังบ้านยังตรวจซ้ำทุกครั้ง)
  const [profileStatus, setProfileStatus] = useState(null);

  useEffect(() => {
    if (!apiBaseUrl) return;
    let cancelled = false;
    apiFetch(`${apiBaseUrl}/api/user/me/profile-status`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setProfileStatus(data);
      })
      .catch((err) => console.error("Error loading profile status:", err));
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, user?.id]);

  const isProfileIncomplete = profileStatus?.isComplete === false;
  const missingProfileItems = [
    profileStatus?.hasHospital === false ? "โรงพยาบาลต้นสังกัด" : null,
    profileStatus?.hasNationalId === false ? "เลขบัตรประจำตัวประชาชน" : null,
  ].filter(Boolean);
  const profileIncompleteMessage = `ข้อมูลผู้ใช้งานยังไม่ได้รับการอัปเดต${
    missingProfileItems.length ? ` (${missingProfileItems.join(" / ")})` : ""
  } โปรดติดต่อผู้ดูแลระบบ (Admin) ก่อนใช้งาน`;

  // --- บันทึกใบคำขอเบิกเลือด ---
  const handleRequestSubmit = (e) => {
    e.preventDefault();

    if (isProfileIncomplete) {
      showToast(`⚠️ ${profileIncompleteMessage}`);
      setIsGuidelineModalOpen(false);
      return;
    }

    if (requestType === "patient" && (requestForm.amount === "" || Number(requestForm.amount) <= 0 || !Number.isFinite(Number(requestForm.amount)))) {
      showToast("⚠️ จำนวนยูนิตที่ขอเบิกต้องมากกว่า 0");
      return;
    }

    for (let i = 0; i < donors.length; i++) {
      const d = donors[i];
      if (
        d.telephone &&
        d.telephone.trim() !== "" &&
        !/^\d{10}$/.test(d.telephone.trim())
      ) {
        showToast(
          `⚠️ เบอร์โทรศัพท์ของผู้บริจาคคนที่ ${i + 1} ต้องเป็นตัวเลข 10 หลัก`,
        );
        return;
      }
    }

    // MODULE 1 Validation: แยกตาม Request Type
    if (requestType === "patient") {
      if (
        !requestForm.patientName ||
        !requestForm.diagnosis ||
        !requestForm.productCode
      ) {
        showToast(
          "⚠️ กรุณากรอกข้อมูลทางคลินิกของผู้ป่วยและเลือกผลิตภัณฑ์ให้ครบถ้วน",
        );
        return;
      }

      // มติที่ประชุม: กรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง
      const hasHb = String(requestForm.hb ?? "").trim() !== "";
      const hasHct = String(requestForm.hct ?? "").trim() !== "";
      if (!hasHb && !hasHct) {
        showToast("⚠️ กรุณากรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง");
        return;
      }

      // ตรวจช่วงค่าเฉพาะช่องที่กรอก
      const hbVal = parseFloat(requestForm.hb);
      const hctVal = parseFloat(requestForm.hct);
      if (hasHb && (!Number.isFinite(hbVal) || hbVal < 0 || hbVal > 25)) {
        showToast("⚠️ ค่า Hb ต้องอยู่ระหว่าง 0 - 25 g/dL");
        return;
      }
      if (hasHct && (!Number.isFinite(hctVal) || hctVal < 0 || hctVal > 80)) {
        showToast("⚠️ ค่า Hct ต้องอยู่ระหว่าง 0 - 80 %");
        return;
      }

      // ประวัติการแพ้เลือด: บังคับเลือก และต้องระบุรายละเอียดเมื่อมีประวัติ
      if (!requestForm.allergyStatus) {
        showToast("⚠️ กรุณาเลือกประวัติการแพ้เลือด (ปฏิเสธ หรือ มีประวัติ)");
        return;
      }
      if (requestForm.allergyStatus === "has" && !requestForm.allergyHistory.trim()) {
        showToast("⚠️ กรุณาระบุรายละเอียดประวัติการแพ้เลือด");
        return;
      }

      if (hasDuplicateDonors()) {
        showToast("⚠️ พบรายชื่อญาติผู้บริจาคโลหิตซ้ำกัน กรุณาตรวจสอบข้อมูล");
        return;
      }
    } else if (requestType === "stock") {
      if (!requestForm.requestReason) {
        showToast("⚠️ กรุณาระบุเหตุผลการขอสำรองคลัง");
        return;
      }
      if (buildStockItemList().length === 0) {
        showToast("⚠️ กรุณากรอกจำนวนที่ต้องการอย่างน้อย 1 ช่อง (หมู่เลือด × ส่วนประกอบ)");
        return;
      }
      if (
        requestForm.requestReason === "อื่นๆ" &&
        !requestForm.otherReason.trim()
      ) {
        showToast("⚠️ กรุณาระบุเหตุผลเพิ่มเติมสำหรับการขอสำรองคลัง");
        return;
      }
    }

    if (!isGuidelineModalOpen) {
      setIsGuidelineModalOpen(true);
      return;
    }

    if (!isAgreed) {
      showToast(
        "⚠️ กรุณาติ๊กยอมรับข้อตกลงและ Guideline การเบิกโลหิตก่อนดำเนินการ",
      );
      return;
    }

    const currentHospitalId = user?.hospitalId || user?.hospital_id;

    // 🎯 สำรองคลัง: ส่งหลายหมู่เลือด/ส่วนประกอบในใบเดียว ผ่าน requests/create-batch
    if (requestType === "stock") {
      const batchPayload = {
        requestingHospitalId: currentHospitalId ? parseInt(currentHospitalId) : null,
        requestReason:
          requestForm.requestReason === "อื่นๆ"
            ? `อื่นๆ: ${requestForm.otherReason.trim()}`
            : requestForm.requestReason,
        urgency: requestForm.urgency,
        items: buildStockItemList(),
      };

      apiFetch(`${apiBaseUrl}/api/bloodbank/requests/create-batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batchPayload),
      })
        .then(async (res) => {
          const body = await res.json().catch(() => null);
          if (!res.ok) {
            if (body?.code === "PROFILE_INCOMPLETE") {
              setProfileStatus((prev) => ({ ...(prev || {}), isComplete: false }));
              setIsGuidelineModalOpen(false);
            }
            throw new Error(body?.message || "ไม่สามารถบันทึกได้");
          }
          return body;
        })
        .then((body) => {
          showToast(`💾 ${body?.message || "บันทึกใบคำขอเบิกสำรองคลังสำเร็จ!"}`);
          setStockItems({});
          setRequestForm((prev) => ({ ...prev, requestReason: "", otherReason: "", urgency: "Normal" }));
          setIsGuidelineModalOpen(false);
          setIsAgreed(false);
          if (onFormSuccess) onFormSuccess();
        })
        .catch((err) => showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`));
      return;
    }

    // Filter และ Map Donors Payload
    const cleanDonorsPayload =
      requestType === "patient"
        ? donors
            .filter((d) => d.relativeName.trim() !== "")
            .map((d) => ({
              relativeName: d.relativeName.trim(),
              relationship: d.relationship.trim() || null,
              telephone: d.telephone.trim() || null,
              donationDate: d.donationDate
                ? new Date(d.donationDate).toISOString()
                : null,
              donationBagNumber: d.donationBagNumber.trim() || null,
              donationHospitalId: d.donationHospitalId
                ? parseInt(d.donationHospitalId)
                : null,
              remark: d.remark.trim() || null,
            }))
        : [];

    const finalReason =
      requestType === "stock"
        ? requestForm.requestReason === "อื่นๆ"
          ? `อื่นๆ: ${requestForm.otherReason.trim()}`
          : requestForm.requestReason
        : null;

    // Payload รวมตาม Schema v2.0 เดิม
    const payload = {
      requestType: requestType,
      requestingHospitalId: currentHospitalId
        ? parseInt(currentHospitalId)
        : null,
      patientName:
        requestType === "patient" ? requestForm.patientName.trim() : null,
      diagnosis:
        requestType === "patient" ? requestForm.diagnosis.trim() : null,
      ward: requestType === "patient" ? requestForm.ward.trim() : null,
      // ช่องที่ไม่ได้กรอกส่งเป็น null (หลังบ้านและฐานข้อมูลรองรับค่าว่าง)
      hbLevel:
        requestType === "patient" && String(requestForm.hb ?? "").trim() !== ""
          ? parseFloat(requestForm.hb)
          : null,
      hctLevel:
        requestType === "patient" && String(requestForm.hct ?? "").trim() !== ""
          ? parseFloat(requestForm.hct)
          : null,
      allergyHistory:
        requestType === "patient"
          ? requestForm.allergyStatus === "deny"
            ? ALLERGY_DENY_TEXT
            : requestForm.allergyHistory.trim()
          : null,
      requestReason: finalReason,
      urgency: requestForm.urgency,
      bloodType: requestForm.bloodType,
      rhFactor: requestForm.rhFactor,
      productCode: requestForm.productCode,
      amount: parseInt(requestForm.amount),
      status: "Submitted",
      donors: cleanDonorsPayload,
    };

    apiFetch(`${apiBaseUrl}/api/bloodbank/requests/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) {
          // แสดงข้อความจากหลังบ้าน เช่น ข้อมูลผู้ใช้ยังไม่ครบ / โรงพยาบาลไม่ตรงกับบัญชี
          const body = await res.json().catch(() => null);
          if (body?.code === "PROFILE_INCOMPLETE") {
            setProfileStatus((prev) => ({ ...(prev || {}), isComplete: false }));
            setIsGuidelineModalOpen(false);
          }
          throw new Error(body?.message || "ไม่สามารถบันทึกได้");
        }
        return res.json();
      })
      .then(() => {
        showToast("💾 บันทึกใบคำขอเบิกส่วนประกอบโลหิตสำเร็จ!");

        setRequestForm({
          patientName: "",
          diagnosis: "",
          ward: "",
          hb: "",
          hct: "",
          allergyHistory: "",
          allergyStatus: "",
          urgency: "Normal",
          bloodType: "O",
          rhFactor: "Positive",
          productCode: bloodProducts[0]?.productCode || "",
          amount: 1,
          requestReason: "",
          otherReason: "",
        });

        resetDonors();
        setIsGuidelineModalOpen(false);
        setIsAgreed(false);

        if (onFormSuccess) onFormSuccess();
      })
      .catch((err) => showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`));
  };

  const handleAddProductSubmit = (e) => {
    e.preventDefault();
    if (!newProduct.productCode.trim() || !newProduct.productName.trim()) {
      showToast("⚠️ กรุณาระบุรหัสและชื่อผลิตภัณฑ์โลหิตให้ครบถ้วน");
      return;
    }

    setIsSubmittingProduct(true);
    apiFetch(`${apiBaseUrl}/api/bloodbank/products/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: newProduct.productCode.trim().toUpperCase(),
        productName: newProduct.productName.trim(),
      }),
    })
      .then((res) => {
        if (!res.ok)
          throw new Error("ไม่สามารถเพิ่มผลิตภัณฑ์ได้ รหัสนี้อาจซ้ำในระบบ");
        return res.json();
      })
      .then(() => {
        showToast("✅ เพิ่มผลิตภัณฑ์โลหิตใหม่ลงฐานข้อมูลสำเร็จ!");
        setNewProduct({ productCode: "", productName: "" });
        loadBloodProducts();
      })
      .catch((err) => showToast(`❌ ผิดพลาด: ${err.message}`))
      .finally(() => setIsSubmittingProduct(false));
  };

  const hasRequestAccess = user?.role !== "HUB_ADMIN";
  const isManagerAdmin =
    user?.role === "HUB_ADMIN" || user?.role === "NODE_ADMIN";

  const isHighHbWarning =
    requestType === "patient" && parseFloat(requestForm.hb) > 7.0;

  return (
    <div className="tab-core">
      <div className="form-header-title-box">
        <div className="form-title-main">
          ใบขอเบิกโลหิตและส่วนประกอบของโลหิต (v2.0 Network Edition)
        </div>
        <div className="form-title-sub">
          เครือข่ายระบบคลังโลหิตวิทยาประจำภูมิภาคจังหวัดเชียงราย
        </div>
      </div>

      <div className="form-container-white-modern">
        {hasRequestAccess && isProfileIncomplete && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              marginBottom: "20px",
              padding: "14px 16px",
              background: "#fef2f2",
              border: "1px solid #fca5a5",
              borderRadius: "10px",
              color: "#991b1b",
              fontSize: "14px",
              fontWeight: 600,
              lineHeight: 1.6,
            }}
          >
            <Icon name="warning" size={20} />
            <div>
              {profileIncompleteMessage}
              <div style={{ fontSize: "12px", fontWeight: 400, color: "#7f1d1d" }}>
                ระบบจะยังไม่อนุญาตให้ส่งใบคำขอเบิกเลือดจนกว่าผู้ดูแลระบบจะอัปเดตข้อมูล
                หลังผู้ดูแลระบบอัปเดตแล้ว กรุณาออกจากระบบและเข้าสู่ระบบใหม่
              </div>
            </div>
          </div>
        )}
        <form onSubmit={handleRequestSubmit} className="clinical-blood-form">
          {/* MODULE 1 (v2.0): Toggle Request Type */}
          <div style={{ marginBottom: "25px" }}>
            <label
              style={{
                fontSize: "14px",
                fontWeight: "bold",
                color: "#1e293b",
                display: "block",
                marginBottom: "8px",
              }}
            >
              ประเภทการเบิกโลหิต <span style={{ color: "#ef4444" }}>*</span>
            </label>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "12px",
              }}
            >
              <button
                type="button"
                onClick={() => setRequestType("patient")}
                style={{
                  padding: "12px",
                  borderRadius: "10px",
                  border:
                    requestType === "patient"
                      ? "2px solid #ef4444"
                      : "1px solid #cbd5e1",
                  background: requestType === "patient" ? "#fef2f2" : "#ffffff",
                  color: requestType === "patient" ? "#991b1b" : "#475569",
                  fontWeight: "bold",
                  cursor: "pointer",
                  fontSize: "14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                }}
              >
                <><Icon name="person" size={20} /> เบิกโลหิตสำหรับผู้ป่วย</>
              </button>
              <button
                type="button"
                onClick={() => setRequestType("stock")}
                style={{
                  padding: "12px",
                  borderRadius: "10px",
                  border:
                    requestType === "stock"
                      ? "2px solid #ef4444"
                      : "1px solid #cbd5e1",
                  background: requestType === "stock" ? "#fef2f2" : "#ffffff",
                  color: requestType === "stock" ? "#991b1b" : "#475569",
                  fontWeight: "bold",
                  cursor: "pointer",
                  fontSize: "14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                }}
              >
                <><Icon name="package" size={20} /> เบิกโลหิตเพื่อสำรองคลัง (ยังไม่ระบุผู้ป่วย)</>
              </button>
            </div>
          </div>

          {/* Clinical Hb Alert Banner */}
          {isHighHbWarning && (
            <div
              style={{
                background: "#fffbebe6",
                border: "1px solid #fcd34d",
                color: "#b45309",
                padding: "12px 16px",
                borderRadius: "8px",
                marginBottom: "20px",
                fontSize: "13px",
                display: "flex",
                alignItems: "center",
                gap: "10px",
              }}
            >
              <Icon name="warning" size={20} />
              <span>
                <strong>ข้อสังเกตทางคลินิก:</strong> ค่า Hb ของผู้ป่วยสูงกว่า
                7.0 g/dL ({requestForm.hb} g/dL) กรุณาประเมินภาวะ Tissue Hypoxia
                หรือข้อบ่งชี้พิเศษตาม Guideline
              </span>
            </div>
          )}

          {/* Dynamic Content Based on Request Type */}
          {requestType === "patient" ? (
            <>
              {/* Section 1: Clinical Patient Info */}
              <div className="form-section-title">
                ๑. ข้อมูลทั่วไปของผู้ป่วยและการวินิจฉัย
              </div>
              <div className="form-group-grid triple">
                <div className="input-block">
                  <label>ชื่อ - นามสกุล ผู้ป่วย *</label>
                  <input
                    type="text"
                    placeholder="ระบุ ชื่อ - นามสกุล คนไข้"
                    value={requestForm.patientName}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        patientName: e.target.value,
                      })
                    }
                    className="form-control-modern"
                  />
                </div>
                <div className="input-block">
                  <label>คำวินิจฉัยโรคเบื้องต้น (Diagnosis) *</label>
                  <input
                    type="text"
                    placeholder="เช่น Severe Anemia, GI Bleeding"
                    value={requestForm.diagnosis}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        diagnosis: e.target.value,
                      })
                    }
                    className="form-control-modern"
                  />
                </div>
                <div className="input-block">
                  <label>หอผู้ป่วย / ตึก (Ward)</label>
                  <input
                    type="text"
                    placeholder="เช่น ICU, LR, ศัลยกรรมชาย"
                    value={requestForm.ward}
                    onChange={(e) =>
                      setRequestForm({ ...requestForm, ward: e.target.value })
                    }
                    className="form-control-modern"
                  />
                </div>
              </div>

              {/* Section 2: Lab Investigation & Allergy */}
              <div className="form-section-title">
                ๒. ผลการทดสอบจากห้องปฏิบัติการ & ประวัติการแพ้
              </div>
              <div className="form-group-grid triple">
                <div className="input-block">
                  <label>Hemoglobin (Hb) [0-25] **</label>
                  <div className="input-unit-group">
                    <input
                      type="number"
                      step="0.1"
                      placeholder="เช่น 7.5"
                      value={requestForm.hb}
                      onChange={(e) =>
                        setRequestForm({ ...requestForm, hb: e.target.value })
                      }
                      className="form-control-modern"
                    />
                    <span className="unit-label">g/dL</span>
                  </div>
                </div>
                <div className="input-block">
                  <label>Hematocrit (Hct) [0-80] **</label>
                  <div className="input-unit-group">
                    <input
                      type="number"
                      step="0.1"
                      placeholder="เช่น 23.0"
                      value={requestForm.hct}
                      onChange={(e) =>
                        setRequestForm({ ...requestForm, hct: e.target.value })
                      }
                      className="form-control-modern"
                    />
                    <span className="unit-label">%</span>
                  </div>
                </div>
                <div className="input-block">
                  <label>ระดับความจำเป็นเร่งด่วนทางคลินิก</label>
                  <select
                    value={requestForm.urgency}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        urgency: e.target.value,
                      })
                    }
                    className="form-control-modern"
                  >
                    <option value="Normal">Normal (เบิกปกติ)</option>
                    <option value="Emergency">
                      Emergency (กรณีด่วนวิกฤตต้องใช้ทันที)
                    </option>
                  </select>
                </div>
              </div>
              <div style={{ marginTop: "6px", fontSize: "12px", color: "#64748b" }}>
                ** กรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง (กรอกทั้งสองช่องได้)
              </div>

              {/* MODULE 2 (v2.0): Allergy History — เลือก ปฏิเสธ / มีประวัติ (มีประวัติต้องระบุรายละเอียด) */}
              <div className="input-block" style={{ marginTop: "15px" }}>
                <label style={{ color: "#b45309", fontWeight: "bold" }}>
                  <><Icon name="warning" size={18} /> ประวัติการแพ้เลือด / Blood Transfusion Reaction <span style={{ color: "#dc2626" }}>*</span></>
                </label>
                <div role="radiogroup" aria-label="ประวัติการแพ้เลือด" style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                  {[
                    { value: "deny", label: ALLERGY_DENY_TEXT },
                    { value: "has", label: "มีประวัติการแพ้เลือด" },
                  ].map((option) => {
                    const active = requestForm.allergyStatus === option.value;
                    return (
                      <label
                        key={option.value}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "8px",
                          padding: "9px 14px",
                          border: `1px solid ${active ? (option.value === "has" ? "#f59e0b" : "#16a34a") : "#cbd5e1"}`,
                          borderRadius: "8px",
                          background: active ? (option.value === "has" ? "#fffbeb" : "#f0fdf4") : "#fff",
                          color: "#1e293b",
                          fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="radio"
                          name="allergyStatus"
                          value={option.value}
                          checked={active}
                          onChange={() =>
                            setRequestForm({
                              ...requestForm,
                              allergyStatus: option.value,
                              allergyHistory: option.value === "has" ? requestForm.allergyHistory : "",
                            })
                          }
                        />
                        {option.label}
                      </label>
                    );
                  })}
                </div>
                {requestForm.allergyStatus === "has" && (
                  <input
                    type="text"
                    placeholder="ระบุรายละเอียดการแพ้เลือด เช่น ชนิดผลิตภัณฑ์ อาการ และวันที่เกิด"
                    value={requestForm.allergyHistory}
                    maxLength={500}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        allergyHistory: e.target.value,
                      })
                    }
                    className="form-control-modern"
                    style={{ marginTop: "10px", border: "1px solid #fcd34d", background: "#fffbeb" }}
                  />
                )}
              </div>
            </>
          ) : (
            /* MODULE 1 (v2.0): Stock Reservation Section (Expanded Reasons) */
            <div
              style={{
                background: "#f8fafc",
                padding: "20px",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
                marginBottom: "20px",
              }}
            >
              <div className="form-section-title" style={{ marginTop: 0 }}>
                <><Icon name="package" size={20} /> ข้อมูลสำหรับการขอเลือดเพื่อสำรองคลัง</>
              </div>
              <div className="input-block" style={{ marginBottom: "15px" }}>
                <label style={{ fontWeight: "bold" }}>
                  เหตุผลในการขอสำรองคลัง *
                </label>
                <select
                  value={requestForm.requestReason}
                  onChange={(e) =>
                    setRequestForm({
                      ...requestForm,
                      requestReason: e.target.value,
                    })
                  }
                  className="form-control-modern"
                  style={{ width: "100%", padding: "10px" }}
                >
                  <option value="">-- เลือกเหตุผลในการสำรอง --</option>
                  <option value="Min Stock ต่ำ">Min Stock ต่ำ</option>
                  <option value="เตรียมรับ Refer">เตรียมรับ Refer</option>
                  <option value="สำรองช่วงวันหยุด">สำรองช่วงวันหยุด</option>
                  <option value="รองรับ Massive transfusion">
                    รองรับ Massive transfusion
                  </option>
                  <option value="รองรับ OR">รองรับ OR</option>
                  <option value="รองรับ Trauma">รองรับ Trauma</option>
                  <option value="เตรียมเคส High Risk">
                    เตรียมเคส High Risk
                  </option>
                  <option value="อื่นๆ">อื่น ๆ</option>
                </select>
              </div>

              {requestForm.requestReason === "อื่นๆ" && (
                <div className="input-block">
                  <label style={{ fontWeight: "bold", color: "#0284c7" }}>
                    ระบุเหตุผลเพิ่มเติม (อื่นๆ) *
                  </label>
                  <input
                    type="text"
                    placeholder="ระบุเหตุผลเพิ่มเติมที่นี่..."
                    value={requestForm.otherReason}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        otherReason: e.target.value,
                      })
                    }
                    className="form-control-modern"
                  />
                </div>
              )}
            </div>
          )}

          {/* Section 3: Blood Products Specs */}
          <div className="form-section-title" style={{ marginTop: "25px" }}>
            ๓. ชนิดส่วนประกอบของโลหิตและจำนวนยูนิตที่ประสงค์เบิก
          </div>
          <div className="component-selection-box">
            {requestType === "stock" ? (
              <div className="input-block">
                <div style={{ fontSize: "12px", color: "#64748b", marginBottom: "8px" }}>
                  กรอกจำนวนเฉพาะช่องที่ต้องการ (เว้นว่าง = ไม่ขอ) ส่งครั้งเดียวได้หลายหมู่เลือดและหลายส่วนประกอบ
                  ระบบจะแยกเป็นรายการตามหมู่เลือดบนกระดานให้เหมือนเดิม
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ borderCollapse: "collapse", width: "100%", minWidth: "360px" }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: "left", padding: "8px", fontSize: "13px", borderBottom: "1px solid #e2e8f0" }}>
                          หมู่เลือด
                        </th>
                        {bloodProducts.map((p) => (
                          <th
                            key={p.id}
                            title={p.productName}
                            style={{ padding: "8px", fontSize: "13px", borderBottom: "1px solid #e2e8f0", textAlign: "center" }}
                          >
                            {p.productCode}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {STOCK_BLOOD_GROUPS.map((group) => (
                        <tr key={group}>
                          <td style={{ padding: "8px", fontWeight: "bold", borderBottom: "1px solid #f1f5f9" }}>
                            หมู่ {group}
                          </td>
                          {bloodProducts.map((p) => (
                            <td key={p.id} style={{ padding: "6px", borderBottom: "1px solid #f1f5f9", textAlign: "center" }}>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`หมู่ ${group} ${p.productCode}`}
                                value={stockItems[stockKey(group, p.productCode)] || ""}
                                onChange={(e) => updateStockItem(group, p.productCode, e.target.value)}
                                className="form-control-modern"
                                style={{ width: "70px", textAlign: "center" }}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div style={{ marginTop: "10px", fontSize: "13px", color: "#0369a1", fontWeight: 600 }}>
                  รวม {buildStockItemList().length} รายการ /{" "}
                  {buildStockItemList().reduce((sum, item) => sum + item.amount, 0)} ยูนิต
                </div>
              </div>
            ) : (
            <>
            <div className="form-group-grid">
              <div className="input-block">
                <label>หมู่โลหิตหลัก (ABO Group)</label>
                <select
                  value={requestForm.bloodType}
                  onChange={(e) =>
                    setRequestForm({
                      ...requestForm,
                      bloodType: e.target.value,
                    })
                  }
                  className="form-control-modern"
                >
                  <option value="O">หมู่ O</option>
                  <option value="A">หมู่ A</option>
                  <option value="B">หมู่ B</option>
                  <option value="AB">หมู่ AB</option>
                  <option value="Unknown">Unknown (ยังไม่ทราบหมู่)</option>
                </select>
              </div>

              <div className="input-block">
                <label>ระบบหมู่เลือด Rh Factor</label>
                <select
                  value={requestForm.rhFactor}
                  onChange={(e) =>
                    setRequestForm({ ...requestForm, rhFactor: e.target.value })
                  }
                  className="form-control-modern"
                >
                  <option value="Positive">Rh Positive (+)</option>
                  <option value="Negative">Rh Negative (-)</option>
                </select>
              </div>
            </div>

            <div className="form-group-grid" style={{ marginTop: "20px" }}>
              <div className="input-block">
                <label>ชนิดส่วนประกอบของโลหิต (Blood Product) *</label>
                <select
                  value={requestForm.productCode}
                  onChange={(e) =>
                    setRequestForm({
                      ...requestForm,
                      productCode: e.target.value,
                    })
                  }
                  className="form-control-modern"
                >
                  {bloodProducts.map((product) => (
                    <option key={product.id} value={product.productCode}>
                      {product.productName
                        ? `${product.productName}`
                        : product.productCode}
                    </option>
                  ))}
                </select>
              </div>

              <div className="input-block">
                <label>จำนวนยูนิตที่ประสงค์เบิก (Unit) *</label>
                <div
                  className="product-qty-input"
                  style={{ display: "flex", alignItems: "center", gap: "10px" }}
                >
                  <input
                    type="number"
                    min="1"
                    value={requestForm.amount}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        // Keep an empty value while the user edits (important on iOS).
                        // Validation and integer conversion still happen on submit.
                        amount: e.target.value,
                      })
                    }
                    className="form-control-modern"
                    style={{ width: "120px" }}
                  />
                  <span
                    style={{
                      fontSize: "14px",
                      color: "#64748b",
                      fontWeight: "500",
                    }}
                  >
                    ยูนิต (Unit)
                  </span>
                </div>
              </div>
            </div>
            </>
            )}

            {/* Dynamic Donors Section (Rearranged Layout) */}
            {requestType === "patient" && (
              <div
                style={{
                  marginTop: "25px",
                  padding: "20px",
                  background: "#f8fafc",
                  borderRadius: "12px",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "15px",
                  }}
                >
                  <h4
                    style={{
                      margin: 0,
                      fontSize: "15px",
                      color: "#1e293b",
                      fontWeight: "bold",
                    }}
                  >
                    <><Icon name="users" size={20} /> ข้อมูลญาติผู้บริจาคโลหิตทดแทน (ถ้ามี)</>
                  </h4>
                  <span style={{ fontSize: "12px", color: "#64748b" }}>
                    ระบุได้หลายคนตามจริง
                  </span>
                </div>

                {/* Donor Cards Container */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr",
                    gap: "16px",
                    marginBottom: "15px",
                  }}
                >
                  {donors.map((donor, index) => (
                    <div
                      key={index}
                      style={{
                        background: "#ffffff",
                        border: "1px solid #cbd5e1",
                        borderRadius: "10px",
                        padding: "16px",
                        boxShadow: "0 2px 4px rgba(0,0,0,0.02)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "12px",
                          borderBottom: "1px solid #f1f5f9",
                          paddingBottom: "8px",
                        }}
                      >
                        <span
                          style={{
                            fontSize: "13px",
                            fontWeight: "bold",
                            color: "#0369a1",
                            background: "#e0f2fe",
                            padding: "2px 8px",
                            borderRadius: "4px",
                          }}
                        >
                          ผู้บริจาคคนที่ {index + 1}
                        </span>

                        {donors.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDonor(index)}
                            style={{
                              background: "#fee2e2",
                              color: "#ef4444",
                              border: "1px solid #fca5a5",
                              borderRadius: "6px",
                              padding: "4px 10px",
                              fontSize: "12px",
                              fontWeight: "600",
                              cursor: "pointer",
                            }}
                          >
                            <><Icon name="trash" size={15} /> ลบ</>
                          </button>
                        )}
                      </div>

                      {/* Row 1: ชื่อ | ความสัมพันธ์ | โทร */}
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "2fr 1fr 1fr",
                          gap: "10px",
                          marginBottom: "10px",
                        }}
                      >
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            ชื่อ - นามสกุล ผู้บริจาค
                          </label>
                          <input
                            type="text"
                            placeholder="นายสมชาย ใจดี"
                            value={donor.relativeName}
                            onChange={(e) =>
                              updateDonor(index, "relativeName", e.target.value)
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            ความสัมพันธ์
                          </label>
                          <input
                            type="text"
                            placeholder="บิดา / เพื่อน"
                            value={donor.relationship}
                            onChange={(e) =>
                              updateDonor(index, "relationship", e.target.value)
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            เบอร์โทรศัพท์ (10 หลัก)
                          </label>
                          <input
                            type="tel"
                            maxLength="10"
                            placeholder="0810000000"
                            value={donor.telephone}
                            onChange={(e) =>
                              updateDonor(index, "telephone", e.target.value)
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                      </div>

                      {/* Row 2: วันบริจาค | โรงพยาบาล | เลขถุง */}
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr 1fr",
                          gap: "10px",
                          marginBottom: "10px",
                        }}
                      >
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            วันบริจาค
                          </label>
                          <input
                            type="datetime-local"
                            value={donor.donationDate}
                            onChange={(e) =>
                              updateDonor(index, "donationDate", e.target.value)
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            โรงพยาบาล
                          </label>
                          <input
                            type="text"
                            placeholder="รพ.เชียงรายประชานุเคราะห์"
                            value={donor.donationHospitalId}
                            onChange={(e) =>
                              updateDonor(
                                index,
                                "donationHospitalId",
                                e.target.value,
                              )
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                        <div>
                          <label
                            style={{
                              fontSize: "11px",
                              color: "#475569",
                              display: "block",
                              marginBottom: "3px",
                            }}
                          >
                            เลขถุงโลหิต
                          </label>
                          <input
                            type="text"
                            placeholder="065-2607-001"
                            value={donor.donationBagNumber}
                            onChange={(e) =>
                              updateDonor(
                                index,
                                "donationBagNumber",
                                e.target.value,
                              )
                            }
                            className="form-control-modern"
                            style={{ width: "100%", padding: "7px 10px" }}
                          />
                        </div>
                      </div>

                      {/* Row 3: หมายเหตุ */}
                      <div>
                        <label
                          style={{
                            fontSize: "11px",
                            color: "#475569",
                            display: "block",
                            marginBottom: "3px",
                          }}
                        >
                          หมายเหตุ
                        </label>
                        <input
                          type="text"
                          placeholder="ระบุเพิ่มเติม (ถ้ามี)"
                          value={donor.remark}
                          onChange={(e) =>
                            updateDonor(index, "remark", e.target.value)
                          }
                          className="form-control-modern"
                          style={{ width: "100%", padding: "7px 10px" }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={addDonor}
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "#f0f9ff",
                    border: "1px dashed #0284c7",
                    borderRadius: "8px",
                    color: "#0369a1",
                    fontWeight: "bold",
                    fontSize: "13px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "6px",
                  }}
                >
                  <><Icon name="plus" size={16} /> เพิ่มผู้บริจาคโลหิตทดแทน</>
                </button>
              </div>
            )}
          </div>

          {hasRequestAccess ? (
            <div>
              <button
                type="submit"
                className="btn-submit-clinical-form"
                disabled={isProfileIncomplete}
                title={isProfileIncomplete ? profileIncompleteMessage : undefined}
                style={{
                  marginTop: "30px",
                  ...(isProfileIncomplete
                    ? { opacity: 0.5, cursor: "not-allowed" }
                    : {}),
                }}
              >
                <><Icon name="outbox" size={18} /> ส่งคำขอสนับสนุนโลหิต</>
              </button>

              {/* Workflow ใต้ปุ่มส่งคำขอ */}
              <div
                style={{
                  marginTop: "15px",
                  textAlign: "center",
                  background: "#f8fafc",
                  padding: "10px",
                  borderRadius: "8px",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    fontSize: "11px",
                    color: "#64748b",
                    marginBottom: "4px",
                    fontWeight: "bold",
                  }}
                >
                  <><Icon name="clipboard" size={16} /> ขั้นตอนการดำเนินงานเครือข่าย (Workflow)</>
                </div>
                <div
                  style={{
                    fontSize: "12px",
                    color: "#0369a1",
                    fontWeight: "600",
                  }}
                >
                  Submitted ➔ Acknowledged ➔ Approved ➔ Shipping ➔ Received
                </div>
              </div>

              {/* ข้อความแจ้งเตือนหมดอายุ 48 ชม. */}
              <div
                style={{
                  fontSize: "12px",
                  color: "#b91c1c",
                  fontWeight: "600",
                  marginTop: "10px",
                  textAlign: "center",
                }}
              >
                <><Icon name="warning" size={16} /> เมื่ออนุมัติแล้ว กรุณารับภายใน 48 ชั่วโมง</>
                มิฉะนั้นระบบคืนคลังอัตโนมัติ
              </div>
            </div>
          ) : (
            <div className="role-warning-banner" style={{ marginTop: "20px" }}>
              <><Icon name="warning" size={18} /> แจ้งเตือนสิทธิ์: บัญชีผู้จัดการคลังกลางจังหวัด (HUB_ADMIN)</>
              มีหน้าที่พิจารณาอนุมัติจัดส่งโลหิตเท่านั้น
              ไม่ได้รับสิทธิ์ให้เขียนใบสั่งเบิกของตนเองได้
            </div>
          )}
        </form>

        {/* Section Management for Admin */}
        {isManagerAdmin && (
          <div
            style={{
              marginTop: "50px",
              paddingTop: "30px",
              borderTop: "2px dashed #cbd5e1",
            }}
          >
            <div
              className="form-section-title"
              style={{
                color: "#0f172a",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <><Icon name="settings" size={18} /> ๔. ส่วนจัดการคลังข้อมูลส่วนประกอบโลหิตจังหวัด (สำหรับ HUB /
              NODE ADMIN เท่านั้น)</>
            </div>

            <div
              style={{
                background: "#f8fafc",
                padding: "20px",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
                marginTop: "15px",
              }}
            >
              <h4
                style={{
                  margin: "0 0 15px 0",
                  fontSize: "14px",
                  color: "#334155",
                }}
              >
                <><Icon name="plus" size={18} /> เพิ่มชนิดส่วนประกอบโลหิตเข้าระบบเครือข่ายหลัก</>
              </h4>

              <form
                onSubmit={handleAddProductSubmit}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "15px",
                  alignItems: "flex-end",
                }}
              >
                <div style={{ flex: "1", minWidth: "150px" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      color: "#475569",
                      marginBottom: "6px",
                      fontWeight: "500",
                    }}
                  >
                    รหัสย่อผลิตภัณฑ์ (Product Code) *
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น FFP, PC, CRYO"
                    value={newProduct.productCode}
                    onChange={(e) =>
                      setNewProduct({
                        ...newProduct,
                        productCode: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                <div style={{ flex: "2", minWidth: "250px" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      color: "#475569",
                      marginBottom: "6px",
                      fontWeight: "500",
                    }}
                  >
                    ชื่อเต็มผลิตภัณฑ์ (Product Name) *
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น Fresh Frozen Plasma (FFP)"
                    value={newProduct.productName}
                    onChange={(e) =>
                      setNewProduct({
                        ...newProduct,
                        productName: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingProduct}
                  style={{
                    padding: "9px 20px",
                    background: "#0284c7",
                    color: "#fff",
                    border: "none",
                    borderRadius: "6px",
                    cursor: "pointer",
                    fontWeight: "600",
                    fontSize: "13px",
                  }}
                >
                  {isSubmittingProduct ? (
                    <>
                      <Icon name="hourglass" size={15} /> กำลังบันทึก...
                    </>
                  ) : (
                    <>
                      <Icon name="plus" size={15} /> บันทึกลงตาราง Database
                    </>
                  )}
                </button>
              </form>
            </div>

            <div style={{ marginTop: "20px" }}>
              <div
                style={{
                  fontSize: "12px",
                  color: "#64748b",
                  marginBottom: "6px",
                  fontWeight: "600",
                }}
              >
                <>
                  <Icon name="clipboard" size={15} /> รายชื่อผลิตภัณฑ์ที่เปิดใช้งานปัจจุบันในระบบเครือข่าย (
                  {bloodProducts.length} รายการ)
                </>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                {bloodProducts.map((p) => (
                  <span
                    key={p.id}
                    style={{
                      background: "#e0f2fe",
                      color: "#0369a1",
                      padding: "4px 10px",
                      borderRadius: "6px",
                      fontSize: "12px",
                      fontWeight: "500",
                      border: "1px solid #bae6fd",
                    }}
                  >
                    <>
                      <Icon name="package" size={14} /> <strong>{p.productCode}</strong>: {p.productName}
                    </>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Guideline Modal (พร้อม Version และหน่วยงาน) */}
      {isGuidelineModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            background: "rgba(15, 23, 42, 0.6)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 9999,
          }}
        >
          <div
            style={{
              background: "#fff",
              width: "550px",
              padding: "25px",
              borderRadius: "14px",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
          >
            <h3
              style={{
                margin: "0 0 5px 0",
                color: "#be123c",
                fontSize: "18px",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <><Icon name="clipboard" size={20} /> แนวทางปฏิบัติ (Guideline) เครือข่ายคลังโลหิต</>
            </h3>
            <div
              style={{
                fontSize: "11px",
                color: "#64748b",
                marginBottom: "12px",
              }}
            >
              Version 2.0 | ปรับปรุงเมื่อ: พฤษภาคม 2026 | โดย
              ศูนย์บริการโลหิตและบริการโลหิตมาตรฐาน จังหวัดเชียงราย
            </div>

            <div
              style={{
                background: "#fff1f2",
                border: "1px solid #fecdd3",
                padding: "12px",
                borderRadius: "8px",
                fontSize: "13px",
                color: "#9f1239",
                marginBottom: "15px",
                lineHeight: "1.6",
                maxHeight: "200px",
                overflowY: "auto",
              }}
            >
              <strong><Icon name="pin" size={16} /> โปรดตรวจสอบเกณฑ์การเบิกโลหิตก่อนยืนยัน:</strong>
              <ol style={{ paddingLeft: "20px", margin: "5px 0 0 0" }}>
                <li>
                  กรณี <b>Hb {">"} 7.0 g/dL</b>{" "}
                  ผู้ป่วยต้องไม่มีอาการของภาวะซีดวิกฤต หรือ Tissue Hypoxia
                </li>
                <li>
                  กรณีขอเลือดแบบ <b>Emergency (ฉุกเฉิน)</b> รพ.
                  ต้นทางต้องจัดเตรียมทีมขนส่งโลหิตและตัวอย่าง Crossmatch
                  ให้พร้อมทันที
                </li>
                <li>
                  การเบิกส่วนประกอบโลหิต FFP / PC / CRYO ต้องมีผลการตรวจ
                  Coagulation หรือ Platelet count ประกอบตามเกณฑ์
                </li>
                <li>
                  เมื่อคลังกลางอนุมัติแล้ว ต้องมารับโลหิตภายในระยะเวลา 48
                  ชั่วโมง
                  มิฉะนั้นระบบจะทำการคืนสต็อกเข้าคลังกลางเพื่อเคสอื่นทันที
                </li>
              </ol>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                cursor: "pointer",
                fontSize: "13px",
                fontWeight: "bold",
                color: "#1e293b",
                marginBottom: "20px",
              }}
            >
              <input
                type="checkbox"
                checked={isAgreed}
                onChange={(e) => setIsAgreed(e.target.checked)}
                style={{ width: "18px", height: "18px", cursor: "pointer" }}
              />
              ข้าพเจ้าได้ตรวจสอบข้อมูลข้างต้นถูกต้อง และยินยอมปฏิบัติตาม
              Guideline เครือข่ายคลังโลหิตจังหวัดเชียงราย
            </label>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
                borderTop: "1px solid #e2e8f0",
                paddingTop: "15px",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setIsGuidelineModalOpen(false);
                  setIsAgreed(false);
                }}
                style={{
                  padding: "8px 16px",
                  background: "#f1f5f9",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  color: "#475569",
                  fontWeight: "600",
                }}
              >
                ยกเลิก / แก้ไขข้อมูล
              </button>

              <button
                type="button"
                disabled={!isAgreed}
                onClick={handleRequestSubmit}
                style={{
                  padding: "8px 20px",
                  background: isAgreed ? "#10b981" : "#cbd5e1",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  cursor: isAgreed ? "pointer" : "not-allowed",
                  fontWeight: "bold",
                }}
              >
                <><Icon name="rocket" size={18} /> ยืนยันส่งใบคำขอเบิก</>
              </button>
            </div>
          </div>
        </div>
      )}
      <style>{`
        /* Responsive-only rules: keep existing form logic and inline styles intact. */
        .tab-core,
        .tab-core .form-container-white-modern,
        .tab-core .clinical-blood-form {
          min-width: 0;
          max-width: 100%;
          box-sizing: border-box;
        }

        .tab-core .clinical-blood-form input,
        .tab-core .clinical-blood-form select,
        .tab-core .clinical-blood-form textarea,
        .tab-core .clinical-blood-form button {
          max-width: 100%;
          box-sizing: border-box;
        }

        .tab-core .clinical-blood-form input,
        .tab-core .clinical-blood-form select,
        .tab-core .clinical-blood-form textarea {
          min-width: 0;
        }

        .tab-core .clinical-blood-form [style*="grid-template-columns: 2fr 1fr 1fr"],
        .tab-core .clinical-blood-form [style*="grid-template-columns: 1fr 1fr 1fr"] {
          min-width: 0;
        }

        @media (max-width: 768px) {
          .tab-core .form-header-title-box {
            overflow-wrap: anywhere;
          }

          .tab-core .clinical-blood-form [style*="grid-template-columns: 2fr 1fr 1fr"],
          .tab-core .clinical-blood-form [style*="grid-template-columns: 1fr 1fr 1fr"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }

          .tab-core .clinical-blood-form [style*="grid-template-columns: 1fr 1fr"] {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }

          .tab-core .clinical-blood-form input,
          .tab-core .clinical-blood-form select,
          .tab-core .clinical-blood-form textarea {
            font-size: 16px;
          }

          .tab-core .clinical-blood-form button {
            overflow-wrap: anywhere;
          }
        }

        @media (max-width: 480px) {
          .tab-core .form-header-title-box {
            padding-left: 12px;
            padding-right: 12px;
          }

          .tab-core .form-title-main {
            font-size: 18px;
            line-height: 1.4;
            overflow-wrap: anywhere;
          }

          .tab-core .form-title-sub {
            font-size: 12px;
            line-height: 1.5;
            overflow-wrap: anywhere;
          }

          .tab-core .clinical-blood-form [style*="grid-template-columns: 1fr 1fr"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }

          .tab-core .clinical-blood-form [style*="width: 120px"] {
            width: 100% !important;
          }

          .tab-core .clinical-blood-form button {
            min-height: 40px;
          }
        }

        @media (max-width: 600px) {
          .tab-core > div[style*="position: fixed"] {
            padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
            overflow-y: auto;
            box-sizing: border-box;
          }

          .tab-core > div[style*="position: fixed"] > div {
            width: 100% !important;
            max-width: 550px;
            max-height: calc(100dvh - 24px);
            overflow-y: auto;
            box-sizing: border-box;
          }
        }
      `}</style>
    </div>
  );
}

export default BloodRequestForm;
