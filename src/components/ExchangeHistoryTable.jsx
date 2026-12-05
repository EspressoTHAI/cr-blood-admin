import "./ExchangeHistoryTable.css";

// ตารางประวัติการจับคู่แลกเปลี่ยนโลหิต (แสดงผลอย่างเดียว)
// - rows: รายการที่ผ่านตัวกรองแล้ว / allRows: ทั้งหมด (ใช้หาคู่ถุงแลกกลับ)
// - รายการส่งกลับเก็บ "แลกกลับประกาศ #id" ในหมายเหตุ

const returnOf = (note) => {
  const m = String(note || "").match(/แลกกลับประกาศ #(\d+)/);
  return m ? Number(m[1]) : null;
};
const productOf = (note) => {
  const m = String(note || "").match(/^\s*\[([^\]]+)\]/);
  return m ? m[1].trim().toUpperCase() : "";
};
const expiryOf = (note) => {
  const m = String(note || "").match(/Exp:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
  if (!m) return "";
  let year = Number(m[3]);
  if (year > 2400) year -= 543;
  return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${year + 543}`;
};
const formatDate = (value) => {
  if (!value) return { date: "-", time: "" };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { date: "-", time: "" };
  return {
    date: d.toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }),
  };
};

const STATUS = {
  MATCHED: { label: "รอรับเข้าคลัง", className: "eht-status-matched" },
  COMPLETED: { label: "รับเข้าคลังแล้ว", className: "eht-status-completed" },
};

export default function ExchangeHistoryTable({ rows, allRows, getHospitalName, currentHospitalId }) {
  const list = Array.isArray(rows) ? rows : [];
  const returnByPostId = (Array.isArray(allRows) ? allRows : []).reduce((acc, item) => {
    const originalId = returnOf(item.note);
    if (originalId) acc[originalId] = item;
    return acc;
  }, {});
  const isMine = (hospitalId) => currentHospitalId && String(hospitalId) === String(currentHospitalId);
  const hospitalCell = (hospitalId) => (
    <span className={isMine(hospitalId) ? "eht-hosp eht-hosp-mine" : "eht-hosp"}>
      {getHospitalName(hospitalId) || "-"}
      {isMine(hospitalId) && <small>เรา</small>}
    </span>
  );

  if (list.length === 0) {
    return <div className="eht-empty">ไม่พบประวัติการจับคู่แลกเปลี่ยนโลหิตตามเงื่อนไขที่เลือก</div>;
  }

  const completed = list.filter((r) => String(r.status).toUpperCase() === "COMPLETED").length;

  return (
    <div className="eht-root">
      <div className="eht-summary">
        <span>ทั้งหมด <b>{list.length}</b> รายการ</span>
        <span className="eht-dot eht-dot-matched" /> รอรับเข้าคลัง <b>{list.length - completed}</b>
        <span className="eht-dot eht-dot-completed" /> รับเข้าคลังแล้ว <b>{completed}</b>
      </div>
      <div className="eht-scroll">
        <table className="eht-table">
          <thead>
            <tr>
              <th>ถุงเลือด</th>
              <th className="eht-center">หมู่</th>
              <th>จาก</th>
              <th aria-hidden="true" />
              <th>ถึง</th>
              <th>วันที่จับคู่</th>
              <th className="eht-center">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {list.map((item, idx) => {
              const originalId = returnOf(item.note);
              const pair = returnByPostId[item.id];
              const product = productOf(item.note);
              const expiry = expiryOf(item.note);
              const { date, time } = formatDate(item.matchedAt);
              const status = STATUS[String(item.status).toUpperCase()] || { label: item.status || "-", className: "" };
              return (
                <tr key={item.id || idx} className={originalId ? "eht-row-return" : undefined}>
                  <td>
                    <div className="eht-bag">
                      {originalId && <span className="eht-return-arrow" aria-hidden="true">↳</span>}
                      <span className="eht-bag-no">{item.bagNumber}</span>
                      {product && <span className="eht-chip">{product}</span>}
                    </div>
                    <div className="eht-sub">
                      {expiry && <span>หมดอายุ {expiry}</span>}
                      {originalId ? (
                        <span className="eht-pair">ถุงแลกกลับของรายการ #{originalId}</span>
                      ) : pair ? (
                        <span className="eht-pair">แลกกับถุง {pair.bagNumber}</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="eht-center"><span className="eht-group">{item.bloodType || "-"}</span></td>
                  <td>{hospitalCell(item.sourceHospitalId)}</td>
                  <td className="eht-arrow" aria-hidden="true">→</td>
                  <td>{hospitalCell(item.targetHospitalId)}</td>
                  <td>
                    <div className="eht-date">{date}</div>
                    {time && <div className="eht-sub">{time} น.</div>}
                  </td>
                  <td className="eht-center"><span className={`eht-status ${status.className}`}>{status.label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
