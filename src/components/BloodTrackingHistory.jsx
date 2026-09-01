import { useState, useEffect } from 'react';

function BloodTrackingHistory({ apiBaseUrl, showToast, refreshTrigger }) {
  const [historyData, setHistoryData] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = () => {
    fetch(`${apiBaseUrl}/api/bloodbank/requests/history`)
      .then(res => res.json())
      .then(data => {
        setHistoryData(data);
        setLoading(false);
      })
      .catch(err => {
        showToast(`❌ โหลดประวัติโลจิสติกส์ล้มเหลว: ${err.message}`);
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchHistory();
  }, [apiBaseUrl, refreshTrigger]);

  return (
    <div className="tracking-section" style={{ marginTop: '40px' }}>
      <div className="section-header-modern">
        <h3>📦 บันทึกประวัติโลจิสติกส์และการกระจายถุงโลหิตเครือข่ายจังหวัด (ย้อนหลัง)</h3>
      </div>

      <div className="table-responsive-modern">
        <table className="table-modern history">
          <thead>
            <tr>
              <th>รหัสใบเบิก</th>
              <th>ชื่อผู้ป่วย / Ward</th>
              <th>หมู่เลือด</th>
              <th>จำนวน</th>
              <th>สถานะคลัง</th>
              <th>รายการเลขบาร์โค้ดถุงเลือดที่จัดส่ง (Barcode Issued)</th>
            </tr>
          </thead>
          <tbody>
            {historyData.length === 0 ? (
              <tr>
                <td colSpan="6" className="text-center-empty">ไม่พบประวัติบันทึกการจัดส่งโลหิตย้อนหลัง</td>
              </tr>
            ) : (
              historyData.map(item => (
                <tr key={item.requestId}>
                  <td>#{item.requestId}</td>
                  <td>
                    <div className="patient-info">
                      <strong>{item.patientName}</strong>
                      <small className="text-muted d-block">{item.diagnosis}</small>
                    </div>
                  </td>
                  <td><span className="blood-group-circle">{item.bloodType}</span></td>
                  <td>{item.amount} ยูนิต</td>
                  <td>
                    <span className={`status-pill ${item.status.toLowerCase()}`}>
                      {item.status === 'Approved' ? '✅ จ่ายโลหิตแล้ว' : item.status}
                    </span>
                  </td>
                  <td>
                    <div className="bag-tags-container">
                      {item.issuedBags && item.issuedBags.length > 0 ? (
                        item.issuedBags.map((bag, idx) => (
                          <span key={idx} className="issued-bag-serial">
                            🩸 {bag}
                          </span>
                        ))
                      ) : (
                        <span className="text-danger-light">⚠️ ไม่มีข้อมูลการผูกเลขถุง (เคสยกเลิก/ปฏิเสธ)</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default BloodTrackingHistory;