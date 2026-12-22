import { useState, useEffect, useEffectEvent } from 'react';

function BloodTrackingHistory({ apiBaseUrl, showToast, refreshTrigger }) {
  const [historyData, setHistoryData] = useState([]);

  const fetchHistory = () => {
    fetch(`${apiBaseUrl}/api/bloodbank/requests/history`)
      .then(res => res.json())
      .then(data => {
        setHistoryData(data);
      })
      .catch(err => {
        showToast(`❌ โหลดประวัติโลจิสติกส์ล้มเหลว: ${err.message}`);
      });
  };

  // useEffectEvent: โหลดใหม่เฉพาะเมื่อ apiBaseUrl / refreshTrigger เปลี่ยน (เหมือนเดิม)
  const onFetchHistory = useEffectEvent(() => {
    fetchHistory();
  });

  useEffect(() => {
    onFetchHistory();
  }, [apiBaseUrl, refreshTrigger]);

  return (
    <div className="tracking-section blood-tracking-history-responsive" style={{ marginTop: '40px' }}>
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

      <style>{`
        .blood-tracking-history-responsive,
        .blood-tracking-history-responsive * {
          box-sizing: border-box;
        }

        .blood-tracking-history-responsive {
          width: 100%;
          max-width: 100%;
          min-width: 0;
        }

        .blood-tracking-history-responsive .section-header-modern {
          max-width: 100%;
          overflow-wrap: anywhere;
        }

        .blood-tracking-history-responsive .section-header-modern h3 {
          line-height: 1.5;
          overflow-wrap: anywhere;
        }

        .blood-tracking-history-responsive .table-responsive-modern {
          display: block;
          width: 100%;
          max-width: 100%;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
        }

        .blood-tracking-history-responsive table {
          width: 100%;
          max-width: 100%;
        }

        .blood-tracking-history-responsive .bag-tags-container {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          min-width: 0;
          overflow-wrap: anywhere;
        }

        .blood-tracking-history-responsive .issued-bag-serial {
          max-width: 100%;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        @media (max-width: 900px) {
          .blood-tracking-history-responsive {
            margin-top: 24px !important;
          }

          .blood-tracking-history-responsive .section-header-modern h3 {
            font-size: clamp(15px, 2.2vw, 18px);
          }

          .blood-tracking-history-responsive .table-responsive-modern table {
            min-width: 760px;
          }
        }

        @media (max-width: 600px) {
          .blood-tracking-history-responsive {
            margin-top: 20px !important;
          }

          .blood-tracking-history-responsive .section-header-modern {
            padding: 12px;
          }

          .blood-tracking-history-responsive .section-header-modern h3 {
            font-size: 15px;
            line-height: 1.45;
          }

          .blood-tracking-history-responsive .table-responsive-modern table {
            min-width: 680px;
          }

          .blood-tracking-history-responsive .table-responsive-modern th,
          .blood-tracking-history-responsive .table-responsive-modern td {
            padding: 8px;
            font-size: 12px;
          }

          .blood-tracking-history-responsive .bag-tags-container {
            gap: 4px;
          }
        }
      `}</style>
    </div>
  );
}

export default BloodTrackingHistory;