import { useState, useEffect } from "react";

function Inventory({
  barcodeQuery,
  setBarcodeQuery,
  user,
  hospitals,
  apiBaseUrl,
  showToast,
  onActionRefresh,
  requests,
  onReceiveRequest,
  setExchangeBadgeCount,
}) {
  const [activeTab, setActiveTab] = useState("quickUpdate");

  // =================================================================
  // 🌟 [STATES] วิธีที่ 1: Quick Update (กรอกตัวเลขด่วน)
  // =================================================================
  const [quickStockForm, setQuickStockForm] = useState({
    productType: "PRC",
    source: "CENTER",
    o: 0,
    a: 0,
    b: 0,
    ab: 0,
  });
  const [isSubmittingQuick, setIsSubmittingQuick] = useState(false);

  // =================================================================
  // 🌟 [STATES] วิธีที่ 2: Scan & Add Blood Bag (รับเข้าคลังรายถุง)
  // =================================================================
  const [scanBagForm, setScanBagForm] = useState({
    bagNumber: "",
    productCode: "PRC",
    bloodType: "O",
    rh: "Positive",
    source: "RED_CROSS",
    expiryDate: "",
  });
  const [isSubmittingScan, setIsSubmittingScan] = useState(false);
  const [scannedUnitsList, setScannedUnitsList] = useState([]);
  const [allBloodUnits, setAllBloodUnits] = useState([]);

  // =================================================================
  // 🌟 [STATES] สำหรับระบบประวัติการตัดจ่ายหน้างาน (Transfusion / Deduct)
  // =================================================================
  const [transfusionLogs, setTransfusionLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [selectedTransfusionLog, setSelectedTransfusionLog] = useState(null);
  const [loadingTransfusionDetail, setLoadingTransfusionDetail] = useState(false);


  // ข้อมูลกรณี Patient Request หรือ Stock Request
  const [scannedBagInfo, setScannedBagInfo] = useState(null);
  const [isCheckingBag, setIsCheckingBag] = useState(false);

  const [stockPatientForm, setStockPatientForm] = useState({
    hn: "",
    patientName: "",
    diagnosis: "",
  });
  const [deductHb, setDeductHb] = useState("");
  const [deductHct, setDeductHct] = useState("");

  // =================================================================
  // 🌟 [STATES] สำหรับระบบกระดานกลางแลกเปลี่ยนโลหิต
  // =================================================================
  const [matchedHistory, setMatchedHistory] = useState([]);
  const [myExchangePosts, setMyExchangePosts] = useState([]);
  const [feedExchangePosts, setFeedExchangePosts] = useState([]);
  const [loadingExchange, setLoadingExchange] = useState(false);
  const [showExchangeForm, setShowExchangeForm] = useState(false);
  const [isSubmittingExchange, setIsSubmittingExchange] = useState(false);

  // ตัวกรองค้นหาประวัติแลกเปลี่ยน
  const [filterSearchBag, setFilterSearchBag] = useState("");
  const [filterSourceHosp, setFilterSourceHosp] = useState("");
  const [filterTargetHosp, setFilterTargetHosp] = useState("");
  const [filterStatus, setFilterStatus] = useState("");

  const [exchangeForm, setExchangeForm] = useState({
    bagNumber: "",
    bloodGroup: "O",
    rh: "Positive",
    productCode: "PRC",
    expiryDate: "",
    note: "",
    urgencyLevel: "NORMAL",
  });

  const currentHospitalId =
    user?.hospitalId || user?.hospital_id
      ? parseInt(user?.hospitalId || user?.hospital_id)
      : 1;

  // ฟังก์ชันตรวจสอบถุงเลือดที่สแกน
  const handleCheckBag = (bagNum) => {
    if (!bagNum.trim()) {
      setScannedBagInfo(null);
      return;
    }

    setIsCheckingBag(true);
    fetch(
      `${apiBaseUrl}/api/BloodBank/inventory/check-bag/${bagNum.trim()}?hospitalId=${currentHospitalId}`,
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "ไม่พบถุงเลือดนี้ในระบบ");
        }
        return data;
      })
      .then((data) => {
        setScannedBagInfo(data);
        if (!data.isPatientRequest) {
          setStockPatientForm({ hn: "", patientName: "", diagnosis: "" });
        }
      })
      .catch((err) => {
        showToast(`⚠️ ${err.message}`);
        setScannedBagInfo(null);
      })
      .finally(() => setIsCheckingBag(false));
  };

  // ฟังก์ชันดึงข้อมูลถุงเลือดทั้งหมด (Scanned Units)
  const fetchAllBloodUnits = () => {
    fetch(`${apiBaseUrl}/api/BloodBank/inventory`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        const units = Array.isArray(data) ? data : [];
        setAllBloodUnits(units);
        const myUnits = units.filter(
          (u) =>
            String(u.hospitalId || u.HospitalId) ===
              String(currentHospitalId) &&
            (u.status || u.Status) === "Available",
        );
        setScannedUnitsList(myUnits);
      })
      .catch((err) => console.error("Error fetching inventory units:", err));
  };

  const fetchTransfusionLogs = () => {
    setLoadingLogs(true);
    fetch(
      `${apiBaseUrl}/api/BloodBank/inventory/transfusion-logs?hospitalId=${currentHospitalId}`,
    )
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setTransfusionLogs(Array.isArray(data) ? data : []))
      .catch((err) => console.error("Error fetching transfusion logs:", err))
      .finally(() => setLoadingLogs(false));
  };

  const openTransfusionDetail = async (log) => {
    const logId = log?.id || log?.Id;
    if (!logId) return;

    setLoadingTransfusionDetail(true);
    try {
      const res = await fetch(
        `${apiBaseUrl}/api/BloodBank/inventory/transfusion-log/${logId}`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "ไม่สามารถดึงรายละเอียดการจ่ายเลือดได้");
      }
      setSelectedTransfusionLog(data);
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setLoadingTransfusionDetail(false);
    }
  };

  const fetchExchangeData = () => {
    if (!currentHospitalId) return;
    setLoadingExchange(true);

    const safeFetchJson = async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return [];
        return await res.json();
      } catch (err) {
        return [];
      }
    };

    Promise.all([
      safeFetchJson(
        `${apiBaseUrl}/api/BloodBank/exchange/my-posts/${currentHospitalId}`,
      ),
      safeFetchJson(
        `${apiBaseUrl}/api/BloodBank/exchange/feed/${currentHospitalId}`,
      ),
      safeFetchJson(
        `${apiBaseUrl}/api/BloodBank/exchange/matched-history/${currentHospitalId}`,
      ),
    ])
      .then(([myRes, feedRes, matchedRes]) => {
        const normalize = (list) =>
          (Array.isArray(list) ? list : []).map((item) => ({
            id: item.id || item.Id,
            bagNumber: item.bagNumber || item.BagNumber,
            bloodType:
              item.bloodType ||
              item.BloodType ||
              item.bloodGroup ||
              item.BloodGroup,
            rh: item.rh || item.Rh,
            sourceHospitalId:
              item.sourceHospitalId ||
              item.SourceHospitalId ||
              item.fromHospitalId,
            targetHospitalId: item.targetHospitalId || item.TargetHospitalId,
            note: item.note || item.Note,
            expiryDate: item.expiryDate || item.ExpiryDate,
            urgencyLevel: item.urgencyLevel || item.UrgencyLevel,
            matchedAt: item.matchedAt || item.MatchedAt,
            status: item.status || item.Status,
          }));

        const normalizedFeed = normalize(feedRes);
        setMyExchangePosts(normalize(myRes));
        setFeedExchangePosts(normalizedFeed);
        setMatchedHistory(normalize(matchedRes));

        if (typeof setExchangeBadgeCount === "function") {
          setExchangeBadgeCount(normalizedFeed.length);
        }
      })
      .finally(() => setLoadingExchange(false));
  };

  useEffect(() => {
    fetchAllBloodUnits();
    fetchExchangeData();
    if (activeTab === "deduct") {
      fetchTransfusionLogs();
    }
  }, [requests, activeTab]);

  // 1. บันทึกแบบ Quick Update (วิธีที่ 1)
  const handleQuickUpdateSubmit = (e) => {
    e.preventDefault();
    setIsSubmittingQuick(true);

    const payload = [
      {
        HospitalId: currentHospitalId,
        ProductType: quickStockForm.productType,
        BloodGroup: "O",
        Source: quickStockForm.source,
        Quantity: parseInt(quickStockForm.o) || 0,
      },
      {
        HospitalId: currentHospitalId,
        ProductType: quickStockForm.productType,
        BloodGroup: "A",
        Source: quickStockForm.source,
        Quantity: parseInt(quickStockForm.a) || 0,
      },
      {
        HospitalId: currentHospitalId,
        ProductType: quickStockForm.productType,
        BloodGroup: "B",
        Source: quickStockForm.source,
        Quantity: parseInt(quickStockForm.b) || 0,
      },
      {
        HospitalId: currentHospitalId,
        ProductType: quickStockForm.productType,
        BloodGroup: "AB",
        Source: quickStockForm.source,
        Quantity: parseInt(quickStockForm.ab) || 0,
      },
    ];

    fetch(`${apiBaseUrl}/api/BloodBank/inventory/update-quantity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("ไม่สามารถบันทึกยอดด่วนได้");
        return res.json();
      })
      .then(() => {
        showToast("✅ บันทึกยอดคลังแบบด่วน (Quick Update) เรียบร้อยแล้ว");
        if (onActionRefresh) onActionRefresh();
      })
      .catch((err) => showToast(`❌ ผิดพลาด: ${err.message}`))
      .finally(() => setIsSubmittingQuick(false));
  };

  // 2. บันทึกแบบ Scan Blood Bag (วิธีที่ 2)
  const handleScanBagSubmit = (e) => {
    e.preventDefault();
    if (!scanBagForm.bagNumber.trim() || !scanBagForm.expiryDate) {
      showToast("⚠️ กรุณาระบุหมายเลขถุงเลือดและวันหมดอายุให้ครบถ้วน");
      return;
    }

    setIsSubmittingScan(true);
    const payload = [
      {
        BagNumber: scanBagForm.bagNumber.trim().toUpperCase(),
        bagNumber: scanBagForm.bagNumber.trim().toUpperCase(),
        BloodType: scanBagForm.bloodType,
        bloodType: scanBagForm.bloodType,
        ProductCode: scanBagForm.productCode,
        productCode: scanBagForm.productCode,
        Status: "Available",
        status: "Available",
        HospitalId: currentHospitalId,
        hospitalId: currentHospitalId,
        ExpiryDate: scanBagForm.expiryDate,
        expiryDate: scanBagForm.expiryDate,
        Source: scanBagForm.source,
        source: scanBagForm.source,
      },
    ];

    fetch(`${apiBaseUrl}/api/BloodBank/inventory/add-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("ไม่สามารถบันทึกถุงเลือดเข้าคลังได้");
        return res.json();
      })
      .then(() => {
        showToast(
          `✅ รับถุงเลือด ${scanBagForm.bagNumber} (${
            scanBagForm.source === "RED_CROSS" ? "สภากาชาดไทย" : "รพ.ศูนย์"
          }) สำเร็จ`,
        );
        setScanBagForm({
          ...scanBagForm,
          bagNumber: "",
          expiryDate: "",
        });

        fetchAllBloodUnits();
        if (onActionRefresh) onActionRefresh();
      })
      .catch((err) => showToast(`❌ ผิดพลาด: ${err.message}`))
      .finally(() => setIsSubmittingScan(false));
  };

  // 3. บันทึกตัดจ่ายใช้โลหิตหน้างาน (Transfusion / Usage)
  const handleDeductSubmit = () => {
    const bagNum = barcodeQuery.trim();

    if (!bagNum) {
      showToast("⚠️ กรุณาสแกนหรือระบุหมายเลขถุงเลือด");
      return;
    }

    if (!scannedBagInfo) {
      showToast("⚠️ กรุณายืนยันการสแกนถุงเลือดก่อนตัดจ่าย");
      return;
    }

    if (!deductHb || !deductHct) {
      showToast("⚠️ กรุณาระบุระดับ Hb และ Hct ณ เวลาที่นำเลือดไปใช้จริง");
      return;
    }

    let payload = {
      HbLevel: parseFloat(deductHb),
      HctLevel: parseFloat(deductHct),
      UserId: user?.id || 0,
    };

    if (scannedBagInfo.isPatientRequest && !scannedBagInfo.isOverridePatient) {
      payload.PatientId = scannedBagInfo.hn;
      payload.PatientName = scannedBagInfo.patientName;
      payload.Diagnosis = scannedBagInfo.diagnosis;
    } else {
      if (!stockPatientForm.hn.trim() || !stockPatientForm.patientName.trim()) {
        showToast("⚠️ กรุณาระบุ HN และชื่อผู้ป่วยรับเลือดให้ครบถ้วน");
        return;
      }
      payload.PatientId = stockPatientForm.hn.trim();
      payload.PatientName = stockPatientForm.patientName.trim();
      payload.Diagnosis = stockPatientForm.diagnosis.trim();
    }

    fetch(`${apiBaseUrl}/api/BloodBank/inventory/use-bag/${bagNum}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.message || "เกิดข้อผิดพลาดในการตัดคลัง");
        }
        return res.json();
      })
      .then((data) => {
        showToast(`🎯 ${data.message}`);
        setBarcodeQuery("");
        setDeductHb("");
        setDeductHct("");
        setScannedBagInfo(null);
        setStockPatientForm({ hn: "", patientName: "", diagnosis: "" });
        fetchAllBloodUnits();
        fetchTransfusionLogs();
        if (onActionRefresh) onActionRefresh();
      })
      .catch((err) => showToast(`❌ ตัดยอดไม่สำเร็จ: ${err.message}`));
  };

  const handleExchangePostSubmit = (e) => {
    e.preventDefault();
    if (!exchangeForm.bagNumber.trim() || !exchangeForm.expiryDate) {
      showToast("⚠️ กรุณาระบุหมายเลขถุงโลหิตและวันหมดอายุให้ครบถ้วน");
      return;
    }

    setIsSubmittingExchange(true);
    const payload = {
      bagNumber: exchangeForm.bagNumber.trim().toUpperCase(),
      bloodType: exchangeForm.bloodGroup,
      rh: exchangeForm.rh,
      productCode: exchangeForm.productCode,
      expiryDate: exchangeForm.expiryDate,
      fromHospitalId: currentHospitalId,
      note: exchangeForm.note.trim(),
      urgencyLevel: exchangeForm.urgencyLevel,
    };

    fetch(`${apiBaseUrl}/api/BloodBank/exchange/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(data.message || "เกิดข้อผิดพลาดในการบันทึก");
        return data;
      })
      .then(() => {
        showToast("✅ บันทึกข้อมูลและส่งประกาศขึ้นกระดานกลางสำเร็จ");
        setExchangeForm({
          bagNumber: "",
          bloodGroup: "O",
          rh: "Positive",
          productCode: "PRC",
          expiryDate: "",
          note: "",
          urgencyLevel: "NORMAL",
        });
        setShowExchangeForm(false);
        fetchExchangeData();
        fetchAllBloodUnits();
      })
      .catch((err) => showToast(`❌ ล้มเหลว: ${err.message}`))
      .finally(() => setIsSubmittingExchange(false));
  };

  const handleMatchExchangePost = (postId) => {
    if (
      !window.confirm(
        "คุณต้องการยืนยันการกดขอสลับเปลี่ยนคลังย่อยโลหิตยูนิตนี้ใช่หรือไม่?",
      )
    )
      return;

    fetch(`${apiBaseUrl}/api/BloodBank/exchange/match/${postId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchingHospitalId: currentHospitalId }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(data.message || "ไม่สามารถทำรายการจับคู่ได้");
        return data;
      })
      .then((data) => {
        showToast(data.message || "🤝 จับคู่สำเร็จ!");
        fetchExchangeData();
        fetchAllBloodUnits();
      })
      .catch((err) => showToast(`❌ ผิดพลาด: ${err.message}`));
  };

  const filteredMatchedHistory = matchedHistory.filter((item) => {
    const matchBag =
      !filterSearchBag ||
      item.bagNumber.toLowerCase().includes(filterSearchBag.toLowerCase());
    const matchSource =
      !filterSourceHosp ||
      String(item.sourceHospitalId) === String(filterSourceHosp);
    const matchTarget =
      !filterTargetHosp ||
      String(item.targetHospitalId) === String(filterTargetHosp);
    const matchStatus = !filterStatus || item.status === filterStatus;
    return matchBag && matchSource && matchTarget && matchStatus;
  });

  const getTabStyle = (isActive, isSpecial = false) => ({
    padding: "10px 18px",
    fontSize: "13px",
    borderRadius: "8px",
    cursor: "pointer",
    fontWeight: "bold",
    border: "none",
    background: isActive
      ? isSpecial
        ? "#f59e0b"
        : "#0284c7"
      : isSpecial
        ? "#fef3c7"
        : "#f1f5f9",
    color: isActive ? "#fff" : isSpecial ? "#b45309" : "#475569",
    transition: "all 0.2s",
  });

  const getHospitalName = (id) => {
    const h = (hospitals || []).find((x) => String(x.id) === String(id));
    return h ? h.name : `รพ. #${id}`;
  };

  return (
    <div className="tab-core">
      <div className="page-title-row">
        <h2>🩸 การบริหารจัดการและการตัดจ่ายคลังโลหิตหน้างาน</h2>
      </div>

      {/* 🧭 Navigation Menu Tabs */}
      <div
        style={{
          display: "flex",
          gap: "10px",
          marginBottom: "25px",
          borderBottom: "2px solid #e2e8f0",
          paddingBottom: "15px",
          flexWrap: "wrap",
        }}
      >
        <button
          onClick={() => setActiveTab("quickUpdate")}
          style={getTabStyle(activeTab === "quickUpdate")}
        >
          ✏️ วิธีที่ 1: ปรับยอดด่วน (Quick Update)
        </button>

        <button
          onClick={() => setActiveTab("scanBag")}
          style={getTabStyle(activeTab === "scanBag")}
        >
          📷 วิธีที่ 2: รับถุงเลือดเข้าคลัง (Scan Blood Bag)
        </button>

        <button
          onClick={() => setActiveTab("deduct")}
          style={getTabStyle(activeTab === "deduct")}
        >
          💉 ตัดยอดการใช้โลหิตหน้างาน (Transfusion)
        </button>

        <button
          onClick={() => setActiveTab("exchange")}
          style={{
            ...getTabStyle(activeTab === "exchange", true),
            display: "flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <span>⚠️ กระดานแลกเปลี่ยนโลหิต</span>
          {feedExchangePosts.length > 0 && (
            <span
              style={{
                background: "#ef4444",
                color: "#ffffff",
                fontSize: "11px",
                fontWeight: "bold",
                padding: "2px 7px",
                borderRadius: "9999px",
              }}
            >
              {feedExchangePosts.length}
            </span>
          )}
        </button>
      </div>

      <div style={{ marginBottom: "35px" }}>
        {/* ================================================================= */}
        {/* ✏️ TAB 1: Quick Update */}
        {/* ================================================================= */}
        {activeTab === "quickUpdate" && (
          <div
            style={{
              background: "#f8fafc",
              padding: "24px",
              borderRadius: "14px",
              border: "1px solid #cbd5e1",
            }}
          >
            <h3
              style={{
                margin: "0 0 8px 0",
                fontSize: "15px",
                color: "#0f172a",
                fontWeight: "bold",
              }}
            >
              ✏️ วิธีที่ 1: ปรับยอดคงคลังแบบรวดเร็ว (Quick Update)
            </h3>
            <p
              style={{
                fontSize: "12px",
                color: "#64748b",
                marginBottom: "20px",
              }}
            >
              เหมาะสมสำหรับการตรวจนับสต๊อกสิ้นวัน โดยระบุชนิด แหล่งที่มา
              และจำนวนหมู่เลือด
            </p>

            <form
              onSubmit={handleQuickUpdateSubmit}
              style={{ display: "flex", flexDirection: "column", gap: "15px" }}
            >
              <div style={{ display: "flex", gap: "15px" }}>
                <div style={{ flex: 1 }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    ชนิดผลิตภัณฑ์ (Product)
                  </label>
                  <select
                    value={quickStockForm.productType}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        productType: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "13px",
                    }}
                  >
                    <option value="PRC">Packed Red Cells (PRC)</option>
                    <option value="FFP">Fresh Frozen Plasma (FFP)</option>
                    <option value="PC">Platelet Concentrate (PC)</option>
                    <option value="CRYO">Cryoprecipitate (CRYO)</option>
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    แหล่งที่มา (Source)
                  </label>
                  <select
                    value={quickStockForm.source}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        source: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "13px",
                    }}
                  >
                    <option value="CENTER">🏥 โรงพยาบาลศูนย์ (CENTER)</option>
                    <option value="RED_CROSS">
                      🩸 สภากาชาดไทย (RED_CROSS)
                    </option>
                  </select>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  gap: "12px",
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    หมู่ O
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={quickStockForm.o}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        o: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                      fontSize: "14px",
                    }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    หมู่ A
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={quickStockForm.a}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        a: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                      fontSize: "14px",
                    }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    หมู่ B
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={quickStockForm.b}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        b: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                      fontSize: "14px",
                    }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#334155",
                    }}
                  >
                    หมู่ AB
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={quickStockForm.ab}
                    onChange={(e) =>
                      setQuickStockForm({
                        ...quickStockForm,
                        ab: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                      fontSize: "14px",
                    }}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmittingQuick}
                style={{
                  background: "#0284c7",
                  color: "white",
                  border: "none",
                  padding: "12px",
                  borderRadius: "8px",
                  fontWeight: "bold",
                  cursor: "pointer",
                  marginTop: "10px",
                }}
              >
                {isSubmittingQuick
                  ? "⏳ กำลังบันทึก..."
                  : "💾 บันทึกยอดคลังด่วน"}
              </button>
            </form>
          </div>
        )}

        {/* ================================================================= */}
        {/* 📷 TAB 2: Scan Blood Bag */}
        {/* ================================================================= */}
        {activeTab === "scanBag" && (
          <div
            style={{
              background: "#f0fdf4",
              padding: "24px",
              borderRadius: "14px",
              border: "1px solid #bbf7d0",
            }}
          >
            <h3
              style={{
                margin: "0 0 8px 0",
                fontSize: "15px",
                color: "#166534",
                fontWeight: "bold",
              }}
            >
              📷 วิธีที่ 2: รับถุงเลือดเข้าคลังด้วยการสแกน / คีย์รายใบ (Scan
              Blood Bag)
            </h3>
            <p
              style={{
                fontSize: "12px",
                color: "#15803d",
                marginBottom: "20px",
              }}
            >
              บันทึกข้อมูลแบบระบุรายถุง เพื่อเก็บประวัติ วันหมดอายุ
              และแหล่งที่มา (ระบบจะนำไปรวมเข้า Dashboard อัตโนมัติ)
            </p>

            <form
              onSubmit={handleScanBagSubmit}
              style={{ display: "flex", flexDirection: "column", gap: "15px" }}
            >
              <div
                style={{ display: "flex", flexDirection: "column", gap: "6px" }}
              >
                <label
                  style={{
                    fontSize: "12px",
                    fontWeight: "bold",
                    color: "#166534",
                  }}
                >
                  Barcode / หมายเลขถุงเลือด *
                </label>
                <input
                  type="text"
                  required
                  placeholder="สแกนหรือพิมพ์หมายเลขถุงเลือด เช่น CR001..."
                  value={scanBagForm.bagNumber}
                  onChange={(e) =>
                    setScanBagForm({
                      ...scanBagForm,
                      bagNumber: e.target.value,
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "12px",
                    borderRadius: "8px",
                    border: "2px solid #86efac",
                    boxSizing: "border-box",
                    fontSize: "14px",
                    fontWeight: "bold",
                  }}
                />
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: "15px",
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#166534",
                    }}
                  >
                    ชนิดผลิตภัณฑ์
                  </label>
                  <select
                    value={scanBagForm.productCode}
                    onChange={(e) =>
                      setScanBagForm({
                        ...scanBagForm,
                        productCode: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                    }}
                  >
                    <option value="PRC">Packed Red Cells (PRC)</option>
                    <option value="FFP">Fresh Frozen Plasma (FFP)</option>
                    <option value="PC">Platelet Concentrate (PC)</option>
                    <option value="CRYO">Cryoprecipitate (CRYO)</option>
                  </select>
                </div>

                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#166534",
                    }}
                  >
                    หมู่เลือด (Blood Group)
                  </label>
                  <select
                    value={scanBagForm.bloodType}
                    onChange={(e) =>
                      setScanBagForm({
                        ...scanBagForm,
                        bloodType: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                    }}
                  >
                    <option value="O">หมู่ O</option>
                    <option value="A">หมู่ A</option>
                    <option value="B">หมู่ B</option>
                    <option value="AB">หมู่ AB</option>
                  </select>
                </div>

                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "12px",
                      fontWeight: "bold",
                      marginBottom: "6px",
                      color: "#166534",
                    }}
                  >
                    แหล่งที่มา (Source)
                  </label>
                  <select
                    value={scanBagForm.source}
                    onChange={(e) =>
                      setScanBagForm({
                        ...scanBagForm,
                        source: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                    }}
                  >
                    <option value="CENTER">🏥 โรงพยาบาลศูนย์ (CENTER)</option>
                    <option value="RED_CROSS">
                      🩸 สภากาชาดไทย (RED_CROSS)
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "12px",
                    fontWeight: "bold",
                    marginBottom: "6px",
                    color: "#166534",
                  }}
                >
                  วันหมดอายุ (Expiry Date) *
                </label>
                <input
                  type="date"
                  required
                  value={scanBagForm.expiryDate}
                  onChange={(e) =>
                    setScanBagForm({
                      ...scanBagForm,
                      expiryDate: e.target.value,
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "10px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={isSubmittingScan}
                style={{
                  background: "#16a34a",
                  color: "white",
                  border: "none",
                  padding: "12px",
                  borderRadius: "8px",
                  fontWeight: "bold",
                  cursor: "pointer",
                  marginTop: "10px",
                }}
              >
                {isSubmittingScan
                  ? "⏳ กำลังบันทึก..."
                  : "➕ บันทึกรับถุงเลือดเข้าคลัง"}
              </button>
            </form>

            <div style={{ marginTop: "25px" }}>
              <h4
                style={{
                  fontSize: "13px",
                  color: "#166534",
                  marginBottom: "10px",
                }}
              >
                📋 รายการถุงเลือดที่สแกนรับเข้าคลังแล้วในระบบ (
                {scannedUnitsList.length} ถุง)
              </h4>
              {scannedUnitsList.length === 0 ? (
                <div
                  style={{
                    fontSize: "12px",
                    color: "#65a30d",
                    fontStyle: "italic",
                  }}
                >
                  ยังไม่มีการสแกนรับถุงเลือดรายใบในคลังนี้
                </div>
              ) : (
                <div
                  style={{
                    maxHeight: "200px",
                    overflowY: "auto",
                    background: "#fff",
                    borderRadius: "8px",
                    border: "1px solid #bbf7d0",
                    padding: "10px",
                  }}
                >
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "12px",
                      textAlign: "left",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid #e2e8f0",
                          color: "#475569",
                        }}
                      >
                        <th style={{ padding: "6px" }}>หมายเลขถุง</th>
                        <th style={{ padding: "6px" }}>ชนิด</th>
                        <th style={{ padding: "6px" }}>หมู่เลือด</th>
                        <th style={{ padding: "6px" }}>แหล่งที่มา</th>
                        <th style={{ padding: "6px" }}>หมดอายุ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scannedUnitsList.map((unit, idx) => {
                        const rawSource = unit.source || unit.Source;
                        const displaySource =
                          rawSource === "RED_CROSS"
                            ? "สภากาชาดไทย (RED_CROSS)"
                            : "CENTER";
                        return (
                          <tr
                            key={unit.id || idx}
                            style={{ borderBottom: "1px solid #f1f5f9" }}
                          >
                            <td
                              style={{
                                padding: "6px",
                                fontWeight: "bold",
                                color: "#166534",
                              }}
                            >
                              🩸 {unit.bagNumber || unit.BagNumber}
                            </td>
                            <td style={{ padding: "6px" }}>
                              {unit.productCode || unit.ProductCode}
                            </td>
                            <td style={{ padding: "6px" }}>
                              หมู่ {unit.bloodType || unit.BloodType}
                            </td>
                            <td
                              style={{
                                padding: "6px",
                                fontWeight:
                                  rawSource === "RED_CROSS" ? "bold" : "normal",
                                color:
                                  rawSource === "RED_CROSS"
                                    ? "#b91c1c"
                                    : "#334155",
                              }}
                            >
                              {displaySource}
                            </td>
                            <td style={{ padding: "6px" }}>
                              {unit.expiryDate || unit.ExpiryDate
                                ? new Date(
                                    unit.expiryDate || unit.ExpiryDate,
                                  ).toLocaleDateString("th-TH")
                                : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* 💉 TAB 3: Transfusion / Deduct */}
        {/* ================================================================= */}
        {activeTab === "deduct" && (
          <div>
            <div
              style={{
                background: "#fff5f5",
                padding: "24px",
                borderRadius: "14px",
                border: "1px solid #fecdd3",
                marginBottom: "20px",
              }}
            >
              <h3
                style={{
                  margin: "0 0 10px 0",
                  fontSize: "15px",
                  color: "#be123c",
                  fontWeight: "bold",
                }}
              >
                🎯 บันทึกตัดจ่ายการใช้โลหิตหน้างาน (สำหรับผู้ป่วยจริง)
              </h3>
              <p
                style={{
                  fontSize: "12px",
                  color: "#e11d48",
                  marginBottom: "20px",
                }}
              >
                สแกนบาร์โค้ดถุงเลือดเพื่อตรวจสอบ และบันทึกค่า Hb/Hct ณ
                เวลานำเลือดไปใช้จริง
                พร้อมทั้งสามารถสลับเปลี่ยนผู้ป่วยในเคสวิกฤติได้ทันที
              </p>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "15px",
                  marginBottom: "20px",
                }}
              >
                {/* ช่องสแกนถุงเลือด */}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "13px",
                      marginBottom: "6px",
                      color: "#475569",
                      fontWeight: "bold",
                    }}
                  >
                    สแกนบาร์โค้ดถุงโลหิต *
                  </label>
                  <div style={{ display: "flex", gap: "10px" }}>
                    <input
                      type="text"
                      value={barcodeQuery}
                      onChange={(e) => setBarcodeQuery(e.target.value)}
                      placeholder="ยิงเลเซอร์รหัสบาร์โค้ดถุงโลหิตตรงนี้ แล้วกด Enter..."
                      style={{
                        flex: 1,
                        padding: "12px",
                        border: "2px solid #fda4af",
                        borderRadius: "8px",
                        fontWeight: "bold",
                        fontSize: "15px",
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleCheckBag(barcodeQuery);
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => handleCheckBag(barcodeQuery)}
                      disabled={isCheckingBag}
                      style={{
                        padding: "0 20px",
                        background: "#0284c7",
                        color: "white",
                        border: "none",
                        borderRadius: "8px",
                        fontWeight: "bold",
                        cursor: "pointer",
                      }}
                    >
                      {isCheckingBag ? "⏳ ตรวจสอบ..." : "🔍 ตรวจสอบถุง"}
                    </button>
                  </div>
                </div>

                {/* ------------------------------------------------------------- */}
                {/* แสดงผลหลังการสแกนถุงสำเร็จ */}
                {/* ------------------------------------------------------------- */}
                {scannedBagInfo && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "15px",
                    }}
                  >
                    {/* กล่องแสดงสถานะถุงเลือดที่สแกน */}
                    <div
                      style={{
                        background: "#f0fdf4",
                        padding: "12px 16px",
                        borderRadius: "8px",
                        border: "1px solid #86efac",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: "13px",
                      }}
                    >
                      <div>
                        <strong style={{ color: "#166534" }}>
                          🩸 ถุงเลือด: {scannedBagInfo.bagNumber}
                        </strong>
                        <span style={{ marginLeft: "12px", color: "#15803d" }}>
                          หมู่ {scannedBagInfo.bloodType} (
                          {scannedBagInfo.productCode})
                        </span>
                      </div>
                      <span
                        style={{
                          background: "#dcfce7",
                          color: "#15803d",
                          padding: "2px 8px",
                          borderRadius: "4px",
                          fontWeight: "bold",
                          fontSize: "11px",
                        }}
                      >
                        พร้อมใช้งาน
                      </span>
                    </div>

                    {/* กรณีที่ 1: ถุงเลือดมีผู้ป่วยเดิมผูกไว้ (Patient Request) */}
                    {scannedBagInfo.isPatientRequest && (
                      <div
                        style={{
                          background: "#eff6ff",
                          padding: "16px",
                          borderRadius: "10px",
                          border: "1px solid #bfdbfe",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            marginBottom: "10px",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "13px",
                              fontWeight: "bold",
                              color: "#1e40af",
                            }}
                          >
                            📌 ข้อมูลผู้ป่วยเดิมจากใบขอเบิก
                          </div>

                          {/* ปุ่มกดสลับเปลี่ยนผู้ป่วยเคสวิกฤติ */}
                          <button
                            type="button"
                            onClick={() =>
                              setScannedBagInfo({
                                ...scannedBagInfo,
                                isOverridePatient:
                                  !scannedBagInfo.isOverridePatient,
                              })
                            }
                            style={{
                              background: scannedBagInfo.isOverridePatient
                                ? "#64748b"
                                : "#dc2626",
                              color: "white",
                              border: "none",
                              padding: "5px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: "bold",
                              cursor: "pointer",
                            }}
                          >
                            {scannedBagInfo.isOverridePatient
                              ? "🔄 ยกเลิกการสลับผู้ป่วย (ใช้ชื่อเดิม)"
                              : "🚨 สลับเปลี่ยนผู้ป่วย (เคสวิกฤติหน้างาน)"}
                          </button>
                        </div>

                        {/* หากไม่ได้กดสลับ -> แสดงข้อมูลเดิม */}
                        {!scannedBagInfo.isOverridePatient ? (
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "1fr 1fr",
                              gap: "10px",
                              fontSize: "12px",
                              color: "#1e3a8a",
                            }}
                          >
                            <div>
                              <strong>ผู้ป่วย:</strong>{" "}
                              {scannedBagInfo.patientName || "-"}
                            </div>
                            <div>
                              <strong>HN:</strong> {scannedBagInfo.hn || "-"}
                            </div>
                            <div>
                              <strong>Diagnosis:</strong>{" "}
                              {scannedBagInfo.diagnosis || "-"}
                            </div>
                            <div>
                              <strong>Hb/Hct ตอนขอเลือด:</strong>{" "}
                              {scannedBagInfo.requestHb ?? "-"} g/dL /{" "}
                              {scannedBagInfo.requestHct ?? "-"}%
                            </div>
                          </div>
                        ) : (
                          /* หากกดสลับเคสวิกฤติ -> เปิดฟอร์มให้ระบุผู้ป่วยใหม่ */
                          <div
                            style={{
                              marginTop: "10px",
                              paddingTop: "10px",
                              borderTop: "1px dashed #93c5fd",
                            }}
                          >
                            <div
                              style={{
                                fontSize: "12px",
                                fontWeight: "bold",
                                color: "#dc2626",
                                marginBottom: "8px",
                              }}
                            >
                              ⚠️ กำลังสลับนำเลือดไปจ่ายให้ผู้ป่วยวิกฤติต่างเคส
                              (Emergency Override)
                            </div>
                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "1fr 1fr 1fr",
                                gap: "10px",
                              }}
                            >
                              <div>
                                <label
                                  style={{
                                    display: "block",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    marginBottom: "4px",
                                    color: "#1e3a8a",
                                  }}
                                >
                                  HN ผู้ป่วยวิกฤติ *
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder="ระบุ HN ใหม่"
                                  value={stockPatientForm.hn}
                                  onChange={(e) =>
                                    setStockPatientForm({
                                      ...stockPatientForm,
                                      hn: e.target.value,
                                    })
                                  }
                                  style={{
                                    width: "100%",
                                    padding: "8px",
                                    border: "1px solid #cbd5e1",
                                    borderRadius: "6px",
                                    boxSizing: "border-box",
                                  }}
                                />
                              </div>
                              <div>
                                <label
                                  style={{
                                    display: "block",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    marginBottom: "4px",
                                    color: "#1e3a8a",
                                  }}
                                >
                                  ชื่อ-นามสกุล *
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder="ระบุชื่อผู้ป่วยใหม่"
                                  value={stockPatientForm.patientName}
                                  onChange={(e) =>
                                    setStockPatientForm({
                                      ...stockPatientForm,
                                      patientName: e.target.value,
                                    })
                                  }
                                  style={{
                                    width: "100%",
                                    padding: "8px",
                                    border: "1px solid #cbd5e1",
                                    borderRadius: "6px",
                                    boxSizing: "border-box",
                                  }}
                                />
                              </div>
                              <div>
                                <label
                                  style={{
                                    display: "block",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    marginBottom: "4px",
                                    color: "#1e3a8a",
                                  }}
                                >
                                  Diagnosis
                                </label>
                                <input
                                  type="text"
                                  placeholder="สาเหตุฉุกเฉิน"
                                  value={stockPatientForm.diagnosis}
                                  onChange={(e) =>
                                    setStockPatientForm({
                                      ...stockPatientForm,
                                      diagnosis: e.target.value,
                                    })
                                  }
                                  style={{
                                    width: "100%",
                                    padding: "8px",
                                    border: "1px solid #cbd5e1",
                                    borderRadius: "6px",
                                    boxSizing: "border-box",
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* กรณีที่ 2: ถุงเลือดเบิกสำรองคลัง (Stock Request) */}
                    {!scannedBagInfo.isPatientRequest && (
                      <div
                        style={{
                          background: "#fffbe3",
                          padding: "16px",
                          borderRadius: "10px",
                          border: "1px solid #fef08a",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: "bold",
                            color: "#854d0e",
                            marginBottom: "10px",
                          }}
                        >
                          📦 ถุงเลือดเบิกสำรองคลัง (Stock Request) —
                          กรอกข้อมูลผู้ป่วยรับเลือด (Post-Patient Assignment)
                        </div>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr 1fr",
                            gap: "10px",
                          }}
                        >
                          <div>
                            <label
                              style={{
                                display: "block",
                                fontSize: "12px",
                                fontWeight: "bold",
                                marginBottom: "4px",
                                color: "#713f12",
                              }}
                            >
                              HN ผู้ป่วย *
                            </label>
                            <input
                              type="text"
                              required
                              placeholder="ระบุ HN"
                              value={stockPatientForm.hn}
                              onChange={(e) =>
                                setStockPatientForm({
                                  ...stockPatientForm,
                                  hn: e.target.value,
                                })
                              }
                              style={{
                                width: "100%",
                                padding: "8px",
                                border: "1px solid #cbd5e1",
                                borderRadius: "6px",
                                boxSizing: "border-box",
                              }}
                            />
                          </div>
                          <div>
                            <label
                              style={{
                                display: "block",
                                fontSize: "12px",
                                fontWeight: "bold",
                                marginBottom: "4px",
                                color: "#713f12",
                              }}
                            >
                              ชื่อ-นามสกุล ผู้ป่วย *
                            </label>
                            <input
                              type="text"
                              required
                              placeholder="ระบุชื่อผู้ป่วย"
                              value={stockPatientForm.patientName}
                              onChange={(e) =>
                                setStockPatientForm({
                                  ...stockPatientForm,
                                  patientName: e.target.value,
                                })
                              }
                              style={{
                                width: "100%",
                                padding: "8px",
                                border: "1px solid #cbd5e1",
                                borderRadius: "6px",
                                boxSizing: "border-box",
                              }}
                            />
                          </div>
                          <div>
                            <label
                              style={{
                                display: "block",
                                fontSize: "12px",
                                fontWeight: "bold",
                                marginBottom: "4px",
                                color: "#713f12",
                              }}
                            >
                              Diagnosis
                            </label>
                            <input
                              type="text"
                              placeholder="การวินิจฉัย"
                              value={stockPatientForm.diagnosis}
                              onChange={(e) =>
                                setStockPatientForm({
                                  ...stockPatientForm,
                                  diagnosis: e.target.value,
                                })
                              }
                              style={{
                                width: "100%",
                                padding: "8px",
                                border: "1px solid #cbd5e1",
                                borderRadius: "6px",
                                boxSizing: "border-box",
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ระบุค่า Hb / Hct ณ เวลาที่นำเลือดไปใช้จริง */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "15px",
                  }}
                >
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "13px",
                        marginBottom: "6px",
                        color: "#be123c",
                        fontWeight: "bold",
                      }}
                    >
                      Hb ณ เวลาที่นำเลือดไปใช้ (g/dL) *
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      placeholder="เช่น 7.5"
                      value={deductHb}
                      onChange={(e) => setDeductHb(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #cbd5e1",
                        borderRadius: "8px",
                        boxSizing: "border-box",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "13px",
                        marginBottom: "6px",
                        color: "#be123c",
                        fontWeight: "bold",
                      }}
                    >
                      Hct ณ เวลาที่นำเลือดไปใช้ (%) *
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      placeholder="เช่น 22.0"
                      value={deductHct}
                      onChange={(e) => setDeductHct(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #cbd5e1",
                        borderRadius: "8px",
                        boxSizing: "border-box",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                </div>
              </div>

              <button
                className="btn-action-primary"
                style={{
                  width: "100%",
                  background: "#e11d48",
                  border: "none",
                  padding: "14px",
                  borderRadius: "8px",
                  color: "white",
                  fontWeight: "bold",
                  fontSize: "14px",
                  cursor: "pointer",
                }}
                onClick={handleDeductSubmit}
              >
                💥 ยืนยันบันทึกหักยอดและจ่ายใช้จริงหน้างาน
              </button>
            </div>

            {/* ตารางประวัติการตัดจ่าย */}
            <div
              style={{
                background: "#ffffff",
                padding: "20px",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
              }}
            >
              <h3
                style={{
                  fontSize: "14px",
                  color: "#0f172a",
                  margin: "0 0 15px 0",
                  fontWeight: "bold",
                }}
              >
                📋 ประวัติการตัดจ่ายโลหิตหน้างานล่าสุด
              </h3>
              <div
                style={{
                  marginTop: "-8px",
                  marginBottom: "12px",
                  fontSize: "11px",
                  color: "#64748b",
                }}
              >
                💡 คลิกที่รายการเพื่อดูรายละเอียดผู้ป่วยและการใช้เลือด
              </div>

              {loadingLogs ? (
                <div style={{ fontSize: "12px", color: "#64748b" }}>
                  กำลังโหลดประวัติ...
                </div>
              ) : transfusionLogs.length === 0 ? (
                <div
                  style={{
                    fontSize: "12px",
                    color: "#94a3b8",
                    padding: "15px",
                    textAlign: "center",
                  }}
                >
                  ยังไม่มีรายการตัดจ่ายโลหิตในเวรปัจจุบัน
                </div>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "12px",
                      textAlign: "left",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          background: "#f8fafc",
                          borderBottom: "2px solid #e2e8f0",
                        }}
                      >
                        <th style={{ padding: "10px", color: "#475569" }}>
                          เวลาตัดจ่าย
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          HN ผู้ป่วย
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          หมายเลขถุงเลือด
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          หมู่เลือด
                        </th>
                        <th
                          style={{
                            padding: "10px",
                            color: "#475569",
                            textAlign: "center",
                          }}
                        >
                          สถานะ
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {transfusionLogs.slice(0, 15).map((log, idx) => (
                        <tr
                          key={log.id || idx}
                          onClick={() => openTransfusionDetail(log)}
                          title="คลิกเพื่อดูรายละเอียดการจ่ายเลือด"
                          style={{
                            borderBottom: "1px solid #f1f5f9",
                            cursor: "pointer",
                          }}
                        >
                          <td style={{ padding: "10px", color: "#64748b" }}>
                            {log.usedAt
                              ? new Date(log.usedAt).toLocaleString("th-TH")
                              : "-"}
                          </td>
                          <td
                            style={{
                              padding: "10px",
                              fontWeight: "bold",
                              color: "#0f172a",
                            }}
                          >
                            {log.patientId || log.PatientId}
                          </td>
                          <td
                            style={{
                              padding: "10px",
                              fontWeight: "bold",
                              color: "#be123c",
                            }}
                          >
                            🩸 {log.bagNumber || log.BagNumber}
                          </td>
                          <td style={{ padding: "10px" }}>
                            หมู่ {log.bloodType || log.BloodType || "-"}
                          </td>
                          <td style={{ padding: "10px", textAlign: "center" }}>
                            <span
                              style={{
                                background: "#dcfce7",
                                color: "#15803d",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                fontSize: "11px",
                                fontWeight: "bold",
                              }}
                            >
                              💉 จ่ายใช้งานแล้ว
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}


        {selectedTransfusionLog && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.58)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 10000,
              padding: "20px",
            }}
            onClick={() => setSelectedTransfusionLog(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: "min(760px, 96vw)",
                maxHeight: "88vh",
                overflowY: "auto",
                background: "#fff",
                borderRadius: "16px",
                boxShadow: "0 24px 60px rgba(15,23,42,0.25)",
                padding: "24px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid #e2e8f0",
                  paddingBottom: "14px",
                  marginBottom: "18px",
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: "18px",
                      fontWeight: 800,
                      color: "#0f172a",
                    }}
                  >
                    🩸 รายละเอียดการจ่ายโลหิต
                  </div>
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#64748b",
                      marginTop: "4px",
                    }}
                  >
                    ประวัติรายการนี้สามารถใช้เป็นข้อมูลตั้งต้นสำหรับรายงานในอนาคต
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTransfusionLog(null)}
                  style={{
                    border: "none",
                    background: "#f1f5f9",
                    borderRadius: "8px",
                    width: "36px",
                    height: "36px",
                    cursor: "pointer",
                    fontSize: "18px",
                  }}
                >
                  ✕
                </button>
              </div>

              {loadingTransfusionDetail ? (
                <div style={{ padding: "30px", textAlign: "center", color: "#64748b" }}>
                  กำลังโหลดรายละเอียด...
                </div>
              ) : (
                <div style={{ display: "grid", gap: "14px" }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                      gap: "10px",
                    }}
                  >
                    {[
                      ["เวลาตัดจ่าย", selectedTransfusionLog.usedAt, "datetime"],
                      ["HN ผู้ป่วย", selectedTransfusionLog.patientId],
                      ["ชื่อผู้ป่วย", selectedTransfusionLog.patientName],
                      ["วอร์ด / หน่วยงาน", selectedTransfusionLog.ward],
                    ].map(([label, value, type]) => (
                      <div
                        key={label}
                        style={{
                          padding: "13px",
                          border: "1px solid #e2e8f0",
                          borderRadius: "10px",
                          background: "#f8fafc",
                        }}
                      >
                        <div style={{ fontSize: "11px", color: "#64748b", marginBottom: "5px" }}>
                          {label}
                        </div>
                        <div style={{ fontSize: "14px", fontWeight: 700, color: "#0f172a" }}>
                          {type === "datetime" && value
                            ? new Date(value).toLocaleString("th-TH")
                            : value || "-"}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                      gap: "10px",
                    }}
                  >
                    {[
                      ["หมายเลขถุงเลือด", selectedTransfusionLog.bagNumber],
                      ["หมู่เลือด", selectedTransfusionLog.bloodType],
                      ["ผลิตภัณฑ์", selectedTransfusionLog.productCode],
                      ["แหล่งที่มา", selectedTransfusionLog.source],
                      ["Hb ก่อนใช้", selectedTransfusionLog.hbLevel ? `${selectedTransfusionLog.hbLevel} g/dL` : "-"],
                      ["Hct ก่อนใช้", selectedTransfusionLog.hctLevel ? `${selectedTransfusionLog.hctLevel}%` : "-"],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        style={{
                          padding: "13px",
                          border: "1px solid #e2e8f0",
                          borderRadius: "10px",
                        }}
                      >
                        <div style={{ fontSize: "11px", color: "#64748b", marginBottom: "5px" }}>
                          {label}
                        </div>
                        <div style={{ fontSize: "14px", fontWeight: 700, color: "#0f172a" }}>
                          {value || "-"}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div
                    style={{
                      padding: "14px",
                      borderRadius: "10px",
                      background: "#fff7ed",
                      border: "1px solid #fed7aa",
                    }}
                  >
                    <div style={{ fontSize: "11px", color: "#9a3412", marginBottom: "5px" }}>
                      Diagnosis / เหตุผลการใช้เลือด
                    </div>
                    <div style={{ fontSize: "14px", fontWeight: 700, color: "#7c2d12" }}>
                      {selectedTransfusionLog.diagnosis || "-"}
                    </div>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "10px",
                    }}
                  >
                    <div
                      style={{
                        padding: "14px",
                        borderRadius: "10px",
                        background: "#f0fdf4",
                        border: "1px solid #bbf7d0",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "#166534", marginBottom: "5px" }}>
                        โรงพยาบาล / สถานที่จ่าย
                      </div>
                      <div style={{ fontSize: "14px", fontWeight: 700, color: "#14532d" }}>
                        {selectedTransfusionLog.hospitalName || "-"}
                      </div>
                    </div>

                    <div
                      style={{
                        padding: "14px",
                        borderRadius: "10px",
                        background: "#eff6ff",
                        border: "1px solid #bfdbfe",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "#1d4ed8", marginBottom: "5px" }}>
                        สถานะ
                      </div>
                      <div style={{ fontSize: "14px", fontWeight: 700, color: "#1e3a8a" }}>
                        💉 จ่ายใช้งานแล้ว
                      </div>
                    </div>
                  </div>

                  {selectedTransfusionLog.request && (
                    <div
                      style={{
                        padding: "14px",
                        borderRadius: "10px",
                        border: "1px solid #e2e8f0",
                        background: "#fff",
                      }}
                    >
                      <div style={{ fontSize: "12px", fontWeight: 800, color: "#334155", marginBottom: "8px" }}>
                        📄 ข้อมูลใบคำขอที่เกี่ยวข้อง
                      </div>
                      <div style={{ fontSize: "12px", color: "#475569", lineHeight: 1.8 }}>
                        ใบคำขอ #{selectedTransfusionLog.request.id || "-"} ·{" "}
                        {selectedTransfusionLog.request.requestType || "-"} ·{" "}
                        ขอ {selectedTransfusionLog.request.amount ?? "-"} ถุง ·{" "}
                        สถานะ {selectedTransfusionLog.request.status || "-"}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "20px" }}>
                <button
                  type="button"
                  onClick={() => setSelectedTransfusionLog(null)}
                  style={{
                    padding: "9px 18px",
                    border: "none",
                    borderRadius: "8px",
                    background: "#e2e8f0",
                    color: "#334155",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ปิด
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* ⚠️ TAB 4: Exchange Board */}
        {/* ================================================================= */}
        {activeTab === "exchange" && (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "15px",
              }}
            >
              <div style={{ fontSize: "12px", color: "#64748b" }}>
                💡
                บันทึกและดึงข้อมูลเพื่อการสลับเปลี่ยนโลหิตใกล้หมดอายุระหว่างคลังย่อยในจังหวัด
              </div>
              <button
                onClick={() => setShowExchangeForm(!showExchangeForm)}
                style={{
                  padding: "8px 16px",
                  background: showExchangeForm ? "#475569" : "#b91c1c",
                  color: "white",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontWeight: "bold",
                  fontSize: "12px",
                }}
              >
                {showExchangeForm
                  ? "✖ ปิดหน้าต่างฟอร์ม"
                  : "📢 ประกาศนำเลือดใกล้หมดอายุขึ้นกระดานกลาง +"}
              </button>
            </div>

            {showExchangeForm && (
              <div
                style={{
                  background: "#ffffff",
                  padding: "20px",
                  borderRadius: "12px",
                  border: "2px solid #fca5a5",
                  marginBottom: "20px",
                }}
              >
                <form
                  onSubmit={handleExchangePostSubmit}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "15px",
                  }}
                >
                  <h4
                    style={{
                      margin: "0",
                      fontSize: "14px",
                      color: "#b91c1c",
                      fontWeight: "bold",
                    }}
                  >
                    ✍️ กรอกข้อมูลส่วนประกอบโลหิตเพื่อขึ้นประกาศแลกเปลี่ยนจังหวัด
                  </h4>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: "15px",
                    }}
                  >
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        หมายเลขถุงโลหิต *
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="คีย์รหัส หรือ สแกนบาร์โค้ด"
                        value={exchangeForm.bagNumber}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            bagNumber: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                          boxSizing: "border-box",
                        }}
                      />
                    </div>
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        หมู่โลหิตหลัก (ABO)
                      </label>
                      <select
                        value={exchangeForm.bloodGroup}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            bloodGroup: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                        }}
                      >
                        <option value="O">หมู่ O</option>
                        <option value="A">หมู่ A</option>
                        <option value="B">หมู่ B</option>
                        <option value="AB">หมู่ AB</option>
                      </select>
                    </div>
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        Rh Factor
                      </label>
                      <select
                        value={exchangeForm.rh}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            rh: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                        }}
                      >
                        <option value="Positive">Rh Positive (+)</option>
                        <option value="Negative">Rh Negative (-)</option>
                      </select>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: "15px",
                    }}
                  >
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        ชนิดคอมโพเนนต์
                      </label>
                      <select
                        value={exchangeForm.productCode}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            productCode: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                        }}
                      >
                        <option value="PRC">Packed Red Cells (PRC)</option>
                        <option value="FFP">Fresh Frozen Plasma (FFP)</option>
                        <option value="PC">Platelet Concentrate (PC)</option>
                        <option value="CRYO">Cryoprecipitate (CRYO)</option>
                      </select>
                    </div>
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        วันหมดอายุเวชภัณฑ์ *
                      </label>
                      <input
                        required
                        type="date"
                        value={exchangeForm.expiryDate}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            expiryDate: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                          boxSizing: "border-box",
                        }}
                      />
                    </div>
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "11px",
                          color: "#475569",
                          marginBottom: "4px",
                        }}
                      >
                        ความเร่งด่วน
                      </label>
                      <select
                        value={exchangeForm.urgencyLevel}
                        onChange={(e) =>
                          setExchangeForm({
                            ...exchangeForm,
                            urgencyLevel: e.target.value,
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "8px",
                          border: "1px solid #cbd5e1",
                          borderRadius: "6px",
                        }}
                      >
                        <option value="NORMAL">
                          ปกติ (หมุนเวียนคลังล่วงหน้า)
                        </option>
                        <option value="CRITICAL">
                          🚨 ด่วนมาก (เหลืออายุน้อยมากต้องใช้สัปดาห์นี้)
                        </option>
                      </select>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingExchange}
                    style={{
                      background: "#b91c1c",
                      color: "white",
                      padding: "10px",
                      border: "none",
                      borderRadius: "6px",
                      cursor: "pointer",
                      fontWeight: "bold",
                    }}
                  >
                    {isSubmittingExchange
                      ? "⏳ กำลังบันทึกส่งกระดาน..."
                      : "💾 ส่งประกาศขึ้นกระดานจังหวัดส่วนกลาง"}
                  </button>
                </form>
              </div>
            )}

            {/* แสดง Feed กระดานแลกเปลี่ยน */}
            <div style={{ display: "flex", gap: "20px", marginBottom: "25px" }}>
              <div
                style={{
                  flex: 1,
                  background: "#fffbeb",
                  padding: "15px",
                  borderRadius: "10px",
                  border: "1px solid #fcd34d",
                }}
              >
                <h3
                  style={{
                    fontSize: "14px",
                    color: "#b45309",
                    margin: "0 0 12px 0",
                    fontWeight: "bold",
                  }}
                >
                  ⚠️ เลือดใกล้หมดอายุ (ประกาศของคุณ)
                </h3>
                {myExchangePosts.length === 0 ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#ca8a04",
                      padding: "10px 0",
                    }}
                  >
                    โรงพยาบาลของคุณไม่มีประกาศค้าง
                  </div>
                ) : (
                  myExchangePosts.map((u) => (
                    <div
                      key={u.id}
                      style={{
                        padding: "8px",
                        background: "#ffffff",
                        borderRadius: "6px",
                        marginBottom: "6px",
                        fontSize: "12px",
                      }}
                    >
                      <div>
                        <strong>🩸 Bag: {u.bagNumber}</strong>
                      </div>
                      <div style={{ color: "#64748b" }}>
                        หมู่ {u.bloodType} | {u.note || "-"}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div
                style={{
                  flex: 2,
                  background: "#f0f9ff",
                  padding: "15px",
                  borderRadius: "10px",
                  border: "1px solid #bae6fd",
                }}
              >
                <h3
                  style={{
                    fontSize: "14px",
                    color: "#0369a1",
                    margin: "0 0 12px 0",
                    fontWeight: "bold",
                  }}
                >
                  🌐 กระดานแลกเปลี่ยนโลหิตจังหวัด (จากโรงพยาบาลเครือข่าย)
                </h3>
                {loadingExchange ? (
                  <div style={{ fontSize: "12px", color: "#0284c7" }}>
                    กำลังเรียกข้อมูลคลังร่วม...
                  </div>
                ) : feedExchangePosts.length === 0 ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#0284c7",
                      padding: "10px 0",
                    }}
                  >
                    ไม่มีประกาศขอแลกเปลี่ยนส่วนประกอบเลือดจากโรงพยาบาลอื่นในขณะนี้
                  </div>
                ) : (
                  <div style={{ maxHeight: "250px", overflowY: "auto" }}>
                    {Array.isArray(feedExchangePosts) &&
                      feedExchangePosts.map((feed) => (
                        <div
                          key={feed.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "10px",
                            background: "#ffffff",
                            borderRadius: "8px",
                            marginBottom: "8px",
                            border:
                              feed.urgencyLevel === "CRITICAL"
                                ? "2px solid #fca5a5"
                                : "1px solid #e2e8f0",
                            fontSize: "12px",
                          }}
                        >
                          <div>
                            <div>
                              <strong style={{ color: "#0f172a" }}>
                                🩸 ถุงเลขที่: {feed.bagNumber}
                              </strong>
                              {feed.urgencyLevel === "CRITICAL" && (
                                <span
                                  style={{
                                    background: "#ef4444",
                                    color: "#fff",
                                    fontSize: "10px",
                                    padding: "2px 6px",
                                    borderRadius: "4px",
                                    marginLeft: "8px",
                                    fontWeight: "bold",
                                  }}
                                >
                                  🚨 ด่วนมาก
                                </span>
                              )}
                            </div>
                            <div style={{ color: "#475569", marginTop: "2px" }}>
                              รพ. ต้นทาง:{" "}
                              <strong>
                                {getHospitalName(feed.sourceHospitalId)}
                              </strong>{" "}
                              | หมู่ {feed.bloodType} {feed.rh} | {feed.note}
                            </div>
                          </div>
                          <button
                            onClick={() => handleMatchExchangePost(feed.id)}
                            style={{
                              background: "#0284c7",
                              color: "white",
                              border: "none",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontWeight: "bold",
                              fontSize: "11px",
                            }}
                          >
                            🤝 กดรับสลับคลังย่อย
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>

            {/* ตารางประวัติจับคู่แลกเปลี่ยนสำเร็จ */}
            <div
              style={{
                background: "#ffffff",
                padding: "20px",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
              }}
            >
              <h3
                style={{
                  fontSize: "14px",
                  color: "#0f172a",
                  margin: "0 0 15px 0",
                  fontWeight: "bold",
                }}
              >
                📜 ประวัติการจับคู่สลับเปลี่ยนโลหิตภายในจังหวัด
              </h3>

              {/* Filters */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  gap: "10px",
                  marginBottom: "15px",
                }}
              >
                <input
                  type="text"
                  placeholder="ค้นหาเลขถุง..."
                  value={filterSearchBag}
                  onChange={(e) => setFilterSearchBag(e.target.value)}
                  style={{
                    padding: "8px",
                    fontSize: "12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                  }}
                />
                <select
                  value={filterSourceHosp}
                  onChange={(e) => setFilterSourceHosp(e.target.value)}
                  style={{
                    padding: "8px",
                    fontSize: "12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                  }}
                >
                  <option value="">-- รพ. ต้นทาง ทั้งหมด --</option>
                  {(hospitals || []).map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
                <select
                  value={filterTargetHosp}
                  onChange={(e) => setFilterTargetHosp(e.target.value)}
                  style={{
                    padding: "8px",
                    fontSize: "12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                  }}
                >
                  <option value="">-- รพ. ปลายทาง ทั้งหมด --</option>
                  {(hospitals || []).map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  style={{
                    padding: "8px",
                    fontSize: "12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                  }}
                >
                  <option value="">-- สถานะ ทั้งหมด --</option>
                  <option value="MATCHED">MATCHED (จับคู่แล้ว)</option>
                  <option value="COMPLETED">
                    COMPLETED (รับเข้าเรียบร้อย)
                  </option>
                </select>
              </div>

              {filteredMatchedHistory.length === 0 ? (
                <div
                  style={{
                    fontSize: "12px",
                    color: "#94a3b8",
                    padding: "15px",
                    textAlign: "center",
                  }}
                >
                  ไม่พบประวัติการจับคู่แลกเปลี่ยนโลหิตตามเงื่อนไขที่เลือก
                </div>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "12px",
                      textAlign: "left",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          background: "#f8fafc",
                          borderBottom: "2px solid #e2e8f0",
                        }}
                      >
                        <th style={{ padding: "10px", color: "#475569" }}>
                          หมายเลขถุง
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          หมู่เลือด
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          รพ. ต้นทาง
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          รพ. ปลายทาง
                        </th>
                        <th style={{ padding: "10px", color: "#475569" }}>
                          วันที่จับคู่
                        </th>
                        <th
                          style={{
                            padding: "10px",
                            color: "#475569",
                            textAlign: "center",
                          }}
                        >
                          สถานะ
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMatchedHistory.map((item, idx) => (
                        <tr
                          key={item.id || idx}
                          style={{ borderBottom: "1px solid #f1f5f9" }}
                        >
                          <td
                            style={{
                              padding: "10px",
                              fontWeight: "bold",
                              color: "#0f172a",
                            }}
                          >
                            🩸 {item.bagNumber}
                          </td>
                          <td style={{ padding: "10px" }}>
                            หมู่ {item.bloodType} {item.rh}
                          </td>
                          <td style={{ padding: "10px" }}>
                            {getHospitalName(item.sourceHospitalId)}
                          </td>
                          <td style={{ padding: "10px" }}>
                            {getHospitalName(item.targetHospitalId)}
                          </td>
                          <td style={{ padding: "10px", color: "#64748b" }}>
                            {item.matchedAt
                              ? new Date(item.matchedAt).toLocaleString("th-TH")
                              : "-"}
                          </td>
                          <td style={{ padding: "10px", textAlign: "center" }}>
                            <span
                              style={{
                                background:
                                  item.status === "COMPLETED"
                                    ? "#dcfce7"
                                    : "#e0f2fe",
                                color:
                                  item.status === "COMPLETED"
                                    ? "#15803d"
                                    : "#0369a1",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                fontSize: "11px",
                                fontWeight: "bold",
                              }}
                            >
                              {item.status === "COMPLETED"
                                ? "✅ สำเร็จ"
                                : "🚚 อยู่ระหว่างจัดส่ง"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default Inventory;
