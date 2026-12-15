import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api/apiClient";
import {
  DEFAULT_BLOOD_SOURCES,
  fetchHospitalBloodSources,
  getBloodSourceLabel,
} from "../api/bloodSourcesApi";
import {
  DEFAULT_BLOOD_PRODUCTS,
  fetchBloodProducts,
  getBloodProductLabel,
} from "../api/bloodProductsApi";
import "./UnrecordedUsageBanner.css";

// แถบแจ้งเตือนถุงเลือดที่ยังไม่ได้บันทึกการใช้งาน (เฉพาะ รพ.ของผู้ใช้)
// - "บันทึกการใช้": พาไปหน้าตัดยอดเดิม (inventory/use-bag) เพื่อกรอก Hb/Hct/HN ตามเกณฑ์ RBU
// - "ไม่ได้ใช้": บันทึกหมดอายุ/ทิ้งพร้อมเหตุผล (ถุงในระบบ) หรือถุงนอกระบบ (ฟอร์มแยก)
// ถุงที่หมดอายุแล้วแต่ยังไม่บันทึก ระบบถือว่า "ยังไม่ได้บันทึก" ไม่ใช่ "ทิ้ง" จนกว่าผู้ใช้จะเลือกไม่ได้ใช้

const REFRESH_MS = 5 * 60 * 1000;
const BLOOD_TYPES = ["O", "A", "B", "AB"];
const REASONS = [
  { code: "EXPIRED", label: "หมดอายุก่อนมีผู้ป่วยใช้" },
  { code: "DAMAGED", label: "ถุงชำรุด/รั่ว" },
  { code: "TEMPERATURE", label: "อุณหภูมิเก็บผิดปกติ" },
  { code: "QC_RECALL", label: "ผลตรวจไม่ผ่านหรือถูกเรียกคืน" },
  { code: "OTHER", label: "อื่นๆ (ระบุ)" },
];
const NOTE_MAX = 120;

const pick = (item, camel, pascal) => item?.[camel] ?? item?.[pascal];
const formatDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "-"
    : d.toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit", year: "numeric" });
};
const daysFromToday = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86400000);
};
const emptyBagForm = (productCode) => ({
  bagNumber: "",
  bloodType: "O",
  productCode,
  source: "CENTER",
  expiryDate: "",
});

export default function UnrecordedUsageBanner({
  apiBaseUrl,
  hospitalId,
  showToast,
  onRecordUse,
  onChanged,
}) {
  const [summary, setSummary] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const [discardBag, setDiscardBag] = useState(null);
  const [offOpen, setOffOpen] = useState(false);
  const [products, setProducts] = useState(DEFAULT_BLOOD_PRODUCTS);
  const [sources, setSources] = useState(DEFAULT_BLOOD_SOURCES);

  // ฟอร์มเหตุผล (ใช้ร่วมกันทั้งรายถุงและนอกระบบ)
  const [reasonCode, setReasonCode] = useState("EXPIRED");
  const [reasonNote, setReasonNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // ฟอร์มถุงนอกระบบ
  const [offBags, setOffBags] = useState([]);
  const [offForm, setOffForm] = useState(emptyBagForm("PRC"));
  const [offCounted, setOffCounted] = useState(true);

  const load = useCallback(async () => {
    if (!apiBaseUrl || !hospitalId) return;
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/unrecorded-usage/${hospitalId}`);
      if (!res.ok) return;
      const data = await res.json();
      setSummary({
        overdueCount: Number(pick(data, "overdueCount", "OverdueCount") || 0),
        nearCount: Number(pick(data, "nearExpiryCount", "NearExpiryCount") || 0),
        nearDays: Number(pick(data, "nearExpiryDays", "NearExpiryDays") || 7),
        isTruncated: Boolean(pick(data, "isTruncated", "IsTruncated")),
        items: (pick(data, "items", "Items") || []).map((i) => ({
          bagNumber: pick(i, "bagNumber", "BagNumber"),
          productCode: pick(i, "productCode", "ProductCode"),
          bloodType: pick(i, "bloodType", "BloodType"),
          expiryDate: pick(i, "expiryDate", "ExpiryDate"),
          category: pick(i, "category", "Category"),
        })),
      });
    } catch {
      // เงียบไว้: แถบเตือนไม่ควรรบกวนการทำงานหลักเมื่อโหลดไม่สำเร็จ
    }
  }, [apiBaseUrl, hospitalId]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  // โหลดทะเบียนผลิตภัณฑ์/แหล่งที่มา เมื่อเปิดฟอร์มถุงนอกระบบครั้งแรก
  useEffect(() => {
    if (!offOpen || !apiBaseUrl) return undefined;
    let cancelled = false;
    Promise.all([fetchBloodProducts(apiBaseUrl), fetchHospitalBloodSources(apiBaseUrl, hospitalId)]).then(
      ([p, s]) => {
        if (cancelled) return;
        setProducts(p.products);
        setSources(s.sources);
        setOffForm((prev) => ({
          ...prev,
          productCode: p.products.some((x) => x.productCode === prev.productCode)
            ? prev.productCode
            : p.products[0]?.productCode || "PRC",
          source: s.sources.some((x) => x.code === prev.source) ? prev.source : s.sources[0]?.code || "CENTER",
        }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [offOpen, apiBaseUrl, hospitalId]);

  const resetReason = () => {
    setReasonCode("EXPIRED");
    setReasonNote("");
    setError("");
  };

  const validateReason = () => {
    if (reasonCode === "OTHER" && !reasonNote.trim()) return "กรุณาระบุเหตุผลเพิ่มเติมเมื่อเลือก \"อื่นๆ\"";
    return "";
  };

  const postJson = async (path, body) => {
    const res = await apiFetch(`${apiBaseUrl}/api/unrecorded-usage/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) throw new Error(data?.message || "บันทึกไม่สำเร็จ");
    return data;
  };

  const handleDiscard = async () => {
    const problem = validateReason();
    if (problem) return setError(problem);
    if (!window.confirm(`ยืนยันบันทึกถุง ${discardBag.bagNumber} เป็น "ไม่ได้ใช้งาน"?\nระบบจะตัดยอดคลัง 1 ถุง และแก้ไขย้อนกลับเองไม่ได้`)) return;
    setBusy(true);
    setError("");
    try {
      const data = await postJson("discard", {
        bagNumber: discardBag.bagNumber,
        reasonCode,
        reasonNote: reasonNote.trim(),
      });
      showToast(`✅ ${data.message}`);
      setDiscardBag(null);
      resetReason();
      load();
      if (typeof onChanged === "function") onChanged();
    } catch (err) {
      setError(err?.message || "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const addOffBag = () => {
    const bag = offForm.bagNumber.trim().toUpperCase();
    if (!bag) return setError("กรุณาระบุหมายเลขถุง");
    if (!offForm.expiryDate) return setError("กรุณาระบุวันหมดอายุของถุง");
    if (offBags.some((b) => b.bagNumber === bag)) return setError(`ถุง ${bag} อยู่ในรายการแล้ว`);
    setError("");
    setOffBags((prev) => [...prev, { ...offForm, bagNumber: bag }]);
    // คงหมู่/ผลิตภัณฑ์/แหล่ง/วันหมดอายุเดิมไว้ เพื่อสแกนถุงถัดไปได้ต่อเนื่อง
    setOffForm((prev) => ({ ...prev, bagNumber: "" }));
  };

  const handleOffSubmit = async () => {
    if (offBags.length === 0) return setError("กรุณาเพิ่มถุงเลือดอย่างน้อย 1 ถุง");
    const problem = validateReason();
    if (problem) return setError(problem);
    if (
      !window.confirm(
        `ยืนยันบันทึกถุงนอกระบบ ${offBags.length} ถุงเป็น "ไม่ได้ใช้งาน"?\n` +
          (offCounted ? "ระบบจะตัดยอดคลังตามจำนวนถุง" : "ระบบจะไม่ตัดยอดคลัง") +
          "\nแก้ไขย้อนกลับเองไม่ได้",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const data = await postJson("discard-offsystem", {
        hospitalId,
        reasonCode,
        reasonNote: reasonNote.trim(),
        countedInStock: offCounted,
        bags: offBags.map((b) => ({
          bagNumber: b.bagNumber,
          bloodType: b.bloodType,
          productCode: b.productCode,
          source: b.source,
          expiryDate: b.expiryDate,
        })),
      });
      showToast(`✅ ${data.message}`);
      setOffOpen(false);
      setOffBags([]);
      resetReason();
      load();
      if (typeof onChanged === "function") onChanged();
    } catch (err) {
      setError(err?.message || "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  if (!summary) return null;
  const overdue = summary.overdueCount;
  const near = summary.nearCount;
  const hasPending = overdue + near > 0;

  const reasonFields = (
    <>
      <label className="ub-field">
        <span>เหตุผลที่ไม่ได้ใช้งาน *</span>
        <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} disabled={busy}>
          {REASONS.map((r) => (
            <option key={r.code} value={r.code}>{r.label}</option>
          ))}
        </select>
      </label>
      <label className="ub-field">
        <span>หมายเหตุ{reasonCode === "OTHER" ? " *" : " (ไม่บังคับ)"}</span>
        <input
          value={reasonNote}
          maxLength={NOTE_MAX}
          onChange={(e) => setReasonNote(e.target.value)}
          disabled={busy}
          placeholder="ไม่ต้องใส่ข้อมูลผู้ป่วย"
        />
      </label>
    </>
  );

  return (
    <div className="ub-root">
      <div className={hasPending ? (overdue > 0 ? "ub-bar ub-bar-bad" : "ub-bar ub-bar-warn") : "ub-bar ub-bar-ok"}>
        <div className="ub-bar-text">
          {hasPending ? (
            <>
              <b>ถุงเลือดที่ยังไม่ได้บันทึกการใช้งาน</b>
              {overdue > 0 && <span className="ub-chip ub-chip-bad">เลยวันหมดอายุ {overdue} ถุง</span>}
              {near > 0 && <span className="ub-chip ub-chip-warn">ใกล้หมดอายุ (≤ {summary.nearDays} วัน) {near} ถุง</span>}
            </>
          ) : (
            <span>ไม่มีถุงเลือดค้างบันทึกการใช้งาน</span>
          )}
        </div>
        <div className="ub-bar-actions">
          {hasPending && (
            <button type="button" className="ub-btn ub-btn-primary" onClick={() => setListOpen(true)}>
              ดูรายการ / บันทึก
            </button>
          )}
          <button
            type="button"
            className="ub-btn"
            onClick={() => {
              resetReason();
              setOffOpen(true);
            }}
          >
            บันทึกถุงนอกระบบ (ไม่ได้ใช้)
          </button>
        </div>
      </div>

      {listOpen && (
        <div className="ub-overlay" role="dialog" aria-modal="true" aria-labelledby="ub-list-title">
          <div className="ub-modal ub-modal-wide">
            <div className="ub-modal-head">
              <h3 id="ub-list-title">ถุงเลือดที่ยังไม่ได้บันทึกการใช้งาน</h3>
              <button type="button" className="ub-close" onClick={() => setListOpen(false)} aria-label="ปิด">✕</button>
            </div>
            <p className="ub-hint">
              ถ้าถุงถูกใช้กับผู้ป่วยแล้ว (แม้หมดอายุแล้ว) ให้กด "บันทึกการใช้" เพื่อกรอก Hb, Hct, HN
              หากไม่ได้ใช้จริงให้กด "ไม่ได้ใช้" แล้วระบุเหตุผล
            </p>
            {summary.isTruncated && <p className="ub-warn">แสดงสูงสุด 2000 ถุงแรก (เรียงตามวันหมดอายุ)</p>}
            <div className="ub-table-wrap">
              <table className="ub-table">
                <thead>
                  <tr>
                    <th>หมายเลขถุง</th><th>ผลิตภัณฑ์</th><th>หมู่</th><th>วันหมดอายุ</th><th>สถานะ</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {summary.items.map((item) => {
                    const left = daysFromToday(item.expiryDate);
                    return (
                      <tr key={item.bagNumber}>
                        <td><b>{item.bagNumber}</b></td>
                        <td>{item.productCode || "-"}</td>
                        <td>{item.bloodType}</td>
                        <td>{formatDate(item.expiryDate)}</td>
                        <td>
                          {item.category === "overdue" ? (
                            <span className="ub-chip ub-chip-bad">เลยมา {left === null ? "-" : Math.abs(left)} วัน</span>
                          ) : (
                            <span className="ub-chip ub-chip-warn">เหลือ {left === null ? "-" : left} วัน</span>
                          )}
                        </td>
                        <td className="ub-row-actions">
                          <button
                            type="button"
                            className="ub-btn ub-btn-primary"
                            onClick={() => {
                              setListOpen(false);
                              onRecordUse(item.bagNumber);
                            }}
                          >
                            บันทึกการใช้
                          </button>
                          <button
                            type="button"
                            className="ub-btn"
                            onClick={() => {
                              resetReason();
                              setDiscardBag(item);
                            }}
                          >
                            ไม่ได้ใช้
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {discardBag && (
        <div className="ub-overlay ub-overlay-top" role="dialog" aria-modal="true" aria-labelledby="ub-discard-title">
          <div className="ub-modal">
            <div className="ub-modal-head">
              <h3 id="ub-discard-title">ไม่ได้ใช้งาน: ถุง {discardBag.bagNumber}</h3>
              <button type="button" className="ub-close" onClick={() => setDiscardBag(null)} disabled={busy} aria-label="ปิด">✕</button>
            </div>
            <p className="ub-hint">
              หมู่ {discardBag.bloodType} • {discardBag.productCode || "-"} • หมดอายุ {formatDate(discardBag.expiryDate)}
            </p>
            <div className="ub-grid">{reasonFields}</div>
            {error && <div className="ub-error" role="alert">{error}</div>}
            <div className="ub-footer">
              <button type="button" className="ub-btn" onClick={() => setDiscardBag(null)} disabled={busy}>ยกเลิก</button>
              <button type="button" className="ub-btn ub-btn-danger" onClick={handleDiscard} disabled={busy}>
                {busy ? "กำลังบันทึก…" : "ยืนยันไม่ได้ใช้งาน"}
              </button>
            </div>
          </div>
        </div>
      )}

      {offOpen && (
        <div className="ub-overlay" role="dialog" aria-modal="true" aria-labelledby="ub-off-title">
          <div className="ub-modal ub-modal-wide">
            <div className="ub-modal-head">
              <h3 id="ub-off-title">บันทึกถุงนอกระบบที่ไม่ได้ใช้ (หมดอายุ/ทิ้ง)</h3>
              <button type="button" className="ub-close" onClick={() => setOffOpen(false)} disabled={busy} aria-label="ปิด">✕</button>
            </div>
            <p className="ub-hint">
              ใช้กับถุงที่ไม่มีระเบียนในระบบ (เช่น นับเฉพาะยอดคลัง) เพิ่มทีละถุงแล้วบันทึกพร้อมกัน ไม่เกิน 100 ถุงต่อครั้ง
            </p>

            <div className="ub-grid ub-grid-5">
              <label className="ub-field">
                <span>หมายเลขถุง *</span>
                <input
                  value={offForm.bagNumber}
                  maxLength={50}
                  onChange={(e) => setOffForm({ ...offForm, bagNumber: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addOffBag();
                    }
                  }}
                  placeholder="สแกนหรือพิมพ์ แล้วกด Enter"
                  disabled={busy}
                />
              </label>
              <label className="ub-field">
                <span>หมู่เลือด *</span>
                <select value={offForm.bloodType} onChange={(e) => setOffForm({ ...offForm, bloodType: e.target.value })} disabled={busy}>
                  {BLOOD_TYPES.map((t) => <option key={t} value={t}>หมู่ {t}</option>)}
                </select>
              </label>
              <label className="ub-field">
                <span>ผลิตภัณฑ์ *</span>
                <select value={offForm.productCode} onChange={(e) => setOffForm({ ...offForm, productCode: e.target.value })} disabled={busy}>
                  {products.map((p) => (
                    <option key={p.id ?? p.productCode} value={p.productCode}>{getBloodProductLabel(p)}</option>
                  ))}
                </select>
              </label>
              <label className="ub-field">
                <span>แหล่งที่มา *</span>
                <select value={offForm.source} onChange={(e) => setOffForm({ ...offForm, source: e.target.value })} disabled={busy}>
                  {sources.map((s) => <option key={s.code} value={s.code}>{getBloodSourceLabel(s.code)}</option>)}
                </select>
              </label>
              <label className="ub-field">
                <span>วันหมดอายุ *</span>
                <input
                  type="date"
                  value={offForm.expiryDate}
                  onChange={(e) => setOffForm({ ...offForm, expiryDate: e.target.value })}
                  disabled={busy}
                />
              </label>
            </div>
            <div className="ub-footer ub-footer-start">
              <button type="button" className="ub-btn ub-btn-primary" onClick={addOffBag} disabled={busy}>+ เพิ่มถุงในรายการ</button>
            </div>

            {offBags.length > 0 && (
              <div className="ub-table-wrap ub-table-short">
                <table className="ub-table">
                  <thead><tr><th>#</th><th>หมายเลขถุง</th><th>หมู่</th><th>ผลิตภัณฑ์</th><th>แหล่ง</th><th>หมดอายุ</th><th></th></tr></thead>
                  <tbody>
                    {offBags.map((b, idx) => (
                      <tr key={b.bagNumber}>
                        <td>{idx + 1}</td><td><b>{b.bagNumber}</b></td><td>{b.bloodType}</td>
                        <td>{b.productCode}</td><td>{getBloodSourceLabel(b.source)}</td><td>{formatDate(b.expiryDate)}</td>
                        <td>
                          <button type="button" className="ub-btn" disabled={busy} onClick={() => setOffBags((prev) => prev.filter((x) => x.bagNumber !== b.bagNumber))}>
                            ลบ
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="ub-grid">{reasonFields}</div>

            <label className="ub-counted">
              <input type="checkbox" checked={offCounted} onChange={(e) => setOffCounted(e.target.checked)} disabled={busy} />
              <span>
                ถุงเหล่านี้นับอยู่ในยอดคลังของโรงพยาบาลแล้ว — ติ๊กเพื่อให้ระบบตัดยอดคลังตามจำนวนถุง
                ถ้าไม่ติ๊ก ระบบจะบันทึกถุงอย่างเดียวและไม่ตัดยอด
              </span>
            </label>

            {error && <div className="ub-error" role="alert">{error}</div>}
            <div className="ub-footer">
              <button type="button" className="ub-btn" onClick={() => setOffOpen(false)} disabled={busy}>ยกเลิก</button>
              <button type="button" className="ub-btn ub-btn-danger" onClick={handleOffSubmit} disabled={busy || offBags.length === 0}>
                {busy ? "กำลังบันทึก…" : `ยืนยันไม่ได้ใช้งาน (${offBags.length} ถุง)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
