import Icon from "./Icon";
import { REFILL_CARDS, REFILL_STEPS, getRefillStage, isMyRefillTask } from "./refillStage";
import "./PatientRefill.css";

export function RefillSummaryCards({ items = [], activeKey, onSelect, scopeLabel }) {
  return (
    <div className="prf-cards-wrap">
      {scopeLabel && <div className="prf-cards-scope">{scopeLabel}</div>}
      <div className="prf-cards">
        {REFILL_CARDS.map((card) => {
          const count = items.filter(card.match).length;
          const active = activeKey === card.key;
          return (
            <button
              type="button"
              key={card.key}
              className={`prf-card prf-tone-${card.tone}${active ? " prf-card-active" : ""}${count === 0 ? " prf-card-zero" : ""}`}
              onClick={() => onSelect(active ? null : card.key)}
              aria-pressed={active}
              title={active ? "กดอีกครั้งเพื่อแสดงทั้งหมด" : `แสดงเฉพาะรายการ "${card.label}"`}
            >
              <span className="prf-card-icon"><Icon name={card.icon} size={20} /></span>
              <span className="prf-card-body">
                <strong>{count}</strong>
                <span className="prf-card-label">{card.label}</span>
                <small>{card.hint}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RefillStepCell({ item, isHub }) {
  const stage = getRefillStage(item);
  const mine = isMyRefillTask(item, isHub);
  return (
    <div className="prf-step">
      <div className="prf-step-track" aria-label={`ขั้นที่ ${stage.step} จาก 4`}>
        {REFILL_STEPS.map((label, idx) => {
          const n = idx + 1;
          const state = n < stage.step || stage.step === 4 ? "done" : n === stage.step ? "current" : "todo";
          return (
            <span key={label} className={`prf-step-dot prf-step-${state}`} title={label}>
              {state === "done" ? "✓" : n}
            </span>
          );
        })}
      </div>
      <div className={`prf-step-next${stage.step === 4 ? " prf-step-finished" : ""}`}>
        {stage.step < 4 && <span className="prf-step-label">ขั้นต่อไป:</span>} {stage.next}
      </div>
      <div className="prf-step-flags">
        {mine && stage.step < 4 && <span className="prf-flag prf-flag-mine">งานของเรา</span>}
        {stage.flags.overdue && <span className="prf-flag prf-flag-overdue">เลยกำหนดรับ</span>}
        {stage.flags.reschedule && <span className="prf-flag prf-flag-reschedule">ต้องเลื่อนนัด</span>}
        {stage.flags.dueSoon && !stage.flags.overdue && <span className="prf-flag prf-flag-soon">ใกล้วันนัด</span>}
      </div>
    </div>
  );
}

// แบ่งหน้าตารางรายการเติมเลือด
export function RefillPagination({ page, totalItems, pageSize, onPageChange, onPageSizeChange }) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  return (
    <div className="prf-pager">
      <span className="prf-pager-info">
        แสดง {start}–{end} จาก {totalItems} รายการ
      </span>
      <label className="prf-pager-size">
        แถวต่อหน้า
        <select value={pageSize} onChange={(e) => onPageSizeChange(Number(e.target.value))}>
          {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className="prf-pager-nav">
        <button type="button" onClick={() => onPageChange(1)} disabled={page <= 1} aria-label="หน้าแรก">«</button>
        <button type="button" onClick={() => onPageChange(page - 1)} disabled={page <= 1}>‹ ก่อนหน้า</button>
        <span>หน้า {page} / {totalPages}</span>
        <button type="button" onClick={() => onPageChange(page + 1)} disabled={page >= totalPages}>ถัดไป ›</button>
        <button type="button" onClick={() => onPageChange(totalPages)} disabled={page >= totalPages} aria-label="หน้าสุดท้าย">»</button>
      </div>
    </div>
  );
}
