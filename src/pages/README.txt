# CRHRBU Frontend JWT Complete

ไฟล์ชุดนี้แก้ให้ Frontend เรียก API ผ่าน `apiFetch` กลางทั้งหมดในไฟล์ที่เกี่ยวข้องกับ API ที่แนบมา

## ให้นำไปแทน
- App.jsx
- api/apiClient.js
- pages/Login.jsx
- pages/Dashboard.jsx
- pages/Inventory.jsx
- pages/BloodRequestForm.jsx
- pages/PatientRefillView.jsx
- pages/UserManagement.jsx
- pages/RequestTimelineModal.jsx (ตามตำแหน่งเดิมของโปรเจกต์)

## สิ่งที่ทำ
- JWT แนบ Authorization Bearer อัตโนมัติ
- LocalStorage restore session หลัง F5
- ตรวจ JWT หมดอายุก่อนใช้งาน
- Global 401 -> clear session -> App logout
- Login/Provider endpoints ใช้ skipAuth:true
- Components ที่ยัง fetch ตรงเปลี่ยนเป็น apiFetch

## สำคัญ
ตรวจ path import `../api/apiClient` / `./api/apiClient` ให้ตรงกับโครงสร้างโปรเจกต์จริงก่อนวางไฟล์
