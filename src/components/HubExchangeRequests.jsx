import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api/apiClient";
import ExchangeMatchModal from "./ExchangeMatchModal";
import "./HubExchangeRequests.css";

// คำขอแลกเปลี่ยนเลือดส่งตรงถึง รพ.ศูนย์
// - HUB_ADMIN: เห็นคำขอที่รออนุมัติ → อนุมัติ (ต้องมีถุงแลกกลับ ระบบตัดยอดอัตโนมัติ) / ปฏิเสธ (ระบุเหตุผล)
// - รพ.อื่น: เห็นคำขอของตนที่รออนุมัติ (ยกเลิกเองได้ก่อนอนุมัติ) และรายการที่ถูกปฏิเสธล่าสุด
// รพ.ศูนย์รับเฉพาะถุงที่เหลืออายุไม่น้อยกว่า HUB_MIN_SHELF_LIFE_DAYS วัน (หลังบ้านตรวจซ้ำทุกครั้ง)

const HUB_MIN_SHELF_LIFE_DAYS = 7;
const REFRESH_MS = 30000;
const REJECT_MARKER = "[ปฏิเสธโดย รพ.ศูนย์";

const pick = (item, camel, pascal) => item?.[camel] ?? item?.[pascal];

// วันหมดอายุเก็บใน Note รูปแบบ "[PRC] Exp: dd/MM/yyyy | หมายเหตุ" (ประกาศเก่าอาจเป็น พ.ศ.)
const parseNote = (rawNote) => {
  const note = String(rawNote || "");
  const product = note.match(/^\s*\[([^\]]+)\]/)?.[1]?.trim() || "";
  const exp = note.match(/Exp:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  let expiry = null;
  if (exp) {
    let year = Number(exp[3]);
    if (year > 2943) year -= 1086;
    else if (year > 2400) year -= 543;
    expiry = new Date(year, Number(exp[2]) - 1, Number(exp[1]));
  }
  const remark = note.includes("|") ? note.substring(note.indexOf("|") + 1).trim() : "";
  const rejectIndex = remark.indexOf(REJECT_MARKER);
  return {
    product,
    expiry,
    remark: rejectIndex >= 0 ? remark.substring(0, rejectIndex).trim() : remark,
    rejectText: rejectIndex >= 0 ? remark.substring(rejectIndex).replace(/^\[|\]$/g, "") : "",
  };
};

const daysLeft = (expiry) => {
  if (!expiry) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((expiry.getTime() - today.getTime()) / 86400000);
};

const formatDate = (date) =>
  date
    ? date.toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "-";

export default function HubExchangeRequests({
  apiBaseUrl,
  currentHospitalId,
  isHubUser,
  getHospitalName,
  myUnits,
  productOptions,
  defaultProductCode,
  showToast,
  refreshToken,
  onChanged,
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [approvingPost, setApprovingPost] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [cancellingId, setCancellingId] = useState(null);

  const load = useCallback(async () => {
    if (!apiBaseUrl || !currentHospitalId) return;
    setLoading(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/hub/pending/${currentHospitalId}`);
      if (!res.ok) {
        setItems([]);
        return;
      }
      const data = await res.json();
      setItems(
        (Array.isArray(data) ? data : []).map((item) => ({
          id: pick(item, "id", "Id"),
          bagNumber: pick(item, "bagNumber", "BagNumber"),
          bloodType: pick(item, "bloodGroup", "BloodGroup"),
          sourceHospitalId: pick(item, "sourceHospitalId", "SourceHospitalId"),
          status: String(pick(item, "status", "Status") || "").toUpperCase(),
          note: pick(item, "note", "Note") || "",
          createdAt: pick(item, "createdAt", "CreatedAt"),
        })),
      );
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, currentHospitalId]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, refreshToken]);

  const handleReject = async (item) => {
    const reason = window.prompt(
      `ระบุเหตุผลในการปฏิเสธคำขอแลกเปลี่ยนถุง ${item.bagNumber}\nตัวอย่าง: ไม่มีถุงแลกกลับที่ตรงหมู่`,
      "",
    );
    if (reason === null) return;
    if (!reason.trim()) {
      showToast("⚠️ กรุณาระบุเหตุผลในการปฏิเสธคำขอ");
      return;
    }
    if (!window.confirm(`ยืนยันปฏิเสธคำขอแลกเปลี่ยนถุง ${item.bagNumber} ใช่หรือไม่?\nระบบจะคืนสถานะถุงให้โรงพยาบาลผู้ส่ง และไม่ตัดยอดคลัง`)) return;

    setRejectingId(item.id);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/hub/reject/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.message || "ไม่สามารถปฏิเสธคำขอได้");
      showToast(`✅ ${data?.message || "ปฏิเสธคำขอเรียบร้อยแล้ว"}`);
      load();
      if (typeof onChanged === "function") onChanged();
    } catch (err) {
      showToast(`❌ ${err?.message || "ไม่สามารถปฏิเสธคำขอได้"}`);
      load();
    } finally {
      setRejectingId(null);
    }
  };

  // รพ.ต้นทางยกเลิกคำขอของตนเองที่ยังรอ รพ.ศูนย์อนุมัติ (ถุงกลับเป็นพร้อมใช้ ไม่ตัดยอด)
  const handleCancel = async (item) => {
    const reason = window.prompt(
      `ระบุเหตุผลในการยกเลิกคำขอแลกเปลี่ยนถุง ${item.bagNumber}\nตัวอย่าง: ต้องการใช้ถุงนี้เอง`,
      "",
    );
    if (reason === null) return;
    if (!reason.trim()) {
      showToast("⚠️ กรุณาระบุเหตุผลในการยกเลิกคำขอ");
      return;
    }
    if (!window.confirm(`ยืนยันยกเลิกคำขอแลกเปลี่ยนถุง ${item.bagNumber} ใช่หรือไม่?\nถุงเลือดจะกลับเป็นสถานะพร้อมใช้ในคลังของคุณ`)) return;

    setCancellingId(item.id);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/hub/cancel/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.message || "ไม่สามารถยกเลิกคำขอได้");
      showToast(`✅ ${data?.message || "ยกเลิกคำขอเรียบร้อยแล้ว"}`);
      load();
      if (typeof onChanged === "function") onChanged();
    } catch (err) {
      showToast(`❌ ${err?.message || "ไม่สามารถยกเลิกคำขอได้"}`);
      load();
    } finally {
      setCancellingId(null);
    }
  };

  const pending = items.filter((i) => i.status === "PENDING_HUB");
  const rejected = items.filter((i) => i.status !== "PENDING_HUB");

  // รพ.ที่ไม่ใช่ รพ.ศูนย์และไม่มีคำขอ ไม่ต้องแสดงกล่องนี้
  if (!isHubUser && items.length === 0) return null;

  return (
    <section className="her-root" aria-label="คำขอแลกเปลี่ยนเลือดถึงโรงพยาบาลศูนย์">
      <h3 className="her-title">
        {isHubUser ? "คำขอแลกเปลี่ยนเลือดจากโรงพยาบาลเครือข่าย (รออนุมัติ)" : "คำขอแลกเปลี่ยนถึงโรงพยาบาลศูนย์ของคุณ"}
        {pending.length > 0 && <span className="her-count">{pending.length}</span>}
      </h3>
      <p className="her-hint">
        โรงพยาบาลศูนย์รับแลกเฉพาะถุงที่เหลืออายุไม่น้อยกว่า {HUB_MIN_SHELF_LIFE_DAYS} วัน
        เมื่ออนุมัติระบบจะตัดยอดคลังอัตโนมัติ หากแลกไม่ได้ผู้ดูแลโรงพยาบาลศูนย์จะกดปฏิเสธ
      </p>

      {loading && items.length === 0 ? (
        <div className="her-empty">กำลังโหลดคำขอ...</div>
      ) : pending.length === 0 ? (
        <div className="her-empty">ไม่มีคำขอที่รออนุมัติ</div>
      ) : (
        pending.map((item) => {
          const meta = parseNote(item.note);
          const left = daysLeft(meta.expiry);
          const tooShort = left !== null && left < HUB_MIN_SHELF_LIFE_DAYS;
          return (
            <div key={item.id} className="her-card">
              <div className="her-card-main">
                <strong>ถุงเลขที่: {item.bagNumber}</strong>
                <div className="her-meta">
                  จาก {getHospitalName(item.sourceHospitalId)} • หมู่ {item.bloodType}
                  {meta.product ? ` • ${meta.product}` : ""} • หมดอายุ {formatDate(meta.expiry)}
                  {left !== null && (
                    <span className={tooShort ? "her-days her-days-bad" : "her-days"}>เหลือ {left} วัน</span>
                  )}
                  {meta.remark ? ` • ${meta.remark}` : ""}
                </div>
                {tooShort && isHubUser && (
                  <div className="her-warn">เหลืออายุไม่ถึง {HUB_MIN_SHELF_LIFE_DAYS} วัน อนุมัติไม่ได้ กรุณาปฏิเสธคำขอ</div>
                )}
              </div>
              {isHubUser ? (
                <div className="her-actions">
                  <button
                    type="button"
                    className="her-approve"
                    disabled={rejectingId === item.id || tooShort}
                    onClick={() => setApprovingPost(item)}
                  >
                    อนุมัติ
                  </button>
                  <button
                    type="button"
                    className="her-reject"
                    disabled={rejectingId === item.id}
                    onClick={() => handleReject(item)}
                  >
                    {rejectingId === item.id ? "กำลังบันทึก..." : "ปฏิเสธ"}
                  </button>
                </div>
              ) : (
                <div className="her-actions">
                  <span className="her-badge">รอ รพ.ศูนย์อนุมัติ</span>
                  <button
                    type="button"
                    className="her-reject"
                    disabled={cancellingId === item.id}
                    onClick={() => handleCancel(item)}
                  >
                    {cancellingId === item.id ? "กำลังบันทึก..." : "ยกเลิกคำขอ"}
                  </button>
                </div>
              )}
            </div>
          );
        })
      )}

      {!isHubUser && rejected.length > 0 && (
        <div className="her-rejected">
          <h4>คำขอที่ถูกปฏิเสธล่าสุด</h4>
          {rejected.map((item) => {
            const meta = parseNote(item.note);
            return (
              <div key={item.id} className="her-card her-card-rejected">
                <div className="her-card-main">
                  <strong>ถุงเลขที่: {item.bagNumber}</strong>
                  <div className="her-meta">หมู่ {item.bloodType} • {meta.rejectText || "ถูกปฏิเสธ"}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {approvingPost && (
        <ExchangeMatchModal
          apiBaseUrl={apiBaseUrl}
          post={approvingPost}
          currentHospitalId={currentHospitalId}
          myUnits={myUnits}
          productOptions={productOptions}
          defaultProductCode={defaultProductCode}
          sourceHospitalName={getHospitalName(approvingPost.sourceHospitalId)}
          requireReturnBag
          showToast={showToast}
          onClose={() => setApprovingPost(null)}
          onMatched={() => {
            load();
            if (typeof onChanged === "function") onChanged();
          }}
        />
      )}
    </section>
  );
}
