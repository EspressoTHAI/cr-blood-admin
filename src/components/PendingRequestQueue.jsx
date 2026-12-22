import { useState, useEffect, useEffectEvent } from 'react';

function PendingRequestQueue({ apiBaseUrl, showToast, refreshTrigger }) {
  const [pendingRequests, setPendingRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  // useEffectEvent: ใช้ showToast ตัวล่าสุดโดยไม่ทำให้โหลดซ้ำเมื่อ showToast ถูกสร้างใหม่
  const onLoadError = useEffectEvent((err) => {
    showToast(`❌ ไม่สามารถโหลดคิวคำขอได้: ${err.message}`);
  });

  useEffect(() => {
    fetch(`${apiBaseUrl}/api/bloodbank/requests/pending`)
      .then(res => res.json())
      .then(data => {
        setPendingRequests(data);
        setLoading(false);
      })
      .catch(err => {
        onLoadError(err);
        setLoading(false);
      });
  }, [apiBaseUrl, refreshTrigger]);

  if (loading) return <div className="loading-text">กำลังโหลดคิวคำขอส่วนประกอบโลหิต...</div>;

  return (
    <div className="tracking-section pending-request-queue-responsive">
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
      <style>{`
        .pending-request-queue-responsive,
        .pending-request-queue-responsive * {
          box-sizing: border-box;
          min-width: 0;
        }
        .pending-request-queue-responsive {
          width: 100%;
          max-width: 100%;
          overflow-wrap: anywhere;
        }
        .pending-request-queue-responsive .section-header-modern {
          max-width: 100%;
        }
        .pending-request-queue-responsive .section-header-modern h3 {
          line-height: 1.5;
          overflow-wrap: anywhere;
        }
        .pending-request-queue-responsive .table-responsive-modern {
          display: block;
          width: 100%;
          max-width: 100%;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
        }
        .pending-request-queue-responsive .table-modern {
          width: 100%;
          max-width: 100%;
        }
        .pending-request-queue-responsive .table-modern th,
        .pending-request-queue-responsive .table-modern td {
          overflow-wrap: anywhere;
          vertical-align: middle;
        }
        @media (max-width: 900px) {
          .pending-request-queue-responsive .section-header-modern {
            padding: 14px;
          }
          .pending-request-queue-responsive .section-header-modern h3 {
            font-size: 16px;
          }
          .pending-request-queue-responsive .table-modern {
            min-width: 720px;
          }
        }
        @media (max-width: 600px) {
          .pending-request-queue-responsive {
            padding: 12px;
            margin-left: 0;
            margin-right: 0;
          }
          .pending-request-queue-responsive .section-header-modern {
            padding: 10px;
          }
          .pending-request-queue-responsive .section-header-modern h3 {
            font-size: 14px;
            line-height: 1.45;
          }
          .pending-request-queue-responsive .table-responsive-modern {
            margin-right: 0;
            margin-left: 0;
          }
          .pending-request-queue-responsive .table-modern {
            min-width: 680px;
          }
          .pending-request-queue-responsive .table-modern th,
          .pending-request-queue-responsive .table-modern td {
            padding: 9px 8px;
            font-size: 12px;
          }
          .pending-request-queue-responsive .clinical-lab-values {
            white-space: normal;
            line-height: 1.6;
          }
        }
      `}</style>
    </div>
  );
}

export default PendingRequestQueue;