import React, { useState, useEffect } from 'react';
import axios from 'axios'; // หรือใช้ fetch ตามที่คุณถนัด
import Icon from "../components/Icon";

const UpdateStockForm = () => {
    // สมมติว่าเราดึง hospitalId มาจาก Token หรือ Context ของผู้ใช้งานที่ล็อกอิน
    const hospitalId = 1; 
    
    // สร้าง State สำหรับเก็บค่าตัวเลขที่กรอก
    const [stockData, setStockData] = useState({
        PRC: { O: 0, A: 0, B: 0, AB: 0 },
        FFP: { O: 0, A: 0, B: 0, AB: 0 }
    });

    // ฟังก์ชันจัดการเมื่อมีการพิมพ์ตัวเลขลงในช่อง Input
    const handleInputChange = (product, bloodGroup, value) => {
        const numValue = parseInt(value) || 0; // ป้องกันการพิมพ์ตัวอักษร
        setStockData(prevState => ({
            ...prevState,
            [product]: {
                ...prevState[product],
                [bloodGroup]: numValue
            }
        }));
    };

    // ฟังก์ชันเมื่อกดปุ่มบันทึก
    const handleSubmit = async (e) => {
        e.preventDefault();
        
        // แปลงข้อมูลจาก Object ให้เป็น Array เพื่อส่งเข้า API ให้จัดการง่ายขึ้น
        const payload = [];
        Object.keys(stockData).forEach(product => {
            Object.keys(stockData[product]).forEach(bloodGroup => {
                payload.push({
                    hospitalId: hospitalId,
                    productType: product,
                    bloodGroup: bloodGroup,
                    quantity: stockData[product][bloodGroup]
                });
            });
        });

        try {
            // ยิง API ไปที่ Backend C# ของเรา
            const response = await axios.post('/api/BloodStock/update-quantities', payload);
            if (response.data.status === 'success') {
                alert('อัปเดตคลังเลือดสำเร็จเรียบร้อยครับ!');
                // อาจจะ Redirect กลับไปหน้า Dashboard หรือโหลดข้อมูลใหม่
            }
        } catch (error) {
            console.error('Error updating stock:', error);
            alert('เกิดข้อผิดพลาดในการบันทึกข้อมูล');
        }
    };

    return (
        <div className="container mx-auto p-4 update-stock-form-responsive">
            <h2 className="text-2xl font-bold mb-4">อัปเดตปริมาณโลหิตคงคลัง (ระบุจำนวนถุง)</h2>
            <form onSubmit={handleSubmit} className="space-y-6">
                
                {/* Section สำหรับ PRC */}
                <div className="bg-white p-4 rounded-lg shadow border border-red-200">
                    <h3
                        className="text-xl font-semibold text-red-600 mb-3"
                        style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                    >
                        <Icon name="bloodDrop" size={20} />
                        <span>PRC</span>
                    </h3>
                    <div className="grid grid-cols-4 gap-4">
                        {['O', 'A', 'B', 'AB'].map(group => (
                            <div key={`PRC-${group}`} className="text-center">
                                <label className="block text-gray-700 font-bold mb-2">Group {group}</label>
                                <input 
                                    type="number" 
                                    min="0"
                                    className="w-full border rounded p-2 text-center text-lg focus:outline-none focus:ring-2 focus:ring-red-400"
                                    value={stockData.PRC[group] === 0 ? '' : stockData.PRC[group]} 
                                    placeholder="0"
                                    onChange={(e) => handleInputChange('PRC', group, e.target.value)}
                                />
                            </div>
                        ))}
                    </div>
                </div>

                {/* Section สำหรับ FFP */}
                <div className="bg-white p-4 rounded-lg shadow border border-red-200">
                    <h3
                        className="text-xl font-semibold text-red-600 mb-3"
                        style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                    >
                        <Icon name="bloodDrop" size={20} />
                        <span>FFP</span>
                    </h3>
                    <div className="grid grid-cols-4 gap-4">
                        {['O', 'A', 'B', 'AB'].map(group => (
                            <div key={`FFP-${group}`} className="text-center">
                                <label className="block text-gray-700 font-bold mb-2">Group {group}</label>
                                <input 
                                    type="number" 
                                    min="0"
                                    className="w-full border rounded p-2 text-center text-lg focus:outline-none focus:ring-2 focus:ring-red-400"
                                    value={stockData.FFP[group] === 0 ? '' : stockData.FFP[group]} 
                                    placeholder="0"
                                    onChange={(e) => handleInputChange('FFP', group, e.target.value)}
                                />
                            </div>
                        ))}
                    </div>
                </div>

                <div className="text-center mt-6">
                    <button 
                        type="submit" 
                        className="bg-red-600 text-white font-bold py-3 px-8 rounded-lg hover:bg-red-700 transition"
                    >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
                            <Icon name="save" size={17} />
                            <span>บันทึกอัปเดตยอดคลัง</span>
                        </span>
                    </button>
                </div>
            </form>
            <style>{`
                .update-stock-form-responsive,
                .update-stock-form-responsive * {
                    box-sizing: border-box;
                }
                .update-stock-form-responsive {
                    width: 100%;
                    max-width: 100%;
                    min-width: 0;
                }
                .update-stock-form-responsive h2 {
                    overflow-wrap: anywhere;
                    line-height: 1.4;
                }
                .update-stock-form-responsive form > div.bg-white {
                    min-width: 0;
                }
                .update-stock-form-responsive input[type="number"] {
                    min-width: 0;
                    min-height: 42px;
                }
                .update-stock-form-responsive button[type="submit"] {
                    max-width: 100%;
                    min-height: 44px;
                    white-space: normal;
                }
                @media (max-width: 640px) {
                    .update-stock-form-responsive {
                        padding: 0.75rem;
                    }
                    .update-stock-form-responsive h2 {
                        font-size: 1.25rem;
                        margin-bottom: 1rem;
                    }
                    .update-stock-form-responsive form {
                        gap: 1rem;
                    }
                    .update-stock-form-responsive form > div.bg-white {
                        padding: 0.875rem;
                    }
                    .update-stock-form-responsive .grid.grid-cols-4 {
                        grid-template-columns: repeat(2, minmax(0, 1fr));
                        gap: 0.75rem;
                    }
                    .update-stock-form-responsive label {
                        margin-bottom: 0.375rem;
                        font-size: 0.875rem;
                    }
                    .update-stock-form-responsive input[type="number"] {
                        padding: 0.5rem;
                        font-size: 1rem;
                    }
                    .update-stock-form-responsive button[type="submit"] {
                        width: 100%;
                        padding: 0.75rem 1rem;
                    }
                }
                @media (max-width: 360px) {
                    .update-stock-form-responsive {
                        padding: 0.5rem;
                    }
                    .update-stock-form-responsive form > div.bg-white {
                        padding: 0.625rem;
                    }
                    .update-stock-form-responsive .grid.grid-cols-4 {
                        gap: 0.5rem;
                    }
                }
            `}</style>
        </div>
    );
};

export default UpdateStockForm;