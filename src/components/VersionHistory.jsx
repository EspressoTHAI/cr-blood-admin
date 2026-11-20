import React, { useMemo, useState } from "react";
import { CHANGELOG, APP_VERSION } from "../data/changelog";

const TYPE_META = {
  new: { label: "เพิ่มใหม่", color: "#15803d", bg: "#dcfce7" },
  fix: { label: "แก้ไข", color: "#b91c1c", bg: "#fee2e2" },
  improve: { label: "ปรับปรุง", color: "#1d4ed8", bg: "#dbeafe" },
  remove: { label: "นำออก", color: "#475569", bg: "#e2e8f0" },
};

function normalizeItem(item) {
  if (item && typeof item === "object") {
    return { type: TYPE_META[item.type] ? item.type : "improve", text: String(item.text || "") };
  }
  const text = String(item || "").trim();
  let type = "improve";
  if (/^เพิ่ม/.test(text)) type = "new";
  else if (/^แก้/.test(text)) type = "fix";
  else if (/^(ลบ|ยกเลิก|นำออก)/.test(text)) type = "remove";
  return { type, text };
}

function dateText(entry, suffix = "") {
  if (!entry.date) return "";
  return `${entry.date}${entry.time ? ` - ${entry.time}${suffix}` : ""}`;
}

function headerLine(entry) {
  const d = dateText(entry);
  return `===== ${entry.version} UPDATE${d ? ` ${d}` : ""} =====`;
}

function entryToText(entry) {
  const lines = [headerLine(entry)];
  (entry.sections || []).forEach((section) => {
    lines.push(section.title);
    (section.items || []).forEach((item) => lines.push(`- ${normalizeItem(item).text}`));
  });
  return lines.join("\n");
}

function VersionHistory({ showToast, onBack }) {
  const [keyword, setKeyword] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [expanded, setExpanded] = useState(() => new Set(CHANGELOG.slice(0, 1).map((e) => e.version)));

  const sectionNames = useMemo(() => {
    const names = new Set();
    CHANGELOG.forEach((e) => (e.sections || []).forEach((s) => names.add(s.title)));
    return [...names];
  }, []);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return CHANGELOG.map((entry) => {
      const sections = (entry.sections || [])
        .filter((s) => !sectionFilter || s.title === sectionFilter)
        .map((s) => ({
          ...s,
          items: (s.items || []).map(normalizeItem).filter((it) =>
            !kw || it.text.toLowerCase().includes(kw) || s.title.toLowerCase().includes(kw) || entry.version.includes(kw)
          ),
        }))
        .filter((s) => s.items.length > 0);
      return { ...entry, sections };
    }).filter((entry) => entry.sections.length > 0);
  }, [keyword, sectionFilter]);

  const isFiltering = Boolean(keyword.trim() || sectionFilter);

  const toggle = (version) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(version) ? next.delete(version) : next.add(version);
      return next;
    });
  };

  const copyEntry = async (entry) => {
    const original = CHANGELOG.find((e) => e.version === entry.version) || entry;
    try {
      await navigator.clipboard.writeText(entryToText(original));
      showToast?.(`คัดลอกข้อความเวอร์ชัน ${entry.version} แล้ว`, "success");
    } catch {
      showToast?.("ไม่สามารถคัดลอกได้", "error");
    }
  };

  return (
    <div className="vh-root">
      <div className="vh-heading">
        <div>
          <h2>ข้อมูลเวอร์ชัน <span className="vh-current">ปัจจุบัน {APP_VERSION}</span></h2>
          <p>ประวัติการแก้ไขและเพิ่มเติมของระบบในแต่ละเวอร์ชัน</p>
        </div>
        {onBack && (
          <button type="button" className="vh-back" onClick={onBack}>← กลับหน้า Dashboard</button>
        )}
      </div>

      <div className="vh-filters">
        <input
          type="search"
          placeholder="ค้นหารายการ / เวอร์ชัน..."
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <select value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)}>
          <option value="">ทุกระบบ</option>
          {sectionNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>

      {filtered.length === 0 && <div className="vh-empty">ไม่พบรายการที่ค้นหา</div>}

      {filtered.map((entry, index) => {
        const open = isFiltering || expanded.has(entry.version);
        const count = entry.sections.reduce((n, s) => n + s.items.length, 0);
        return (
          <section key={entry.version} className={`vh-card${index === 0 && !isFiltering ? " vh-latest" : ""}`}>
            <div className="vh-card-head">
              <button type="button" className="vh-toggle" onClick={() => toggle(entry.version)} aria-expanded={open}>
                <span className="vh-chevron">{open ? "▾" : "▸"}</span>
                <span className="vh-version">{entry.version}</span>
                {entry.version === APP_VERSION && <span className="vh-tag-latest">ล่าสุด</span>}
                <span className="vh-date">UPDATE{entry.date ? ` ${dateText(entry, " น.")}` : ""}</span>
                <span className="vh-count">{count} รายการ</span>
              </button>
              <button type="button" className="vh-copy" onClick={() => copyEntry(entry)} title="คัดลอกเป็นข้อความสำหรับประกาศ">
                คัดลอก
              </button>
            </div>

            {open && (
              <div className="vh-body">
                {entry.sections.map((section) => (
                  <div key={section.title} className="vh-section">
                    <div className="vh-section-title">{section.title}</div>
                    <ul>
                      {section.items.map((item, i) => (
                        <li key={i}>
                          <span className="vh-type" style={{ color: TYPE_META[item.type].color, background: TYPE_META[item.type].bg }}>
                            {TYPE_META[item.type].label}
                          </span>
                          <span>{item.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}

      <style>{`
        .vh-root { padding: 20px; width: 100%; max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere; }
        .vh-root * { box-sizing: border-box; }
        .vh-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
        .vh-back { padding: 7px 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #334155; font: inherit; font-size: 13px; cursor: pointer; }
        .vh-heading h2 { margin: 0; color: #1e293b; font-size: 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .vh-heading p { margin: 6px 0 0; color: #64748b; font-size: 13px; }
        .vh-current { font-size: 13px; font-weight: 600; color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 999px; padding: 2px 10px; }
        .vh-filters { display: flex; gap: 10px; flex-wrap: wrap; margin: 16px 0; }
        .vh-filters input, .vh-filters select { min-height: 38px; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #1e293b; font: inherit; font-size: 14px; }
        .vh-filters input { flex: 1; min-width: 200px; }
        .vh-empty { padding: 30px; text-align: center; color: #64748b; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 10px; }
        .vh-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 12px; box-shadow: 0 2px 6px rgba(15,23,42,0.04); overflow: hidden; }
        .vh-latest { border: 2px solid #2563eb; }
        .vh-card-head { display: flex; align-items: center; gap: 8px; padding: 4px 8px 4px 0; }
        .vh-toggle { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 14px; background: none; border: 0; cursor: pointer; text-align: left; font: inherit; color: #1e293b; min-width: 0; }
        .vh-chevron { color: #64748b; width: 12px; }
        .vh-version { font-weight: 700; font-size: 16px; }
        .vh-tag-latest { font-size: 11px; font-weight: 700; color: #fff; background: #2563eb; border-radius: 999px; padding: 2px 8px; }
        .vh-date { color: #475569; font-size: 13px; }
        .vh-count { margin-left: auto; color: #94a3b8; font-size: 12px; }
        .vh-copy { flex-shrink: 0; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 7px; background: #fff; color: #334155; font: inherit; font-size: 12px; cursor: pointer; }
        .vh-copy:hover { background: #f1f5f9; }
        .vh-body { padding: 0 16px 14px 36px; border-top: 1px solid #f1f5f9; }
        .vh-section { margin-top: 12px; }
        .vh-section-title { font-weight: 700; color: #0f172a; font-size: 14px; margin-bottom: 6px; }
        .vh-section ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; }
        .vh-section li { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; color: #334155; line-height: 1.5; }
        .vh-type { flex-shrink: 0; font-size: 11px; font-weight: 700; border-radius: 6px; padding: 2px 7px; margin-top: 1px; min-width: 58px; text-align: center; }
        @media (max-width: 600px) {
          .vh-root { padding: 12px; }
          .vh-body { padding: 0 12px 12px 14px; }
          .vh-count { margin-left: 0; width: 100%; padding-left: 20px; }
          .vh-section li { flex-direction: column; gap: 3px; }
        }
      `}</style>
    </div>
  );
}

export default VersionHistory;
