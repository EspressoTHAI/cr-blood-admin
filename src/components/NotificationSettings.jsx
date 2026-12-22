import { useState } from 'react';

function NotificationSettings({ user, apiBaseUrl, showToast }) {
    const [token, setToken] = useState(() => (user ? (user.oneplatformToken || user.oneplatform_token || "") : ""));
    const [isAlertOn, setIsAlertOn] = useState(() => (user ? (user.isReceiveAlert ?? user.is_receive_alert ?? true) : true));
    const [isLoading, setIsLoading] = useState(false);

    // ดึงค่าเริ่มต้นจาก Context หรือ Props ของ user (ถ้าระบบมีเก็บไว้ใน State แล้ว)
    // เมื่อ user เปลี่ยน ปรับค่าระหว่าง render (แทน setState ใน useEffect)
    const [prevUser, setPrevUser] = useState(user);
    if (user !== prevUser) {
        setPrevUser(user);
        if (user) {
            setToken(user.oneplatformToken || user.oneplatform_token || "");
            setIsAlertOn(user.isReceiveAlert ?? user.is_receive_alert ?? true);
        }
    }

    const handleSave = async () => {
        setIsLoading(true);
        try {
            const response = await fetch(`${apiBaseUrl}/api/User/notification-settings/${user.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    OneplatformToken: token.trim(),
                    IsReceiveAlert: isAlertOn
                })
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.message || "เกิดข้อผิดพลาดในการบันทึก");
            }

            showToast("✅ บันทึกการตั้งค่าการแจ้งเตือนสำเร็จ");
        } catch (error) {
            showToast(`❌ ${error.message}`);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="notification-settings-responsive" style={{ background: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #cbd5e1', marginBottom: '20px' }}>
            <h3 style={{ margin: '0 0 15px 0', fontSize: '15px', color: '#0f172a' }}>
                ⚙️ ตั้งค่าการแจ้งเตือนส่วนตัว (Oneplatform)
            </h3>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                <div>
                    <label style={{ display: 'block', fontSize: '12px', marginBottom: '6px', color: '#475569', fontWeight: 'bold' }}>
                        Oneplatform Token ส่วนตัว
                    </label>
                    <input 
                        type="text" 
                        placeholder="วาง Token ของคุณที่นี่..." 
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                    />
                    <p style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', marginBottom: '0' }}>
                        * ปล่อยว่างไว้หากไม่ต้องการรับการแจ้งเตือนผ่านช่องทางนี้
                    </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input 
                        type="checkbox" 
                        id="toggleAlert"
                        checked={isAlertOn}
                        onChange={(e) => setIsAlertOn(e.target.checked)}
                        style={{ width: '16px', height: '16px', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <label htmlFor="toggleAlert" style={{ fontSize: '13px', color: '#0f172a', cursor: 'pointer', fontWeight: '500' }}>
                        เปิดรับการแจ้งเตือน (ควรปิดเมื่อออกเวร/ไม่ได้ปฏิบัติงาน)
                    </label>
                </div>

                <button 
                    onClick={handleSave} 
                    disabled={isLoading}
                    style={{ background: '#2563eb', color: 'white', padding: '10px', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', width: 'fit-content' }}
                >
                    {isLoading ? "กำลังบันทึก..." : "💾 บันทึกการตั้งค่า"}
                </button>
            </div>
            <style>{`
                .notification-settings-responsive,
                .notification-settings-responsive * {
                    box-sizing: border-box;
                }
                .notification-settings-responsive {
                    width: 100%;
                    max-width: 100%;
                    min-width: 0;
                    overflow-wrap: anywhere;
                }
                .notification-settings-responsive input[type="text"] {
                    display: block;
                    width: 100%;
                    max-width: 100%;
                    min-width: 0;
                }
                .notification-settings-responsive h3 {
                    line-height: 1.5;
                    overflow-wrap: anywhere;
                }
                .notification-settings-responsive button {
                    max-width: 100%;
                    white-space: normal;
                    overflow-wrap: anywhere;
                }
                @media (max-width: 600px) {
                    .notification-settings-responsive {
                        padding: 14px !important;
                        border-radius: 10px !important;
                        margin-bottom: 14px !important;
                    }
                    .notification-settings-responsive h3 {
                        font-size: 14px !important;
                        margin-bottom: 12px !important;
                    }
                    .notification-settings-responsive input[type="text"] {
                        font-size: 16px;
                    }
                    .notification-settings-responsive input[type="checkbox"] {
                        width: 18px !important;
                        height: 18px !important;
                    }
                    .notification-settings-responsive label[for="toggleAlert"] {
                        line-height: 1.5;
                    }
                    .notification-settings-responsive button {
                        width: 100% !important;
                        min-height: 42px;
                    }
                }
            `}</style>
        </div>
    );
}

export default NotificationSettings;
