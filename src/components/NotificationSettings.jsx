import React, { useState, useEffect } from 'react';

function NotificationSettings({ user, apiBaseUrl, showToast }) {
    const [token, setToken] = useState("");
    const [isAlertOn, setIsAlertOn] = useState(true);
    const [isLoading, setIsLoading] = useState(false);

    // ดึงค่าเริ่มต้นจาก Context หรือ Props ของ user (ถ้าระบบมีเก็บไว้ใน State แล้ว)
    useEffect(() => {
        if (user) {
            setToken(user.oneplatformToken || user.oneplatform_token || "");
            setIsAlertOn(user.isReceiveAlert ?? user.is_receive_alert ?? true);
        }
    }, [user]);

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
        <div style={{ background: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #cbd5e1', marginBottom: '20px' }}>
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
                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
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
        </div>
    );
}

export default NotificationSettings;