import { useEffect, useRef } from "react";
import "./PinPad.css";

/**
 * ช่องกรอก PIN 6 หลัก + ปุ่มตัวเลข (ใช้ในขั้นที่ 2 ของหน้าเข้าสู่ระบบ)
 * รองรับทั้งพิมพ์จากคีย์บอร์ดและกดปุ่มบนหน้าจอ
 */
function PinPad({ value, onChange, onComplete, disabled = false, length = 6 }) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (!disabled) inputRef.current?.focus();
  }, [disabled]);

  const update = (next) => {
    const clean = next.replace(/\D/g, "").slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
  };

  const press = (digit) => {
    if (disabled || value.length >= length) return;
    update(value + digit);
  };

  const backspace = () => {
    if (disabled) return;
    onChange(value.slice(0, -1));
  };

  const clear = () => {
    if (disabled) return;
    onChange("");
  };

  return (
    <div className="crhrbu-pinpad">
      <div
        className="crhrbu-pinpad-dots"
        onClick={() => inputRef.current?.focus()}
        aria-hidden="true"
      >
        {Array.from({ length }).map((_, i) => (
          <span
            key={i}
            className={`crhrbu-pinpad-dot${i < value.length ? " is-filled" : ""}`}
          />
        ))}
      </div>

      <input
        ref={inputRef}
        className="crhrbu-pinpad-hidden-input"
        type="password"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label="PIN 6 หลัก"
        maxLength={length}
        value={value}
        disabled={disabled}
        onChange={(e) => update(e.target.value)}
      />

      <div className="crhrbu-pinpad-grid">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button
            key={d}
            type="button"
            className="crhrbu-pinpad-key"
            onClick={() => press(d)}
            disabled={disabled}
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          className="crhrbu-pinpad-key is-action"
          onClick={clear}
          disabled={disabled}
        >
          ล้าง
        </button>
        <button
          type="button"
          className="crhrbu-pinpad-key"
          onClick={() => press("0")}
          disabled={disabled}
        >
          0
        </button>
        <button
          type="button"
          className="crhrbu-pinpad-key is-action"
          onClick={backspace}
          disabled={disabled}
          aria-label="ลบตัวเลขล่าสุด"
        >
          ⌫
        </button>
      </div>
    </div>
  );
}

export default PinPad;
