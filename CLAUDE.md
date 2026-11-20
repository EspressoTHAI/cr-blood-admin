# CRHRBU — ระบบธนาคารเลือด (ใช้งานจริงบน production)

## ข้อมูลโปรเจกต์
- Backend: ASP.NET Core + EF Core + MySQL (`cr_blood_db`)
- Frontend: React (Vite) เรียก API ผ่าน `apiFetch` จาก `src/api/apiClient`
- Role: HUB_ADMIN (รพ.ศูนย์ id=1), NODE_ADMIN, COMMUNITY_ADMIN
- สิทธิ์ใช้ claim `hospital_id` จาก JWT; ผู้ใช้ที่ไม่ใช่ HUB_ADMIN เห็นเฉพาะโรงพยาบาลตัวเอง
- ชื่อคอลัมน์ในตาราง `bloodunits`, `bloodrequests`, `hospital_blood_stocks` เป็น snake_case
  (เช่น `blood_request_id`, `hospital_id`) แต่ `bloodunithistories` เป็น PascalCase
  → raw SQL ต้องใช้ชื่อคอลัมน์จริงตาม CRHRBU_DB.sql หรือใช้ LINQ / ExecuteUpdateAsync แทน
- ยอดคลังเป็นแบบนับจำนวนใน `hospital_blood_stocks` (unique: hospital_id + product_type + blood_group + source)
  แยกจากรายการถุงใน `bloodunits`
- แหล่งที่มาของโลหิต: ทะเบียนใน `blood_sources` (เพิ่ม/แก้ได้เฉพาะ HUB_ADMIN ผ่าน `api/blood-sources`),
  แหล่งที่แต่ละ รพ. เลือกแสดงใน `hospital_blood_sources`, ประวัติยอดคลังแบบนับจำนวนใน `hospital_stock_movements`
  (สร้างจาก `RBUAPI/Scripts/002_create_blood_sources.sql`; หน้าบ้านต้องมี fallback เป็น CENTER + RED_CROSS ถ้ายังไม่ติดตั้ง)

## กฎทั่วไป (ใช้กับทุกงาน)
- แก้เฉพาะไฟล์/เมธอดที่เกี่ยวกับงานที่สั่ง ห้าม refactor, จัด format หรือเปลี่ยนชื่อในส่วนอื่น
- ห้ามเปลี่ยน schema, migration หรือคำสั่ง ALTER/DROP ทุกกรณี
- ห้ามแก้ endpoint เดิม, business logic, model และ SQL ที่เขียนข้อมูล (INSERT/UPDATE/DELETE)
  เว้นแต่ผู้ใช้สั่งแก้บั๊กโดยระบุไฟล์และเมธอดชัดเจนในงานนั้น
- ไฟล์ที่ห้ามแตะถ้าไม่ได้ระบุชื่อในคำสั่ง: BloodBankController.cs, Inventory.jsx, Dashboard.jsx, App.css
- เจอบั๊กนอกขอบเขตงานให้รายงาน (ไฟล์ + บรรทัด + สาเหตุ) ห้ามแก้เอง
- เสนอแผนและรอการยืนยันก่อนแก้ จบงานให้สรุปรายชื่อไฟล์ที่แก้ทั้งหมด
- ตรวจด้วย `dotnet build` และ `npm run build` ก่อนรายงานว่าเสร็จ
- ทุกครั้งที่เพิ่ม ลบ หรือแก้ไขสิ่งใดในโปรเจกต์ ต้องบันทึกรายละเอียดลงประวัติเวอร์ชันเสมอ
  - ข้อมูลอยู่ที่ `src/data/changelog.js` (หน้า `src/components/VersionHistory.jsx` อ่านไปแสดงผล ไม่ต้องแก้ตัว component)
  - เพิ่มเวอร์ชันใหม่ไว้บนสุดของ `CHANGELOG` (วันที่เป็น วว/ดด/ปปปป พ.ศ.) หรือเพิ่มรายการในเวอร์ชันของวันเดียวกัน
  - แยก `sections` ตามเมนู/ระบบ และขึ้นต้นแต่ละรายการด้วย "เพิ่ม" / "แก้ไข" / "ลบ" / "ปรับ" ให้ตรงกับสิ่งที่ทำ
  - เขียนเป็นภาษาที่ผู้ใช้งานเข้าใจ ระบุสิ่งที่เปลี่ยนและผลต่อการใช้งาน (เปลี่ยน schema/API ให้ระบุไว้ใน section ระบบหลังบ้าน)

## งานรายงาน
- ทำได้เฉพาะ: GET endpoint แบบ read-only ใน Controllers/ReportsController.cs,
  component รายงานใน src/components และเมนูใน src/pages/Reports.jsx
- Query ต้องใช้ AsNoTracking, กรองวันที่ใน SQL, ห้าม query ในลูป
- จำกัดรายละเอียด 2000 แถว และส่ง `isTruncated` กลับไป
- ห้ามแสดงชื่อผู้ป่วย / HN / การวินิจฉัย
- ทุกหน้ารายงานต้องมีกล่อง "ข้อจำกัดของข้อมูล" และรองรับกรณีไม่มีข้อมูล
- CSS ต้อง scope ด้วย class ของรายงานเอง
  (App.css มี `* { font-family: Kanit !important }` และ `@media print` ที่ซ่อน `body *`)
