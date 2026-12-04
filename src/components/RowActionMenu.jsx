import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./RowActionMenu.css";

// เมนู "⋯" สำหรับปุ่มรองในช่องการดำเนินการของตาราง
// - เมนูลอยด้วย position: fixed ผ่าน portal จึงไม่ถูกขอบตาราง/overflow ตัด
// - รายการ danger (ทำแล้วย้อนไม่ได้) แยกไว้ล่างสุดและเป็นสีแดง
// - ปิดเมื่อคลิกนอกเมนู กด Esc เลื่อนหน้าจอ หรือย่อ/ขยายหน้าต่าง
// items: [{ key, label, onClick, danger?, title? }]
const MENU_WIDTH = 210;

export default function RowActionMenu({ items = [], size = "md", label = "เพิ่มเติม" }) {
  const [position, setPosition] = useState(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const open = position !== null;

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPosition(null);
    const onPointerDown = (event) => {
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      close();
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    menuRef.current?.querySelector("button:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  if (!items.length) return null;

  const normalItems = items.filter((item) => !item.danger);
  const dangerItems = items.filter((item) => item.danger);

  const toggle = () => {
    if (open) {
      setPosition(null);
      return;
    }
    const rect = buttonRef.current.getBoundingClientRect();
    const estimatedHeight = items.length * 36 + (dangerItems.length && normalItems.length ? 9 : 0) + 12;
    const openUp = rect.bottom + estimatedHeight > window.innerHeight - 8 && rect.top > estimatedHeight;
    const left = Math.min(Math.max(8, rect.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8);
    setPosition(openUp ? { left, bottom: window.innerHeight - rect.top + 4 } : { left, top: rect.bottom + 4 });
  };

  const choose = (item) => {
    setPosition(null);
    item.onClick();
  };

  const renderItem = (item) => (
    <button
      key={item.key}
      type="button"
      role="menuitem"
      className={`ram-item${item.danger ? " ram-item-danger" : ""}`}
      onClick={() => choose(item)}
      title={item.title}
    >
      {item.label}
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ram-trigger ram-trigger-${size}${open ? " ram-trigger-open" : ""}`}
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        ⋯
      </button>
      {open &&
        createPortal(
          <div ref={menuRef} className="ram-menu" role="menu" style={{ ...position, width: MENU_WIDTH }}>
            {normalItems.map(renderItem)}
            {normalItems.length > 0 && dangerItems.length > 0 && <div className="ram-divider" role="separator" />}
            {dangerItems.map(renderItem)}
          </div>,
          document.body,
        )}
    </>
  );
}
