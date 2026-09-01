import { useState, useEffect } from 'react';

function PendingRequestQueue({ apiBaseUrl, showToast, refreshTrigger }) {
  const [pendingRequests, setPendingRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${apiBaseUrl}/api/bloodbank/requests/pending`)
      .then(res => res.json())
      .then(data => {
        setPendingRequests(data);
        setLoading(false);
      })
      .catch(err => {
        showToast(`❌ ไม่สามารถโหลดคิวคำขอได้: ${err.message}`);
        setLoading(false);
      });
  }, [apiBaseUrl, refreshTrigger]);

  if (loading) return <div className="loading-text">กำลังโหลดคิวคำขอส่วนประกอบโลหิต...</div>;

  return (
    <div className="tracking-section">
      <div className="section-header-modern">
        <h3 className="text-danger">🔴 คิวใบคำขอสนับสนุนโลหิตและผลทางคลินิกประจำวัน (รออนุมัติ)</h3>
      </div>

      <div className="table-responsive-modern">
        <table className="table-modern">
          <thead>
            <tr>
              <th>ID</th>
              <th>ชื่อ-นามสกุลผู้ป่วย</th>
              <th>คำวินิจฉัย (Diagnosis)</th>
              <th>ผลแล็บ (Hb / Hct)</th>
              <th>หมู่เลือด</th>
              <th>จำนวนเบิก</th>
              <th>ความเร่งด่วน</th>
            </tr>
          </thead>
          <tbody>
            {pendingRequests.length === 0 ? (
              <tr>
                <td colSpan="7" className="text-center-empty">🎉 ขณะนี้ไม่มีคิวใบขอเบิกโลหิตค้างในระบบ</td>
              </tr>
            ) : (
              pendingRequests.map(req => (
                <tr key={req.id} className={req.urgency === 'Emergency' ? 'row-emergency-highlight' : ''}>
                  <td><strong>#{req.id}</strong></td>
                  <td>{req.patientName}</td>
                  <td><span className="badge-clinical-dx">{req.diagnosis}</span></td>
                  <td>
                    <div className="clinical-lab-values">
                      <span>Hb: <strong>{req.hbLevel}</strong> g/dL</span> | 
                      <span> Hct: <strong>{req.hctLevel}</strong>%</span>
                    </div>
                  </td>
                  <td><span className="blood-group-circle">{req.bloodType}</span></td>
                  <td><span className="amount-text">{req.amount} Unit</span></td>
                  <td>
                    <span className={`urgency-tag ${req.urgency === 'Emergency' ? 'critical' : 'normal'}`}>
                      {req.urgency === 'Emergency' ? '🚨 ด่วนวิกฤต' : 'ปกติ'}
                    </span>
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

export default PendingRequestQueue;