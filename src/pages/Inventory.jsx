import { useState, useEffect, useEffectEvent, useRef } from "react";
import { apiFetch } from "../api/apiClient";
import {
  DEFAULT_BLOOD_SOURCES,
  fetchBloodSourceCatalog,
  fetchHospitalBloodSources,
  getBloodSourceLabel,
  saveHospitalBloodSources,
} from "../api/bloodSourcesApi";
import {
  DEFAULT_BLOOD_PRODUCTS,
  fetchBloodProducts,
  getBloodProductLabel,
  getDefaultProductCode,
  matchProductCode,
  withCurrentProduct,
} from "../api/bloodProductsApi";
import Icon from "../components/Icon";
import ReceiveShipmentPanel from "../components/ReceiveShipmentPanel";
import IntakeCorrectionModal from "../components/IntakeCorrectionModal";
import ExchangeMatchModal from "../components/ExchangeMatchModal";
import ExchangeHistoryTable from "../components/ExchangeHistoryTable";
import HubExchangeRequests from "../components/HubExchangeRequests";

import TransfusionCorrectionModal from "../components/TransfusionCorrectionModal";

// แลกเปลี่ยนส่งตรงถึง รพ.ศูนย์: รพ.ศูนย์ id=1 รับเฉพาะถุงที่เหลืออายุไม่น้อยกว่า 7 วัน (หลังบ้านตรวจซ้ำ)
const EXCHANGE_HUB_HOSPITAL_ID = 1;
const EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS = 7;

// จำนวนวันที่เหลือจากวันนี้ถึงวันที่ yyyy-mm-dd (วันนี้ = 0); ค่าไม่ถูกต้อง = -1
const getDaysUntil = (dateStr) => {
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!y || !m || !d) return -1;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86400000);
};

function Inventory({
  barcodeQuery,
  setBarcodeQuery,
  user,
  hospitals,
  apiBaseUrl,
  showToast,
  onActionRefresh,
  requests,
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
  const [currentQuickStock, setCurrentQuickStock] = useState({
    O: 0,
    A: 0,
    B: 0,
    AB: 0,
  });
  // "กำลังโหลด" ยอดคงเหลือ = ยังไม่ได้ข้อมูลของชุด (รพ. + ผลิตภัณฑ์ + แหล่ง) ที่เลือกอยู่
  const [quickStockLoadedKey, setQuickStockLoadedKey] = useState(null);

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
  // ถุงที่กำลังแก้ไขข้อมูลรับเข้า (หน้าต่างแก้ไข)
  const [correctingUnit, setCorrectingUnit] = useState(null);
  // id ถุงที่ HUB เคยจัดสรรในใบคำขอ แต่อยู่ในคลังนี้ → แก้ข้อมูลรับเข้าไม่ได้
  const [hubAllocatedUnitIds, setHubAllocatedUnitIds] = useState(() => new Set());
  // รายการที่สแกนค้างไว้ก่อนยืนยันบันทึกเข้าคลังเป็นชุด
  const [pendingScannedBags, setPendingScannedBags] = useState([]);
  const scanBarcodeInputRef = useRef(null);
  const [allBloodUnits, setAllBloodUnits] = useState([]);

  // คืนโฟกัสไปที่ช่อง Barcode หลังเพิ่มถุงเข้ารายการ และเมื่อเปิดแท็บสแกน
  useEffect(() => {
    if (activeTab === "scanBag") {
      scanBarcodeInputRef.current?.focus();
    }
  }, [activeTab, pendingScannedBags.length]);

  // =================================================================
  // 🌟 [STATES] สำหรับระบบประวัติการตัดจ่ายหน้างาน (Transfusion / Deduct)
  // =================================================================
  const [transfusionLogs, setTransfusionLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  // โหลดประวัติการจ่ายเลือดเสร็จอย่างน้อยหนึ่งครั้งแล้วหรือยัง (ใช้แสดง "กำลังโหลด" ครั้งแรก)
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [selectedTransfusionLog, setSelectedTransfusionLog] = useState(null);
  // แก้ไข / ยกเลิกบันทึกการใช้เลือด: "edit" | "undo" | null
  const [transfusionCorrectionMode, setTransfusionCorrectionMode] = useState(null);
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
  // ประกาศที่กำลังกดรับ (เปิดหน้าต่างเลือก รับอย่างเดียว / แลกกลับ)
  const [matchingExchangePost, setMatchingExchangePost] = useState(null);
  const [myExchangePosts, setMyExchangePosts] = useState([]);
  const [feedExchangePosts, setFeedExchangePosts] = useState([]);
  // โหลดอัตโนมัติเมื่อเปิดหน้า จึงเริ่มต้นเป็น "กำลังโหลด"
  const [loadingExchange, setLoadingExchange] = useState(true);
  const [showExchangeForm, setShowExchangeForm] = useState(false);
  const [isSubmittingExchange, setIsSubmittingExchange] = useState(false);
  const [editingExchangePost, setEditingExchangePost] = useState(null);
  const [isSavingExchangeEdit, setIsSavingExchangeEdit] = useState(false);
  const [cancellingExchangePostId, setCancellingExchangePostId] = useState(null);
  const [exchangeEditForm, setExchangeEditForm] = useState({
    bagNumber: "",
    bloodType: "O",
    productCode: "PRC",
    expiryDate: "",
    note: "",
    urgencyLevel: "NORMAL",
  });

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
    countedInStock: false,
    toHub: false,
  });
  // ตัวนับสั่งโหลดรายการคำขอถึง รพ.ศูนย์ใหม่ หลังส่งคำขอสำเร็จ
  const [hubRequestsRefresh, setHubRequestsRefresh] = useState(0);

  const currentHospitalId =
    user?.hospitalId || user?.hospital_id
      ? parseInt(user?.hospitalId || user?.hospital_id)
      : 1;

  // =================================================================
  // 🌟 [STATES] แหล่งที่มาของโลหิต (ทะเบียนจาก HUB_ADMIN + แหล่งที่โรงพยาบาลเลือกแสดง)
  // ถ้ายังไม่ติดตั้งตาราง blood_sources จะใช้ CENTER + RED_CROSS เหมือนเดิม
  // =================================================================
  const [bloodSourceCatalog, setBloodSourceCatalog] = useState([]);
  const [hospitalSources, setHospitalSources] = useState(DEFAULT_BLOOD_SOURCES);
  const [sourcesInstalled, setSourcesInstalled] = useState(false);
  const [isSourcePickerOpen, setIsSourcePickerOpen] = useState(false);
  const [sourcePickerDraft, setSourcePickerDraft] = useState([]);
  const [isSavingSourcePicker, setIsSavingSourcePicker] = useState(false);

  const loadBloodSources = () =>
    Promise.all([
      fetchBloodSourceCatalog(apiBaseUrl),
      fetchHospitalBloodSources(apiBaseUrl, currentHospitalId),
    ]).then(([catalog, hospitalResult]) => {
    setBloodSourceCatalog(catalog || []);
    setHospitalSources(hospitalResult.sources);
    setSourcesInstalled(Boolean(catalog) && hospitalResult.installed);

    // ถ้าแหล่งที่เลือกค้างอยู่ในฟอร์มไม่อยู่ในรายการที่แสดงแล้ว ให้เปลี่ยนเป็นแหล่งแรกของรายการ
    const codes = hospitalResult.sources.map((s) => s.code);
    if (codes.length > 0) {
      setQuickStockForm((prev) =>
        codes.includes(String(prev.source).toUpperCase())
          ? prev
          : { ...prev, source: codes[0] },
      );
      setScanBagForm((prev) =>
        codes.includes(String(prev.source).toUpperCase())
          ? prev
          : { ...prev, source: codes.includes("RED_CROSS") ? "RED_CROSS" : codes[0] },
      );
    }
    });

  // useEffectEvent: โหลดใหม่เฉพาะเมื่อ apiBaseUrl / รพ. เปลี่ยน (เหมือนเดิม)
  const onLoadBloodSources = useEffectEvent(() => {
    loadBloodSources();
  });

  useEffect(() => {
    if (!apiBaseUrl || !currentHospitalId) return;
    onLoadBloodSources();
  }, [apiBaseUrl, currentHospitalId]);

  const sourceLabel = (code) => getBloodSourceLabel(code, bloodSourceCatalog);

  // =================================================================
  // 🌟 [STATES] ชนิดผลิตภัณฑ์โลหิต (ทะเบียนจากตาราง bloodproducts)
  // ถ้าโหลดไม่สำเร็จจะใช้ PRC / FFP / PC / CRYO เหมือนเดิม
  // =================================================================
  const [bloodProducts, setBloodProducts] = useState(DEFAULT_BLOOD_PRODUCTS);
  const defaultProductCode = getDefaultProductCode(bloodProducts);

  useEffect(() => {
    if (!apiBaseUrl) return;
    let cancelled = false;
    fetchBloodProducts(apiBaseUrl).then(({ products }) => {
      if (cancelled) return;
      setBloodProducts(products);
      // ถ้ารหัสที่ค้างอยู่ในฟอร์มไม่อยู่ในทะเบียน ให้เปลี่ยนเป็นค่าเริ่มต้นของทะเบียน
      const fallback = getDefaultProductCode(products);
      setQuickStockForm((prev) => ({
        ...prev,
        productType: matchProductCode(products, prev.productType) || fallback,
      }));
      setScanBagForm((prev) => ({
        ...prev,
        productCode: matchProductCode(products, prev.productCode) || fallback,
      }));
      setExchangeForm((prev) => ({
        ...prev,
        productCode: matchProductCode(products, prev.productCode) || fallback,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  // =================================================================
  // 🌟 รับเลือดจากใบจ่ายของ รพ.ศูนย์ (component กลางเดียวกับแท็บรอตรวจรับใน Dashboard)
  // ถุงที่อยู่ระหว่างขนส่งมายังโรงพยาบาลนี้ ต้องรับผ่านใบจ่าย ไม่ใช่ add-batch
  // เพื่อคงแหล่งที่มาเดิม ตรวจใบจ่าย/โรงพยาบาลปลายทาง และตรวจวันหมดอายุ
  // =================================================================
  const isHubUser = String(user?.role || "").toUpperCase() === "HUB_ADMIN";
  const [hubInTransitBags, setHubInTransitBags] = useState({});
  const [hubReceiveBag, setHubReceiveBag] = useState("");
  const [hubReceiveCount, setHubReceiveCount] = useState(0);
  // โหมดของวิธีที่ 2: "manual" = ถุงจากแหล่งอื่น (กรอกเอง) / "hub" = ถุงจากใบจ่าย รพ.ศูนย์
  const [scanMode, setScanMode] = useState("manual");

  const loadHubInTransitBags = () => {
    if (isHubUser || !apiBaseUrl) return Promise.resolve();
    return apiFetch(`${apiBaseUrl}/api/BloodBank/requests/receive-pending`)
      .then((res) => (res.ok ? res.json().catch(() => []) : null))
      .then((rows) => {
        if (rows === null) return;
        const map = {};
        (Array.isArray(rows) ? rows : []).forEach((row) => {
          (row.units || []).forEach((unit) => {
            const bag = String(unit.bagNumber || unit.BagNumber || "").trim().toUpperCase();
            if (bag) map[bag] = row.requestId;
          });
        });
        setHubInTransitBags(map);
        setHubReceiveCount(Array.isArray(rows) ? rows.length : 0);
      })
      .catch((err) => {
        console.error("load receive-pending error:", err);
      });
  };

  // useEffectEvent: โหลดเมื่อเปิดแท็บสแกนรับถุง (เหมือนเดิม)
  const onLoadHubInTransitBags = useEffectEvent(() => {
    loadHubInTransitBags();
  });

  useEffect(() => {
    if (activeTab === "scanBag") onLoadHubInTransitBags();
  }, [activeTab, apiBaseUrl, isHubUser]);

  const openSourcePicker = () => {
    setSourcePickerDraft(hospitalSources.map((s) => s.code));
    setIsSourcePickerOpen(true);
  };

  const toggleSourcePickerCode = (code) => {
    setSourcePickerDraft((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  const saveSourcePicker = async () => {
    if (sourcePickerDraft.length === 0) {
      showToast("⚠️ กรุณาเลือกแหล่งที่มาอย่างน้อย 1 แหล่ง");
      return;
    }
    setIsSavingSourcePicker(true);
    try {
      await saveHospitalBloodSources(apiBaseUrl, currentHospitalId, sourcePickerDraft);
      await loadBloodSources();
      setIsSourcePickerOpen(false);
      showToast("✅ บันทึกแหล่งที่มาที่แสดงเรียบร้อยแล้ว");
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setIsSavingSourcePicker(false);
    }
  };

  const renderSourceOptions = (currentValue) => {
    const list = [...hospitalSources];
    const current = String(currentValue || "").toUpperCase();
    if (current && !list.some((s) => s.code === current)) {
      list.push({ code: current });
    }
    return list.map((s) => (
      <option key={s.code} value={s.code}>
        {sourceLabel(s.code)} ({s.code})
      </option>
    ));
  };

  const renderSourcePickerButton = () =>
    sourcesInstalled ? (
      <button
        type="button"
        onClick={openSourcePicker}
        style={{
          marginLeft: "8px",
          padding: "2px 8px",
          fontSize: "11px",
          borderRadius: "6px",
          border: "1px solid #cbd5e1",
          background: "#f8fafc",
          color: "#2563eb",
          cursor: "pointer",
          fontWeight: "bold",
        }}
      >
        เลือกแหล่งที่แสดง
      </button>
    ) : null;

  // ฟังก์ชันตรวจสอบถุงเลือดที่สแกน
  const handleCheckBag = (bagNum) => {
    if (!bagNum.trim()) {
      setScannedBagInfo(null);
      return;
    }

    setIsCheckingBag(true);
    apiFetch(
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
    apiFetch(`${apiBaseUrl}/api/BloodBank/inventory`)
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

    if (currentHospitalId) {
      apiFetch(
        `${apiBaseUrl}/api/BloodBank/inventory/units/hub-allocated?hospitalId=${currentHospitalId}`,
      )
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          // ถ้าหลังบ้านยังไม่มี API นี้ ปล่อยว่างไว้ — หลังบ้านจะตรวจซ้ำตอนบันทึกอยู่แล้ว
          const ids = Array.isArray(data?.unitIds) ? data.unitIds : [];
          setHubAllocatedUnitIds(new Set(ids.map(Number)));
        })
        .catch(() => setHubAllocatedUnitIds(new Set()));
    }
  };

  // กดโหลด / หลังบันทึก: แสดงกำลังโหลดแล้วดึงข้อมูล
  const fetchTransfusionLogs = () => {
    setLoadingLogs(true);
    loadTransfusionLogs();
  };

  // ดึงข้อมูล (setState ใน callback เท่านั้น) — ใช้ตรงจาก effect เมื่อรายการคำขอเปลี่ยน
  const loadTransfusionLogs = () => {
    apiFetch(
      `${apiBaseUrl}/api/BloodBank/inventory/transfusion-logs?hospitalId=${currentHospitalId}`,
    )
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setTransfusionLogs(Array.isArray(data) ? data : []))
      .catch((err) => console.error("Error fetching transfusion logs:", err))
      .finally(() => {
        setLoadingLogs(false);
        setLogsLoaded(true);
      });
  };

  const openTransfusionDetail = async (log) => {
    const logId = log?.id || log?.Id;
    if (!logId) return;

    setLoadingTransfusionDetail(true);
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/inventory/transfusion-log/${logId}`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "ไม่สามารถดึงรายละเอียดการจ่ายเลือดได้");
      }
      // canUndo มาจากรายการ (หลังบ้านคำนวณจากเวลา 24 ชม. และสถานะถุง)
      setSelectedTransfusionLog({ ...data, canUndo: Boolean(log?.canUndo) });
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setLoadingTransfusionDetail(false);
    }
  };

  // กดโหลด / หลังทำรายการ: แสดงกำลังโหลดแล้วดึงข้อมูล
  const fetchExchangeData = () => {
    if (!currentHospitalId) return;
    setLoadingExchange(true);
    loadExchangeData();
  };

  // ดึงข้อมูล (setState ใน callback เท่านั้น) — ใช้ตรงจาก effect เมื่อรายการคำขอเปลี่ยน
  const loadExchangeData = () => {
    if (!currentHospitalId) return;

    const safeFetchJson = async (url) => {
      try {
        const res = await apiFetch(url);
        if (!res.ok) return [];
        return await res.json();
      } catch {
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
            note: item.note || item.Note || "",
            expiryDate: item.expiryDate || item.ExpiryDate,
            urgencyLevel: item.urgencyLevel || item.UrgencyLevel || "NORMAL",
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

  const readQuickStockFromSummary = (summaries) => {
    const hospitalSummary = (Array.isArray(summaries) ? summaries : []).find(
      (item) =>
        Number(item.hospitalId ?? item.HospitalId ?? item.id ?? item.Id) ===
        Number(currentHospitalId),
    );
    const currentStock =
      hospitalSummary?.currentStock ?? hospitalSummary?.CurrentStock ?? {};
    const productKey = Object.keys(currentStock).find(
      (key) =>
        key.toUpperCase() ===
        String(quickStockForm.productType).toUpperCase(),
    );
    const productStock = productKey ? currentStock[productKey] : {};
    const sourceKey = Object.keys(productStock || {}).find(
      (key) =>
        key.toUpperCase() === String(quickStockForm.source).toUpperCase(),
    );
    const sourceStock = sourceKey ? productStock[sourceKey] : {};

    return {
      O: Number(sourceStock?.O ?? sourceStock?.o ?? 0),
      A: Number(sourceStock?.A ?? sourceStock?.a ?? 0),
      B: Number(sourceStock?.B ?? sourceStock?.b ?? 0),
      AB: Number(sourceStock?.AB ?? sourceStock?.Ab ?? sourceStock?.ab ?? 0),
    };
  };

  const quickStockKey = `${apiBaseUrl}|${currentHospitalId}|${quickStockForm.productType}|${quickStockForm.source}`;
  const loadingQuickStock =
    activeTab === "quickUpdate" &&
    Boolean(apiBaseUrl && currentHospitalId) &&
    quickStockLoadedKey !== quickStockKey;

  // useEffectEvent: อ่านค่าจากฟอร์มล่าสุด โดยไม่ทำให้ effect รันเพิ่ม
  const readQuickStock = useEffectEvent((summaries) =>
    readQuickStockFromSummary(summaries),
  );

  useEffect(() => {
    if (activeTab !== "quickUpdate" || !apiBaseUrl || !currentHospitalId) {
      return;
    }

    let cancelled = false;

    apiFetch(`${apiBaseUrl}/api/BloodBank/stock/summary`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("โหลดจำนวนเลือดคงเหลือล่าสุดไม่สำเร็จ");
        }
        return res.json();
      })
      .then((summaries) => {
        if (!cancelled) {
          setCurrentQuickStock(readQuickStock(summaries));
        }
      })
      .catch((err) => {
        console.error("Quick Update stock summary error:", err);
        if (!cancelled) {
          setCurrentQuickStock({ O: 0, A: 0, B: 0, AB: 0 });
        }
      })
      .finally(() => {
        if (!cancelled) setQuickStockLoadedKey(quickStockKey);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    apiBaseUrl,
    currentHospitalId,
    quickStockForm.productType,
    quickStockForm.source,
    quickStockKey,
  ]);

  // useEffectEvent: โหลดใหม่เมื่อรายการคำขอ (polling) หรือแท็บเปลี่ยน (เหมือนเดิม)
  // เป็นการรีเฟรชเบื้องหลัง: ไม่สลับเป็นข้อความ "กำลังโหลด" ทุก 5 วินาที (แสดงเฉพาะครั้งแรก)
  const onBackgroundRefresh = useEffectEvent((tab) => {
    fetchAllBloodUnits();
    loadExchangeData();
    if (tab === "deduct") {
      loadTransfusionLogs();
    }
  });

  useEffect(() => {
    onBackgroundRefresh(activeTab);
  }, [requests, activeTab]);

  // 1. บันทึกแบบ Quick Update: จำนวนที่กรอกคือจำนวนที่จะเพิ่มจากยอดเดิม
  const handleQuickUpdateSubmit = async (e) => {
    e.preventDefault();

    if (!currentHospitalId) {
      showToast("❌ ไม่พบโรงพยาบาลของผู้ใช้งาน");
      return;
    }

    const increments = {
      O: Math.max(0, parseInt(quickStockForm.o, 10) || 0),
      A: Math.max(0, parseInt(quickStockForm.a, 10) || 0),
      B: Math.max(0, parseInt(quickStockForm.b, 10) || 0),
      AB: Math.max(0, parseInt(quickStockForm.ab, 10) || 0),
    };

    if (Object.values(increments).every((quantity) => quantity === 0)) {
      showToast("⚠️ กรุณากรอกจำนวนถุงเลือดที่ต้องการเพิ่มอย่างน้อย 1 หมู่");
      return;
    }

    setIsSubmittingQuick(true);
    try {
      const payload = Object.entries(increments).map(([bloodGroup, quantity]) => ({
        HospitalId: currentHospitalId,
        ProductType: quickStockForm.productType,
        BloodGroup: bloodGroup,
        Source: quickStockForm.source,
        Quantity: quantity,
      }));

      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/inventory/quick-add`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `บันทึกยอดด่วนไม่สำเร็จ (Error ${res.status})`);
      }

      showToast("✅ เพิ่มจำนวนถุงเลือดเข้าคลังเรียบร้อยแล้ว");
      setQuickStockForm((previous) => ({
        ...previous,
        o: 0,
        a: 0,
        b: 0,
        ab: 0,
      }));

      const summaryRes = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/stock/summary`,
      );
      if (summaryRes.ok) {
        const summaries = await summaryRes.json();
        setCurrentQuickStock(readQuickStockFromSummary(summaries));
      }
      if (onActionRefresh) onActionRefresh();
    } catch (err) {
      showToast(`❌ ผิดพลาด: ${err.message}`);
    } finally {
      setIsSubmittingQuick(false);
    }
  };

  // Normalize barcode consistently before comparing pending rows with inventory data.
  const normalizeBagNumber = (value) => String(value ?? "").trim().toUpperCase();

  // ถุงนี้อยู่ในระบบ (คลังของโรงพยาบาลนี้) หรือไม่ — ใช้ตัดสินว่าจะแสดงตัวเลือก "นับในยอดคลัง" สำหรับถุงนอกระบบ
  const isBagInMyInventory = (bagNumber) => {
    const target = normalizeBagNumber(bagNumber);
    return Boolean(target) && allBloodUnits.some((u) =>
      normalizeBagNumber(u.bagNumber ?? u.BagNumber) === target &&
      String(u.hospitalId ?? u.HospitalId) === String(currentHospitalId));
  };

  // 2. เมื่อเครื่องสแกนส่ง Enter ให้เพิ่มถุงเข้ารายการรอบันทึกทันที (ยังไม่เรียก API)
  const handleScanBagSubmit = (e) => {
    e.preventDefault();
    if (isSubmittingScan) return;

    const bagNumber = normalizeBagNumber(scanBagForm.bagNumber);

    // ถุงที่ รพ.ศูนย์ ส่งมาและรอตรวจรับ → พาไปรับผ่านใบจ่าย (ไม่บันทึกผ่าน add-batch)
    if (bagNumber && hubInTransitBags[bagNumber]) {
      showToast(
        `ℹ️ ถุง ${bagNumber} มาจากใบจ่าย #${hubInTransitBags[bagNumber]} ของโรงพยาบาลศูนย์ — กรุณาตรวจรับผ่านใบจ่าย`,
      );
      setScanBagForm((previous) => ({ ...previous, bagNumber: "" }));
      setHubReceiveBag(bagNumber);
      setScanMode("hub");
      return;
    }

    if (!bagNumber || !scanBagForm.expiryDate) {
      showToast("⚠️ กรุณาระบุหมายเลขถุงเลือดและวันหมดอายุให้ครบถ้วน");
      requestAnimationFrame(() => scanBarcodeInputRef.current?.focus());
      return;
    }

    const alreadyInBatch = pendingScannedBags.some((bag) =>
      normalizeBagNumber(bag.BagNumber ?? bag.bagNumber ?? bag.barcode ?? bag.Barcode) === bagNumber
    );
    // ตรวจซ้ำเฉพาะรายการที่กำลังสแกนรอบันทึกในหน้านี้
    // ไม่ตรวจ allBloodUnits ที่โหลดมาจาก API เพราะอาจรวมรายการต่างสถานะ/ต่างโรงพยาบาล
    // การตรวจว่ามี Barcode อยู่ในฐานข้อมูลจริงหรือไม่ ให้ API ตรวจอีกครั้งเมื่อกดยืนยันบันทึกเป็นชุด
    if (alreadyInBatch) {
      showToast(`⚠️ หมายเลขถุง ${bagNumber} ซ้ำในรายการรอบันทึก`);
      setScanBagForm((previous) => ({ ...previous, bagNumber: "" }));
      requestAnimationFrame(() => {
        scanBarcodeInputRef.current?.focus();
        scanBarcodeInputRef.current?.select?.();
      });
      return;
    }

    const bagToQueue = {
      BagNumber: bagNumber, bagNumber,
      BloodType: scanBagForm.bloodType, bloodType: scanBagForm.bloodType,
      ProductCode: scanBagForm.productCode, productCode: scanBagForm.productCode,
      Status: "Available", status: "Available",
      HospitalId: currentHospitalId, hospitalId: currentHospitalId,
      ExpiryDate: scanBagForm.expiryDate, expiryDate: scanBagForm.expiryDate,
      Source: scanBagForm.source, source: scanBagForm.source,
    };
    setPendingScannedBags((previous) => {
      // ตรวจซ้ำซ้ำอีกครั้งกับ state ล่าสุด ป้องกันการสแกนติดกันเร็วมาก
      if (previous.some((bag) => normalizeBagNumber(bag.BagNumber ?? bag.bagNumber) === bagNumber)) {
        showToast(`⚠️ หมายเลขถุง ${bagNumber} ซ้ำในรายการรอบันทึก`);
        return previous;
      }
      return [...previous, bagToQueue];
    });
    setScanBagForm((previous) => ({ ...previous, bagNumber: "" }));
    showToast(`เพิ่มถุง ${bagNumber} ในรายการแล้ว (ยังไม่บันทึกฐานข้อมูล)`);
    requestAnimationFrame(() => scanBarcodeInputRef.current?.focus());
  };

  // บันทึกถุงที่ตรวจสอบแล้วทั้งหมดในคำขอเดียว
  const handleSaveScannedBatch = async () => {
    if (pendingScannedBags.length === 0) {
      showToast("⚠️ กรุณาสแกนถุงเลือดอย่างน้อย 1 ถุงก่อนบันทึก");
      return;
    }
    setIsSubmittingScan(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/inventory/add-batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pendingScannedBags),
      });
      if (!res.ok) {
        const message = await res.text().catch(() => "");
        throw new Error(message || "ไม่สามารถบันทึกถุงเลือดเข้าคลังได้");
      }
      showToast(`✅ บันทึกรับถุงเลือดเข้าคลังสำเร็จ ${pendingScannedBags.length} ถุง`);
      setPendingScannedBags([]);
      setScanBagForm((previous) => ({ ...previous, bagNumber: "" }));
      requestAnimationFrame(() => scanBarcodeInputRef.current?.focus());
      fetchAllBloodUnits();
      if (onActionRefresh) onActionRefresh();
    } catch (err) {
      showToast(`❌ ผิดพลาด: ${err.message}`);
    } finally {
      setIsSubmittingScan(false);
    }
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

    apiFetch(`${apiBaseUrl}/api/BloodBank/inventory/use-bag/${bagNum}`, {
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

    const sendToHub =
      Boolean(exchangeForm.toHub) && currentHospitalId !== EXCHANGE_HUB_HOSPITAL_ID;
    if (sendToHub && getDaysUntil(exchangeForm.expiryDate) < EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS) {
      showToast(
        `⚠️ โรงพยาบาลศูนย์รับแลกเฉพาะถุงที่เหลืออายุไม่น้อยกว่า ${EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS} วัน`,
      );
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
      // ใช้เฉพาะถุงที่ไม่ได้อยู่ในระบบ (หลังบ้านไม่สนใจค่านี้ถ้าถุงอยู่ในระบบ)
      countedInStock: Boolean(exchangeForm.countedInStock),
    };

    apiFetch(
      `${apiBaseUrl}/api/BloodBank/exchange/${sendToHub ? "hub/create" : "create"}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(data.message || "เกิดข้อผิดพลาดในการบันทึก");
        return data;
      })
      .then(() => {
        showToast(
          sendToHub
            ? "✅ ส่งคำขอแลกเปลี่ยนถึงโรงพยาบาลศูนย์สำเร็จ รอการอนุมัติ"
            : "✅ บันทึกข้อมูลและส่งประกาศขึ้นกระดานกลางสำเร็จ",
        );
        if (sendToHub) setHubRequestsRefresh((n) => n + 1);
        setExchangeForm({
          bagNumber: "",
          bloodGroup: "O",
          rh: "Positive",
          productCode: defaultProductCode,
          expiryDate: "",
          note: "",
          urgencyLevel: "NORMAL",
          countedInStock: false,
          toHub: false,
        });
        setShowExchangeForm(false);
        fetchExchangeData();
        fetchAllBloodUnits();
      })
      .catch((err) => showToast(`❌ ล้มเหลว: ${err.message}`))
      .finally(() => setIsSubmittingExchange(false));
  };

  const beginEditExchangePost = (post) => {
    // ข้อมูลสินค้า/วันหมดอายุเดิมถูกเก็บรวมใน Note รูปแบบ [PRC] Exp: dd/MM/yyyy | หมายเหตุ
    const rawNote = String(post.note || "");
    const metaMatch = rawNote.match(/^\s*\[([^\]]+)\]\s*Exp:\s*([^|]+)\|?/i);
    const productCode = metaMatch?.[1]?.trim() || defaultProductCode;
    const expiryText = metaMatch?.[2]?.trim() || "";
    // ส่วนวันหมดอายุอาจมีเครื่องหมาย [นับในยอดคลัง] ต่อท้าย (ถุงที่ไม่ได้อยู่ในระบบ)
    const countedInStock = expiryText.includes("[นับในยอดคลัง]");
    const expiryParts = expiryText.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    // ประกาศเก่าเก็บปีเป็น พ.ศ. (เช่น 2569) → แปลงเป็น ค.ศ. ให้ตรงกับวันหมดอายุของถุงในคลัง
    const rawExpiryYear = expiryParts ? Number(expiryParts[3]) : 0;
    const expiryYear = rawExpiryYear > 2943 ? rawExpiryYear - 1086 : rawExpiryYear > 2400 ? rawExpiryYear - 543 : rawExpiryYear;
    const expiryDate = expiryParts
      ? `${expiryYear}-${expiryParts[2]}-${expiryParts[1]}`
      : "";
    const note = rawNote.includes("|") ? rawNote.substring(rawNote.indexOf("|") + 1).trim() : rawNote;

    setEditingExchangePost(post);
    setExchangeEditForm({
      bagNumber: post.bagNumber || "",
      bloodType: String(post.bloodType || "O").replace(/\s+/g, "").toUpperCase(),
      productCode,
      expiryDate,
      note,
      urgencyLevel: String(post.urgencyLevel || "NORMAL").toUpperCase(),
      editReason: "",
      countedInStock,
    });
  };

  const handleSaveExchangeEdit = (e) => {
    e.preventDefault();
    if (!editingExchangePost) return;
    if (!exchangeEditForm.bagNumber.trim() || !exchangeEditForm.expiryDate) {
      showToast("⚠️ กรุณาระบุหมายเลขถุงเลือดและวันหมดอายุให้ครบถ้วน");
      return;
    }

    setIsSavingExchangeEdit(true);
    apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/edit/${editingExchangePost.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bagNumber: exchangeEditForm.bagNumber.trim().toUpperCase(),
        bloodType: exchangeEditForm.bloodType,
        productCode: exchangeEditForm.productCode,
        expiryDate: exchangeEditForm.expiryDate,
        note: exchangeEditForm.note.trim(),
        urgencyLevel: exchangeEditForm.urgencyLevel,
        editReason: String(exchangeEditForm.editReason || "").trim() || null,
        countedInStock: Boolean(exchangeEditForm.countedInStock),
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "ไม่สามารถแก้ไขประกาศได้");
        return data;
      })
      .then((data) => {
        showToast(`✅ ${data.message || "แก้ไขประกาศเรียบร้อยแล้ว"}`);
        setEditingExchangePost(null);
        fetchExchangeData();
        fetchAllBloodUnits();
      })
      .catch((err) => showToast(`❌ ${err.message}`))
      .finally(() => setIsSavingExchangeEdit(false));
  };

  const handleCancelExchangePost = (post) => {
    const reason = window.prompt(
      `ระบุเหตุผลในการยกเลิกประกาศถุงเลือด ${post.bagNumber}\nตัวอย่าง: มีความจำเป็นต้องใช้เลือดกับผู้ป่วย`,
      "มีความจำเป็นต้องใช้เลือดกับผู้ป่วย",
    );
    if (reason === null) return;
    if (!reason.trim()) {
      showToast("⚠️ กรุณาระบุเหตุผลในการยกเลิกประกาศ");
      return;
    }
    if (!window.confirm(`ยืนยันยกเลิกประกาศถุงเลือด ${post.bagNumber} ใช่หรือไม่?\nรายการจะหายจากกระดานประกาศที่เปิดอยู่`)) return;

    setCancellingExchangePostId(post.id);
    apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/cancel/${post.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim() }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "ไม่สามารถยกเลิกประกาศได้");
        return data;
      })
      .then((data) => {
        showToast(`✅ ${data.message || "ยกเลิกประกาศเรียบร้อยแล้ว"}`);
        fetchExchangeData();
        fetchAllBloodUnits();
      })
      .catch((err) => showToast(`❌ ${err.message}`))
      .finally(() => setCancellingExchangePostId(null));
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
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "7px",
    whiteSpace: "nowrap",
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
    if (id === null || id === undefined || id === "") return "-";

    const h = (hospitals || []).find((x) => {
      const hospitalId = x?.hospitalId ?? x?.HospitalId ?? x?.id ?? x?.Id;
      return String(hospitalId) === String(id);
    });

    if (!h) return `รพ. #${id}`;

    return (
      h.hospitalName ||
      h.HospitalName ||
      h.name ||
      h.Name ||
      `รพ. #${id}`
    );
  };

  return (
    <div className="tab-core inventory-responsive">
      <div className="page-title-row">
        <h2 style={{ display: "flex", alignItems: "center", gap: "8px" }}><Icon name="bloodDrop" size={22} /> การบริหารจัดการและการตัดจ่ายคลังโลหิตหน้างาน</h2>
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
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="edit" size={16} /> วิธีที่ 1: ปรับยอดด่วน (Quick Update)</span>
        </button>

        <button
          onClick={() => setActiveTab("scanBag")}
          style={getTabStyle(activeTab === "scanBag")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="camera" size={16} /> วิธีที่ 2: รับถุงเลือดที่มีเลขถุง (Scan Blood Bag)</span>
        </button>

        <button
          onClick={() => setActiveTab("deduct")}
          style={getTabStyle(activeTab === "deduct")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="syringe" size={16} /> ตัดยอดการใช้โลหิตหน้างาน (Transfusion)</span>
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
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}><Icon name="warning" size={16} /> กระดานแลกเปลี่ยนโลหิต</span>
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
              <><Icon name="edit" size={18} /> วิธีที่ 1: ปรับยอดคงคลังแบบรวดเร็ว (Quick Update)</>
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
                    {bloodProducts.map((p) => (
                      <option key={p.id} value={p.productCode}>
                        {getBloodProductLabel(p)}
                      </option>
                    ))}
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
                    {renderSourcePickerButton()}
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
                    {renderSourceOptions(quickStockForm.source)}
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
                    <span style={{ fontWeight: "normal", color: "#64748b" }}>
                        (คงเหลือ: {loadingQuickStock ? "กำลังโหลด..." : currentQuickStock.O} ถุง)
                    </span>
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
                    <span style={{ fontWeight: "normal", color: "#64748b" }}>
                        (คงเหลือ: {loadingQuickStock ? "กำลังโหลด..." : currentQuickStock.A} ถุง)
                    </span>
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
                    <span style={{ fontWeight: "normal", color: "#64748b" }}>
                        (คงเหลือ: {loadingQuickStock ? "กำลังโหลด..." : currentQuickStock.B} ถุง)
                    </span>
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
                    <span style={{ fontWeight: "normal", color: "#64748b" }}>
                        (คงเหลือ: {loadingQuickStock ? "กำลังโหลด..." : currentQuickStock.AB} ถุง)
                    </span>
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
                  ? <><Icon name="hourglass" size={15} /> กำลังบันทึก...</>
                  : <><Icon name="save" size={15} /> บันทึกยอดคลังด่วน</>}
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
            {/* ปุ่มสลับ: ถุงจากแหล่งอื่น (กรอกเอง) / ถุงจากใบจ่าย รพ.ศูนย์ (ใช้ข้อมูลที่ รพ.ศูนย์ สแกนไว้) */}
            {!isHubUser && (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
                <button
                  type="button"
                  onClick={() => setScanMode("manual")}
                  style={getTabStyle(scanMode === "manual")}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}>
                    <Icon name="camera" size={16} /> ถุงจากแหล่งอื่น (กรอกเอง)
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setScanMode("hub")}
                  style={getTabStyle(scanMode === "hub")}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}>
                    <Icon name="deliveryTruck" size={16} /> ถุงจากใบจ่าย รพ.ศูนย์
                    {hubReceiveCount > 0 ? ` (${hubReceiveCount} ใบรอรับ)` : ""}
                  </span>
                </button>
              </div>
            )}

            {scanMode === "hub" && !isHubUser ? (
              <ReceiveShipmentPanel
                apiBaseUrl={apiBaseUrl}
                showToast={showToast}
                onCountChange={setHubReceiveCount}
                initialBagNumber={hubReceiveBag}
                onInitialBagHandled={() => setHubReceiveBag("")}
                onReceived={() => {
                  loadHubInTransitBags();
                  if (onActionRefresh) onActionRefresh();
                }}
              />
            ) : (
              <>
            <h3
              style={{
                margin: "0 0 8px 0",
                fontSize: "15px",
                color: "#166534",
                fontWeight: "bold",
              }}
            >
              <><Icon name="camera" size={18} /> วิธีที่ 2: รับถุงเลือดเข้าคลังด้วยการสแกน / คีย์รายใบ (Scan
              Blood Bag)</>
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
                    {bloodProducts.map((p) => (
                      <option key={p.id} value={p.productCode}>
                        {getBloodProductLabel(p)}
                      </option>
                    ))}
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
                    {renderSourcePickerButton()}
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
                    {renderSourceOptions(scanBagForm.source)}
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
                  ref={scanBarcodeInputRef}
                  type="text"
                  required
                  autoComplete="off"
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


            </form>

            <div style={{ marginTop: "20px", padding: "16px", border: "1px solid #93c5fd", borderRadius: "10px", background: "#eff6ff" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <h4 style={{ margin: 0, color: "#1e40af", fontSize: "14px" }}>รายการถุงเลือดรอบันทึก ({pendingScannedBags.length} ถุง)</h4>
                <span style={{ fontSize: "12px", color: "#1d4ed8" }}>ตรวจสอบรายการก่อนกดยืนยันบันทึก</span>
              </div>
              {pendingScannedBags.length === 0 ? (
                <p style={{ fontSize: "12px", color: "#64748b", marginBottom: 0 }}>สแกน Barcode แล้วระบบจะเพิ่มถุงเข้ารายการให้อัตโนมัติ โดยยังไม่บันทึกลงฐานข้อมูล</p>
              ) : (
                <>
                  <div style={{ overflowX: "auto", marginTop: "12px" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", background: "white", fontSize: "12px" }}>
                      <thead><tr style={{ textAlign: "left", background: "#dbeafe" }}><th style={{ padding: "8px" }}>#</th><th style={{ padding: "8px" }}>หมายเลขถุง</th><th style={{ padding: "8px" }}>ผลิตภัณฑ์</th><th style={{ padding: "8px" }}>หมู่เลือด</th><th style={{ padding: "8px" }}>แหล่งที่มา</th><th style={{ padding: "8px" }}>หมดอายุ</th><th style={{ padding: "8px" }}>จัดการ</th></tr></thead>
                      <tbody>{pendingScannedBags.map((bag, idx) => (
                        <tr key={bag.BagNumber} style={{ borderTop: "1px solid #e2e8f0" }}>
                          <td style={{ padding: "8px" }}>{idx + 1}</td><td style={{ padding: "8px", fontWeight: 700 }}>{bag.BagNumber}</td><td style={{ padding: "8px" }}>{bag.ProductCode}</td><td style={{ padding: "8px" }}>{bag.BloodType}</td><td style={{ padding: "8px" }}>{sourceLabel(bag.Source || "CENTER")}</td><td style={{ padding: "8px" }}>{bag.ExpiryDate}</td>
                          <td style={{ padding: "8px" }}><button type="button" onClick={() => setPendingScannedBags((items) => items.filter((item) => item.BagNumber !== bag.BagNumber))} style={{ border: "1px solid #fecaca", background: "#fff1f2", color: "#b91c1c", borderRadius: "6px", padding: "5px 8px", cursor: "pointer" }}>นำออก</button></td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <button type="button" onClick={handleSaveScannedBatch} disabled={isSubmittingScan} style={{ marginTop: "12px", width: "100%", background: isSubmittingScan ? "#94a3b8" : "#2563eb", color: "white", border: 0, borderRadius: "8px", padding: "12px", fontWeight: "bold", cursor: isSubmittingScan ? "not-allowed" : "pointer" }}>
                    {isSubmittingScan ? "กำลังบันทึก..." : `ยืนยันบันทึกถุงเลือด ${pendingScannedBags.length} ถุงเข้าคลัง`}
                  </button>
                </>
              )}
            </div>

            <div style={{ marginTop: "25px" }}>
              <h4
                style={{
                  fontSize: "13px",
                  color: "#166534",
                  marginBottom: "10px",
                }}
              >
                <><Icon name="clipboard" size={18} /> รายการถุงเลือดที่สแกนรับเข้าคลังแล้วในระบบ (
                {scannedUnitsList.length} ถุง)</>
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
                        <th style={{ padding: "6px", textAlign: "center" }}>จัดการ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scannedUnitsList.map((unit, idx) => {
                        const linkedRequestId = unit.bloodRequestId ?? unit.BloodRequestId;
                        const isFromHub = hubAllocatedUnitIds.has(Number(unit.id ?? unit.Id));
                        const rawSource = String(
                          unit.source || unit.Source || "CENTER",
                        ).toUpperCase();
                        const displaySource = `${sourceLabel(rawSource)} (${rawSource})`;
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
                              <><Icon name="bloodDrop" size={15} /> {unit.bagNumber || unit.BagNumber}</>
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
                            <td style={{ padding: "6px", textAlign: "center" }}>
                              {linkedRequestId ? (
                                <span
                                  style={{ color: "#94a3b8", fontSize: "11px" }}
                                  title={`รับเข้าจากใบจ่าย #${linkedRequestId} — แก้ไขผ่านโรงพยาบาลศูนย์`}
                                >
                                  ใบจ่าย #{linkedRequestId}
                                </span>
                              ) : isFromHub ? (
                                <span
                                  style={{ color: "#94a3b8", fontSize: "11px" }}
                                  title="ถุงที่โรงพยาบาลศูนย์จ่ายมาในใบคำขอ — แก้ไขผ่านโรงพยาบาลศูนย์"
                                >
                                  ถุงจาก รพ.ศูนย์
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setCorrectingUnit(unit)}
                                  style={{
                                    height: "26px",
                                    padding: "0 8px",
                                    border: "1px solid #cbd5e1",
                                    borderRadius: "6px",
                                    background: "#fff",
                                    color: "#1d4ed8",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                  }}
                                  title="แก้ไขข้อมูลถุงที่สแกนรับเข้าผิด (ต้องระบุเหตุผล)"
                                >
                                  ✏️ แก้ไข
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {correctingUnit && (
                <IntakeCorrectionModal
                  apiBaseUrl={apiBaseUrl}
                  unit={correctingUnit}
                  productOptions={bloodProducts.map((p) => ({
                    value: String(p.productCode || "").toUpperCase(),
                    label: getBloodProductLabel(p),
                  }))}
                  sourceOptions={hospitalSources.map((src) => ({
                    value: String(src.code || "").toUpperCase(),
                    label: `${sourceLabel(src.code)} (${src.code})`,
                  }))}
                  showToast={showToast}
                  onClose={() => setCorrectingUnit(null)}
                  onChanged={() => {
                    fetchAllBloodUnits();
                    if (onActionRefresh) onActionRefresh();
                  }}
                />
              )}
            </div>
              </>
            )}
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
                <><Icon name="check" size={18} /> บันทึกตัดจ่ายการใช้โลหิตหน้างาน (สำหรับผู้ป่วยจริง)</>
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
                      {isCheckingBag ? <><Icon name="hourglass" size={15} /> ตรวจสอบ...</> : <><Icon name="search" size={15} /> ตรวจสอบถุง</>}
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
                          <><Icon name="bloodDrop" size={15} /> ถุงเลือด: {scannedBagInfo.bagNumber}</>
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
                            <><Icon name="pin" size={15} /> ข้อมูลผู้ป่วยเดิมจากใบขอเบิก</>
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
                              ? <><Icon name="refresh" size={15} /> ยกเลิกการสลับผู้ป่วย (ใช้ชื่อเดิม)</>
                              : <><Icon name="warning" size={15} /> สลับเปลี่ยนผู้ป่วย (เคสวิกฤติหน้างาน)</>}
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
                              <><Icon name="warning" size={15} /> กำลังสลับนำเลือดไปจ่ายให้ผู้ป่วยวิกฤติต่างเคส</>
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
                          <><Icon name="package" size={16} /> ถุงเลือดเบิกสำรองคลัง (Stock Request) —</>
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
                <><Icon name="check" size={17} /> ยืนยันบันทึกหักยอดและจ่ายใช้จริงหน้างาน</>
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
                <><Icon name="documentScroll" size={18} /> ประวัติการตัดจ่ายโลหิตหน้างานล่าสุด</>
              </h3>
              <div
                style={{
                  marginTop: "-8px",
                  marginBottom: "12px",
                  fontSize: "11px",
                  color: "#64748b",
                }}
              >
                <><Icon name="lightbulb" size={15} /> คลิกที่รายการเพื่อดูรายละเอียดผู้ป่วยและการใช้เลือด</>
              </div>

              {loadingLogs || !logsLoaded ? (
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
                        <th style={{ padding: "10px", whiteSpace: "nowrap", color: "#475569" }}>
                          เวลาตัดจ่าย
                        </th>
                        <th style={{ padding: "10px", whiteSpace: "nowrap", color: "#475569" }}>
                          HN ผู้ป่วย
                        </th>
                        <th style={{ padding: "10px", whiteSpace: "nowrap", color: "#475569" }}>
                          หมายเลขถุงเลือด
                        </th>
                        <th style={{ padding: "10px", whiteSpace: "nowrap", color: "#475569" }}>
                          หมู่เลือด
                        </th>
                        <th
                          style={{
                            padding: "10px", whiteSpace: "nowrap",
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
                          <td style={{ padding: "10px", whiteSpace: "nowrap", color: "#64748b" }}>
                            {log.usedAt
                              ? new Date(log.usedAt).toLocaleString("th-TH")
                              : "-"}
                          </td>
                          <td
                            style={{
                              padding: "10px", whiteSpace: "nowrap",
                              fontWeight: "bold",
                              color: "#0f172a",
                            }}
                          >
                            {log.patientId || log.PatientId}
                          </td>
                          <td
                            style={{
                              padding: "10px", whiteSpace: "nowrap",
                              fontWeight: "bold",
                              color: "#be123c",
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><Icon name="bloodDrop" size={15} /> {log.bagNumber || log.BagNumber}</span>
                          </td>
                          <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                            หมู่ {log.bloodType || log.BloodType || "-"}
                          </td>
                          <td style={{ padding: "10px", whiteSpace: "nowrap", textAlign: "center" }}>
                            <span
                              style={{
                                background: "#dcfce7",
                                color: "#15803d",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                fontSize: "11px",
                                fontWeight: "bold",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                whiteSpace: "nowrap",
                              }}
                            >
                              <Icon name="syringe" size={14} /> จ่ายใช้งานแล้ว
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
                    <><Icon name="bloodDrop" size={18} /> รายละเอียดการจ่ายโลหิต</>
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
                  <Icon name="close" size={18} />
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
                        <><Icon name="syringe" size={14} /> จ่ายใช้งานแล้ว</>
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
                        <><Icon name="document" size={15} /> ข้อมูลใบคำขอที่เกี่ยวข้อง</>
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

              <div style={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: "8px", marginTop: "20px" }}>
                <button
                  type="button"
                  onClick={() => setTransfusionCorrectionMode("edit")}
                  style={{
                    padding: "9px 14px",
                    border: "1px solid #93c5fd",
                    borderRadius: "8px",
                    background: "#eff6ff",
                    color: "#1d4ed8",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                  title="แก้ไข HN ชื่อ วอร์ด Hb Hct (ต้องระบุเหตุผล)"
                >
                  ✏️ แก้ไขบันทึก
                </button>
                {selectedTransfusionLog.canUndo && (
                  <button
                    type="button"
                    onClick={() => setTransfusionCorrectionMode("undo")}
                    style={{
                      padding: "9px 14px",
                      border: "1px solid #fca5a5",
                      borderRadius: "8px",
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                    title="สแกนผิดถุง: ถุงกลับเข้าคลังและคืนยอด (ภายใน 24 ชม.)"
                  >
                    ↩️ ยกเลิกการบันทึกใช้
                  </button>
                )}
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

        {selectedTransfusionLog && transfusionCorrectionMode && (
          <TransfusionCorrectionModal
            apiBaseUrl={apiBaseUrl}
            log={selectedTransfusionLog}
            mode={transfusionCorrectionMode}
            showToast={showToast}
            onClose={() => setTransfusionCorrectionMode(null)}
            onChanged={() => {
              setSelectedTransfusionLog(null);
              fetchTransfusionLogs();
              fetchAllBloodUnits();
              if (onActionRefresh) onActionRefresh();
            }}
          />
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
              <div style={{ fontSize: "12px", color: "#64748b", display: "flex", alignItems: "center", gap: "6px" }}>
                <Icon name="lightbulb" size={15} />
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
                  ? <><Icon name="close" size={15} /> ปิดหน้าต่างฟอร์ม</>
                  : <><Icon name="megaphone" size={15} /> ประกาศนำเลือดใกล้หมดอายุขึ้นกระดานกลาง +</>}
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
                    <><Icon name="pen" size={17} /> กรอกข้อมูลส่วนประกอบโลหิตเพื่อขึ้นประกาศแลกเปลี่ยนจังหวัด</>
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
                        {bloodProducts.map((p) => (
                          <option key={p.id} value={p.productCode}>
                            {getBloodProductLabel(p)}
                          </option>
                        ))}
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
                        <option value="CRITICAL">⚠️ Critical</option>
                      </select>
                    </div>
                  </div>

                  {exchangeForm.bagNumber.trim() && !isBagInMyInventory(exchangeForm.bagNumber) && (
                    <label
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "8px",
                        padding: "10px 12px",
                        border: "1px solid #fcd34d",
                        borderRadius: "6px",
                        background: "#fffbeb",
                        color: "#78350f",
                        fontSize: "12px",
                        lineHeight: 1.5,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(exchangeForm.countedInStock)}
                        onChange={(e) => setExchangeForm({ ...exchangeForm, countedInStock: e.target.checked })}
                        style={{ marginTop: "2px" }}
                      />
                      <span>
                        <b>ถุงนี้ไม่ได้อยู่ในระบบ</b> — ติ๊กถ้าถุงนี้นับอยู่ในยอดคลังของโรงพยาบาลแล้ว (เช่น เพิ่มผ่าน "เพิ่มยอดด่วน")
                        ระบบจะตัดยอดคลัง 1 ถุงเมื่อจับคู่สำเร็จ ถ้าไม่ติ๊ก ระบบจะไม่ตัดยอดคลัง
                      </span>
                    </label>
                  )}

                  {currentHospitalId !== EXCHANGE_HUB_HOSPITAL_ID && (
                    <div
                      style={{
                        padding: "10px 12px",
                        border: "1px solid #93c5fd",
                        borderRadius: "6px",
                        background: "#eff6ff",
                        color: "#1e3a8a",
                        fontSize: "12px",
                        lineHeight: 1.5,
                      }}
                    >
                      <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={Boolean(exchangeForm.toHub)}
                          onChange={(e) => setExchangeForm({ ...exchangeForm, toHub: e.target.checked })}
                          style={{ marginTop: "2px" }}
                        />
                        <span>
                          <b>ส่งคำขอแลกเปลี่ยนถึงโรงพยาบาลศูนย์ (เชียงรายประชานุเคราะห์) โดยตรง</b> — ไม่ขึ้นกระดานกลาง
                          รอผู้ดูแลโรงพยาบาลศูนย์อนุมัติ เมื่ออนุมัติระบบจะตัดยอดคลังของคุณอัตโนมัติ
                        </span>
                      </label>
                      {exchangeForm.toHub && (
                        <div
                          style={{
                            marginTop: "6px",
                            fontWeight: 700,
                            color:
                              exchangeForm.expiryDate &&
                              getDaysUntil(exchangeForm.expiryDate) < EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS
                                ? "#b91c1c"
                                : "#1e3a8a",
                          }}
                        >
                          โรงพยาบาลศูนย์รับเฉพาะถุงที่เหลืออายุไม่น้อยกว่า {EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS} วัน
                          {exchangeForm.expiryDate &&
                            getDaysUntil(exchangeForm.expiryDate) < EXCHANGE_HUB_MIN_SHELF_LIFE_DAYS &&
                            " — ถุงนี้เหลืออายุไม่ถึงเกณฑ์ ส่งคำขอไม่ได้"}
                        </div>
                      )}
                    </div>
                  )}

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
                      ? <><Icon name="hourglass" size={15} /> กำลังบันทึกส่งกระดาน...</>
                      : exchangeForm.toHub && currentHospitalId !== EXCHANGE_HUB_HOSPITAL_ID
                        ? <><Icon name="save" size={15} /> ส่งคำขอแลกเปลี่ยนถึงโรงพยาบาลศูนย์</>
                        : <><Icon name="save" size={15} /> ส่งประกาศขึ้นกระดานจังหวัดส่วนกลาง</>}
                  </button>
                </form>
              </div>
            )}

            {/* คำขอแลกเปลี่ยนส่งตรงถึง รพ.ศูนย์ (HUB เห็นรายการรออนุมัติ / รพ.อื่นเห็นสถานะคำขอของตน) */}
            <HubExchangeRequests
              apiBaseUrl={apiBaseUrl}
              currentHospitalId={currentHospitalId}
              isHubUser={isHubUser && currentHospitalId === EXCHANGE_HUB_HOSPITAL_ID}
              getHospitalName={getHospitalName}
              myUnits={allBloodUnits}
              productOptions={bloodProducts.map((p) => ({
                value: String(p.productCode || "").toUpperCase(),
                label: getBloodProductLabel(p),
              }))}
              defaultProductCode={defaultProductCode}
              showToast={showToast}
              refreshToken={hubRequestsRefresh}
              onChanged={() => {
                fetchExchangeData();
                fetchAllBloodUnits();
              }}
            />

            {/* แสดง Feed กระดานแลกเปลี่ยน */}
            <div className="inventory-exchange-feed-layout" style={{ display: "flex", gap: "20px", marginBottom: "25px" }}>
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
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="warning" size={17} /> เลือดใกล้หมดอายุ (ประกาศของคุณ)</span>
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
                        <strong style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}><Icon name="bloodDrop" size={15} /> Bag: {u.bagNumber}</strong>
                      </div>
                      <div style={{ color: "#64748b", marginTop: "3px", overflowWrap: "anywhere" }}>
                        หมู่ {u.bloodType} | {u.note || "-"}
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "7px", marginTop: "9px" }}>
                        <button
                          type="button"
                          onClick={() => beginEditExchangePost(u)}
                          style={{ border: "1px solid #2563eb", background: "#eff6ff", color: "#1d4ed8", borderRadius: "6px", padding: "6px 9px", cursor: "pointer", fontSize: "12px", fontWeight: 700 }}
                        >
                          <Icon name="edit" size={13} /> แก้ไขประกาศ
                        </button>
                        <button
                          type="button"
                          disabled={cancellingExchangePostId === u.id}
                          onClick={() => handleCancelExchangePost(u)}
                          style={{ border: "1px solid #dc2626", background: "#fef2f2", color: "#b91c1c", borderRadius: "6px", padding: "6px 9px", cursor: cancellingExchangePostId === u.id ? "wait" : "pointer", fontSize: "12px", fontWeight: 700, opacity: cancellingExchangePostId === u.id ? 0.6 : 1 }}
                        >
                          <Icon name="close" size={13} /> {cancellingExchangePostId === u.id ? "กำลังยกเลิก..." : "ยกเลิกประกาศ"}
                        </button>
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
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="globe" size={18} /> กระดานแลกเปลี่ยนโลหิตจังหวัด (จากโรงพยาบาลเครือข่าย)</span>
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
                              <strong style={{ color: "#0f172a", display: "inline-flex", alignItems: "center", gap: "5px", whiteSpace: "nowrap" }}>
                                <Icon name="bloodDrop" size={15} /> ถุงเลขที่: {feed.bagNumber}
                              </strong>
                              {feed.urgencyLevel === "CRITICAL" && (
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    whiteSpace: "nowrap",
                                    background: "#ef4444",
                                    color: "#fff",
                                    fontSize: "10px",
                                    padding: "2px 6px",
                                    borderRadius: "4px",
                                    marginLeft: "8px",
                                    fontWeight: "bold",
                                  }}
                                >
                                  <><Icon name="warning" size={14} /> ด่วนมาก</>
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                color: "#475569",
                                marginTop: "5px",
                                lineHeight: 1.6,
                              }}
                            >
                              รพ. ต้นทาง:{" "}
                              <strong style={{ color: "#0f172a" }}>
                                {getHospitalName(feed.sourceHospitalId)}
                              </strong>{" "}
                              <span style={{ color: "#94a3b8" }}>•</span>{" "}
                              หมู่ {feed.bloodType} {feed.rh}
                              {feed.note ? (
                                <> <span style={{ color: "#94a3b8" }}>•</span> {feed.note}</>
                              ) : null}
                            </div>
                          </div>
                          <button
                            onClick={() => setMatchingExchangePost(feed)}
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
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", whiteSpace: "nowrap" }}><Icon name="handshake" size={15} /> กดรับสลับคลังย่อย</span>
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>

            {matchingExchangePost && (
              <ExchangeMatchModal
                apiBaseUrl={apiBaseUrl}
                post={matchingExchangePost}
                currentHospitalId={currentHospitalId}
                myUnits={allBloodUnits}
                productOptions={bloodProducts.map((p) => ({
                  value: String(p.productCode || "").toUpperCase(),
                  label: getBloodProductLabel(p),
                }))}
                defaultProductCode={defaultProductCode}
                sourceHospitalName={getHospitalName(matchingExchangePost.sourceHospitalId)}
                showToast={showToast}
                onClose={() => setMatchingExchangePost(null)}
                onMatched={() => {
                  fetchExchangeData();
                  fetchAllBloodUnits();
                }}
              />
            )}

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
                <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", whiteSpace: "nowrap" }}><Icon name="documentScroll" size={18} /> ประวัติการจับคู่สลับเปลี่ยนโลหิตภายในจังหวัด</span>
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
                    <option key={h.hospitalId} value={h.hospitalId}>
                      {h.hospitalName}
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
                    <option key={h.hospitalId} value={h.hospitalId}>
                      {h.hospitalName}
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

              <ExchangeHistoryTable
                rows={filteredMatchedHistory}
                allRows={matchedHistory}
                getHospitalName={getHospitalName}
                currentHospitalId={currentHospitalId}
              />
            </div>
          </div>
        )}
      </div>
      {editingExchangePost && (
        <div
          role="presentation"
          onClick={(e) => { if (e.target === e.currentTarget && !isSavingExchangeEdit) setEditingExchangePost(null); }}
          style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(15, 23, 42, 0.58)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", overflowY: "auto" }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="exchange-edit-title" style={{ width: "100%", maxWidth: "620px", maxHeight: "calc(100dvh - 32px)", overflowY: "auto", background: "#fff", borderRadius: "14px", padding: "20px", boxShadow: "0 20px 60px rgba(0,0,0,.25)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
              <h3 id="exchange-edit-title" style={{ margin: 0, fontSize: "17px", color: "#1e293b" }}>แก้ไขประกาศถุงเลือด {editingExchangePost.bagNumber}</h3>
              <button type="button" disabled={isSavingExchangeEdit} onClick={() => setEditingExchangePost(null)} style={{ border: 0, background: "#f1f5f9", borderRadius: "8px", padding: "7px 10px", cursor: "pointer" }}><Icon name="close" size={16} /></button>
            </div>
            <p style={{ margin: "0 0 14px", color: "#64748b", fontSize: "12px", lineHeight: 1.6 }}>แก้ไขได้เฉพาะประกาศที่ยังเปิดอยู่และยังไม่ถูกจับคู่ หากถุงเลือดไม่มีข้อมูลในคลัง ระบบยังอนุญาตให้แก้ไขประกาศได้</p>
            <form onSubmit={handleSaveExchangeEdit} style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "13px" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700 }}>หมายเลขถุงเลือด
                <input required value={exchangeEditForm.bagNumber} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, bagNumber: e.target.value.toUpperCase() })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px" }} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700 }}>หมู่เลือด
                <select value={exchangeEditForm.bloodType} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, bloodType: e.target.value })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px", background: "white" }}>
                  {["O", "A", "B", "AB"].map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700 }}>ผลิตภัณฑ์เลือด
                <select value={exchangeEditForm.productCode} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, productCode: e.target.value })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px", background: "white" }}>
                  {withCurrentProduct(bloodProducts, exchangeEditForm.productCode).map((p) => <option key={p.id} value={p.productCode}>{getBloodProductLabel(p)}</option>)}
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700 }}>วันหมดอายุ
                <input required type="date" value={exchangeEditForm.expiryDate} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, expiryDate: e.target.value })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px" }} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700 }}>ระดับความเร่งด่วน
                <select value={exchangeEditForm.urgencyLevel} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, urgencyLevel: e.target.value })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px", background: "white" }}>
                  <option value="NORMAL">ปกติ</option><option value="URGENT">เร่งด่วน</option><option value="CRITICAL">เร่งด่วนมาก</option>
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700, gridColumn: "1 / -1" }}>หมายเหตุ
                <textarea rows={3} value={exchangeEditForm.note} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, note: e.target.value })} style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px", resize: "vertical" }} />
              </label>
              {exchangeEditForm.bagNumber.trim() && !isBagInMyInventory(exchangeEditForm.bagNumber) && (
                <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", gridColumn: "1 / -1", padding: "10px 12px", border: "1px solid #fcd34d", borderRadius: "7px", background: "#fffbeb", color: "#78350f", fontSize: "12px", lineHeight: 1.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={Boolean(exchangeEditForm.countedInStock)} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, countedInStock: e.target.checked })} style={{ marginTop: "2px" }} />
                  <span><b>ถุงนี้ไม่ได้อยู่ในระบบ</b> — ติ๊กถ้านับอยู่ในยอดคลังแล้ว ระบบจะตัดยอดคลัง 1 ถุงเมื่อจับคู่สำเร็จ</span>
                </label>
              )}
              <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", color: "#475569", fontWeight: 700, gridColumn: "1 / -1" }}>เหตุผลการแก้ไข (ไม่บังคับ)
                <input value={exchangeEditForm.editReason || ""} maxLength={500} onChange={(e) => setExchangeEditForm({ ...exchangeEditForm, editReason: e.target.value })} placeholder="เช่น กรอกวันหมดอายุผิด" style={{ width: "100%", padding: "10px", border: "1px solid #cbd5e1", borderRadius: "7px" }} />
              </label>
              <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: "8px", marginTop: "4px" }}>
                <button type="button" disabled={isSavingExchangeEdit} onClick={() => setEditingExchangePost(null)} style={{ padding: "10px 14px", border: "1px solid #cbd5e1", background: "white", borderRadius: "8px", cursor: "pointer" }}>ยกเลิก</button>
                <button type="submit" disabled={isSavingExchangeEdit} style={{ padding: "10px 15px", border: 0, background: "#1d4ed8", color: "white", borderRadius: "8px", cursor: isSavingExchangeEdit ? "wait" : "pointer", fontWeight: 700 }}>{isSavingExchangeEdit ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      <style>{`
        .inventory-responsive,
        .inventory-responsive * {
          box-sizing: border-box;
        }
        .inventory-responsive {
          width: 100%;
          max-width: 100%;
          min-width: 0;
        }
        .inventory-responsive input,
        .inventory-responsive select,
        .inventory-responsive textarea {
          max-width: 100%;
          min-width: 0;
        }
        .inventory-responsive button {
          max-width: 100%;
          overflow-wrap: anywhere;
        }
        .inventory-responsive table {
          max-width: 100%;
        }
        .inventory-responsive .inventory-exchange-feed-layout,
        .inventory-responsive .inventory-exchange-feed-layout > div {
          min-width: 0;
          max-width: 100%;
        }
        .inventory-responsive .inventory-exchange-feed-layout h3 span {
          white-space: normal !important;
          overflow-wrap: anywhere;
        }
        .inventory-responsive th,
        .inventory-responsive td {
          overflow-wrap: anywhere;
        }
        @media (max-width: 900px) {
          .inventory-responsive .page-title-row {
            flex-wrap: wrap;
            gap: 10px;
          }
          .inventory-responsive [style*="grid-template-columns"] {
            min-width: 0 !important;
          }
          .inventory-responsive form > div[style*="display: flex"] {
            flex-wrap: wrap;
          }
        }
        @media (max-width: 600px) {
          .inventory-responsive .inventory-exchange-feed-layout {
            flex-direction: column;
            width: 100%;
            min-width: 0;
          }
          .inventory-responsive .inventory-exchange-feed-layout > div {
            flex: 1 1 auto;
            width: 100%;
            min-width: 0;
          }
          .inventory-responsive .inventory-exchange-feed-layout > div > div[style*="display: flex"] {
            flex-wrap: wrap;
            min-width: 0;
          }
          .inventory-responsive {
            padding-left: 0;
            padding-right: 0;
          }
          .inventory-responsive .page-title-row h2 {
            font-size: 18px !important;
            line-height: 1.4;
            flex-wrap: wrap;
          }
          .inventory-responsive button {
            min-height: 40px;
            white-space: normal;
          }
          .inventory-responsive input,
          .inventory-responsive select,
          .inventory-responsive textarea {
            font-size: 16px !important;
          }
          .inventory-responsive [style*="grid-template-columns"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .inventory-responsive [style*="display: flex"][style*="gap"] {
            min-width: 0;
          }
          .inventory-responsive [style*="overflowX: auto"],
          .inventory-responsive [style*="overflow-x: auto"] {
            max-width: 100%;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
          }
          .inventory-responsive table {
            min-width: 620px;
          }
          .inventory-responsive > div[style*="position: fixed"] {
            padding: 12px !important;
            align-items: flex-start !important;
            overflow-y: auto !important;
          }
          .inventory-responsive > div[style*="position: fixed"] > div {
            width: 100% !important;
            max-width: 100% !important;
            max-height: calc(100dvh - 24px) !important;
            overflow-y: auto !important;
            margin-top: auto;
            margin-bottom: auto;
          }
        }
      `}</style>

      {isSourcePickerOpen && (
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
            zIndex: 4000,
          }}
        >
          <div
            style={{
              background: "#ffffff",
              width: "460px",
              padding: "22px",
              borderRadius: "16px",
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <h3 style={{ margin: "0 0 6px 0", fontSize: "16px", color: "#0f172a" }}>
              เลือกแหล่งที่มาที่แสดงในคลังของโรงพยาบาล
            </h3>
            <p style={{ margin: "0 0 14px 0", fontSize: "12px", color: "#64748b" }}>
              เลือกได้จากทะเบียนแหล่งที่มาของจังหวัด หากต้องการเพิ่มแหล่งใหม่
              กรุณาติดต่อผู้ดูแลระบบโรงพยาบาลศูนย์ (HUB_ADMIN)
            </p>
            <div style={{ overflowY: "auto", flex: 1 }}>
              {bloodSourceCatalog.length === 0 ? (
                <div style={{ fontSize: "13px", color: "#94a3b8", padding: "12px 0" }}>
                  ยังไม่มีแหล่งที่มาในทะเบียน
                </div>
              ) : (
                bloodSourceCatalog.map((s) => (
                  <label
                    key={s.code}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      border: "1px solid #e2e8f0",
                      marginBottom: "6px",
                      cursor: "pointer",
                      background: sourcePickerDraft.includes(s.code)
                        ? "#eff6ff"
                        : "#ffffff",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={sourcePickerDraft.includes(s.code)}
                      onChange={() => toggleSourcePickerCode(s.code)}
                    />
                    <span style={{ fontSize: "13px", fontWeight: "bold", color: "#334155" }}>
                      {s.nameTh || s.code}
                    </span>
                    <span style={{ fontSize: "11px", color: "#94a3b8" }}>{s.code}</span>
                  </label>
                ))
              )}
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
                marginTop: "14px",
                paddingTop: "12px",
                borderTop: "1px solid #e2e8f0",
              }}
            >
              <button
                type="button"
                onClick={() => setIsSourcePickerOpen(false)}
                style={{
                  padding: "8px 18px",
                  background: "#f1f5f9",
                  color: "#475569",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={saveSourcePicker}
                disabled={isSavingSourcePicker}
                style={{
                  padding: "8px 18px",
                  background: "#2563eb",
                  color: "#fff",
                  borderRadius: "8px",
                  border: "none",
                  cursor: isSavingSourcePicker ? "wait" : "pointer",
                  fontWeight: "bold",
                  opacity: isSavingSourcePicker ? 0.7 : 1,
                }}
              >
                {isSavingSourcePicker ? "กำลังบันทึก..." : "บันทึก"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Inventory;
