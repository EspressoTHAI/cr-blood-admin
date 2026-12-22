# Progress — งานค้าง CRHRBU

> ครั้งหน้าเริ่มงานให้อ่านไฟล์นี้ก่อน แล้วทำต่อตามลำดับ ปฏิบัติตาม CLAUDE.md (แก้เฉพาะไฟล์ที่ระบุ, build ทั้ง dotnet/npm, บันทึก changelog.js)

---

## งาน: ปรับระบบล็อกอิน 2 ขั้น + ปิดช่องโหว่ (ตกลงแผนแล้ว 20/12/2569 — ยังไม่เริ่มแก้โค้ด)

### ข้อตกลงที่ห้ามเปลี่ยน
- **ทุกครั้ง ทุกเครื่อง ต้องล็อกอิน 2 ขั้น ห้ามข้ามเหลือขั้นเดียวเด็ดขาด** (ไม่มี remember-me ข้ามขั้น, ไม่มีปลดล็อกหน้าจอด้วย PIN อย่างเดียว)
- **ขั้นที่ 1 (ยืนยันตัวตน) เลือก 1 วิธี:** Provider ID (OTP แบบเดิม) / QR MyMOPH / QR ThaiID — QR อย่างเดียวพอสำหรับขั้นที่ 1
- **ขั้นที่ 2 (บังคับ) ผู้ใช้เลือกได้ 2 แบบ:**
  1. Username + Password แบบเดิม — Username ต้องเป็นบัญชีเดียวกับคนที่ผ่านขั้นที่ 1 ไม่ตรง = ปฏิเสธ
  2. PIN 6 หลัก — แสดงเฉพาะคนที่ตั้ง PIN แล้ว ไม่ต้องกรอก Username (รู้จากขั้นที่ 1)
- ผลยืนยันขั้นที่ 1 ใช้ได้ครั้งเดียว หมดอายุ 10 นาที
- ใส่รหัสผ่าน/PIN ผิดรวมกัน 5 ครั้ง → ล็อกขั้นที่ 2 ของผู้ใช้นั้น ~15 นาที ต้องเริ่มขั้นที่ 1 ใหม่
- ใช้ PIN ได้ทุกเครื่อง (ไม่มีตารางจำเครื่อง)
- คนที่ไม่มีบัญชี/ยังไม่ Approved ผ่าน QR ได้แต่ต้องเข้าระบบไม่ได้

### ช่องโหว่ที่พบ (เหตุผลของงานนี้)
- `RBUAPI/RBUAPI/RBUAPI/Controllers/AuthController.cs:73-87` ตรวจแค่ว่า verificationId มีอยู่/Verified ไม่ตรวจว่าเป็นคนเดียวกับ Username ที่ล็อกอิน
  → ใครมี Provider ID + รู้ user/pass คนอื่น เข้าเป็นคนนั้นได้
- `ProviderAuthController.cs:148-164` คนที่ยังไม่มีบัญชีก็ได้ verification `Verified=true` (IsNewUser) ซึ่งนำไปใช้ล็อกอินได้
- `ProviderAuthController.cs:98` ไม่ส่ง `state` มา = ข้ามการตรวจ state
- `ProviderAuthController.cs:391` `status/{id}` คืน profile Provider ทั้งก้อน
- ไม่มี rate limit / lockout ทั้งระบบ
- (งานแยก ไม่อยู่ในรอบนี้) รหัสผ่านเก็บ plaintext: `AuthController.cs:101-103`, `ProviderAuthController.cs:300`
- 21/12/2569 eslint ทั้งโปรเจกต์: 0 problems (รวม Dashboard.jsx / Inventory.jsx ที่ผู้ใช้สั่งแก้แล้ว)
- 21/12/2569 แก้แล้ว: eslint `react-hooks/set-state-in-effect` ใน Login.jsx (ย้ายไปใช้ getInitialModalConfig) และ exhaustive-deps ใน UserManagement.jsx (useCallback)
- (รายงานเท่านั้น ไฟล์ห้ามแตะ) `BloodBankController.cs:5289` Admin แก้ `national_id` ของผู้ใช้อื่นได้ → เมื่อมี ThaiID อาจใส่เลขบัตรตัวเองให้บัญชีอื่นแล้วเข้าแทนได้ ควรมี audit/ให้เจ้าของยืนยัน

### บริบทระบบปัจจุบัน
- Flow Provider: `api/provider-auth/login` → `moph.id.th/oauth/redirect` → hospital platform `hie.crhospital.org/hospital_platform/code?redirect=CR_BLOOD_BANK` (IT แลก code/token, ถือ client_id) → `api/provider-auth/callback?access_token=` → ProfileUrl ของ platform
- verification เก็บใน IMemoryCache key `provider_verification_{id}` (record `ProviderVerificationRecord` ใน ProviderAuthController.cs)
- ตาราง `users` มี `national_id` varchar(13) UNIQUE อยู่แล้ว → ใช้เทียบเลขบัตรจาก ThaiID ได้ (ไม่ต้อง ALTER)
- หน้าบ้าน: `src/pages/Login.jsx` (state verificationId/isNewUser, LOCAL-DEV bypass เฉพาะ Development)

---

### ระยะที่ 1 + 2 — เขียนโค้ดเสร็จแล้ว 21/12/2569 (เวอร์ชัน 1.3.7) ✅ build ผ่านทั้ง dotnet/npm — ⬜ ยังไม่ได้ทดสอบจริง/ยังไม่ deploy
ไฟล์ที่แก้: `Controllers/AuthController.cs`, `Controllers/ProviderAuthController.cs`, `Program.cs`, `Data/AppDbContext.cs`,
`src/pages/Login.jsx`, `src/pages/UserManagement.jsx` (ปุ่ม "ล้าง PIN"), `src/App.jsx` (ปุ่ม PIN ที่แถบบน), `src/data/changelog.js`
ไฟล์ใหม่: `Scripts/004_create_auth_pins.sql`, `Models/AuthSecurity.cs`, `Services/AuthSecurityService.cs`, `Controllers/AuthPinController.cs`,
`src/components/PinPad.jsx`, `src/components/PinPad.css`, `src/components/PinSettings.jsx`

สิ่งที่ทำ:
- ProviderVerificationRecord มี UserId / Method / DisplayName; `status/{id}` คืนแค่ verified, isNewUser, displayName, method, hasPin, expiresAt
- login: ต้อง verification ของคนที่มีบัญชี + Approved, Username/Password ต้องเป็น user.Id เดียวกัน (เทียบใน DB ตาม collation เดิม), ตรวจอายุ 10 นาที, consume เมื่อสำเร็จหรือถูกล็อก
- `POST api/auth/login-pin`, `GET/PUT/DELETE api/auth/pin` (PUT ต้องรหัสผ่านปัจจุบัน), `DELETE api/auth/pin/users/{id}` (HUB_ADMIN ทั้งหมด / NODE_ADMIN รพ.ตัวเอง, ล้าง PIN + ปลดล็อก)
- ตัวนับผิดร่วม Password+PIN 5 ครั้ง → 423 ล็อก 15 นาที + ต้องเริ่มขั้น 1 ใหม่; เก็บใน auth_user_pins, ถ้ายังไม่รัน SQL ใช้ IMemoryCache แทน (ล็อกอินไม่พัง)
- PIN: PBKDF2-SHA256 210,000 รอบ, กัน PIN ง่าย (เลขซ้ำ/เรียงขึ้นลง/121212/123123/112233)
- audit ลง auth_login_audit (ล้มเหลวไม่กระทบล็อกอิน)
- Rate limit ต่อ IP: auth 30/นาที, provider-auth 60/นาที (429)
- **ตัดสินใจต่างจากแผน:** `state` ไม่บังคับทันที → ตั้งค่า `ProviderAuth:RequireState` (ค่าเริ่มต้น false, log warning เมื่อไม่มี state)
  เพราะไม่มีหลักฐานว่า hospital platform ส่ง state กลับมาที่ callback; บังคับเลยอาจทำให้ทุกคนล็อกอินไม่ได้

ขั้นตอนก่อน/หลัง deploy (ยังไม่ได้ทำ):
- [x] dev (21/12/2569): backup แล้วรัน 004 บน localhost/cr_blood_db สำเร็จ — [ ] production ยังไม่รัน
- [x] ทดสอบ API บน dev (21/12/2569) ผ่าน 40/40 กรณี ด้วยชุดทดสอบนอกโปรเจกต์ (จำลองผลขั้นที่ 1 ใน cache เพราะ Provider จริงใช้นอกเครือข่าย รพ. ไม่ได้) — Provider จริงยังไม่ได้ทดสอบ
- [x] ทดสอบหน้าจอบน dev (21/12/2569) ด้วย Edge headless ผ่าน LOCAL-DEV: ขั้นที่ 2 PIN/Password (จำลอง status), ตั้ง PIN, ล้าง PIN (NODE/HUB), COMMUNITY ไม่เห็นปุ่ม, F5 ไม่เห็นหน้าล็อกอิน, ?error= modal, แท็บคลังเลือด/รายงาน — ผ่าน
- พบ (โค้ดเดิม ไม่ได้แก้): หน้าจัดการผู้ใช้เรียก GET /api/user/pending ทุก role → NODE/COMMUNITY ได้ 403 ใน console (ไม่กระทบการใช้งาน แท็บรออนุมัติแสดง 0)
- [ ] ทดสอบ dev (เดิม): LOCAL-DEV (`?dev_bypass=true`) ยังเข้าได้; Provider จริง: ใช้ Username คนอื่น → ต้องถูกปฏิเสธ; ผิด 5 ครั้ง → ล็อก; ตั้ง PIN → ล็อกอินด้วย PIN; Admin ล้าง PIN
- [ ] หลัง deploy ดู log ว่ามี "Provider callback ไม่มี state" หรือไม่ → ถ้าไม่มี (platform ส่ง state มา) ให้ใส่ `"ProviderAuth": { "RequireState": true }` ใน appsettings.Production.json
- [x] ForwardedHeaders ทำแล้ว (Program.cs, config `ForwardedHeaders:KnownProxies` / `KnownNetworks`, เชื่อเฉพาะ proxy ที่ระบุ + loopback)
- [ ] ถาม IT ว่ามี reverse proxy/load balancer อยู่หน้า IIS ของ API หรือไม่ ถ้ามีให้ใส่ IP ของมันใน appsettings.Production.json บนเซิร์ฟเวอร์ แล้วดู log ตอนเปิด API ว่า "ForwardedHeaders: KnownProxies=..."

### ระยะที่ 3 — QR MyMOPH / QR ThaiID ในขั้นที่ 1  ⏸ รอข้อมูลจาก IT
- รอ: IT/hospital platform ตอบว่าเปลี่ยนไปหน้าล็อกอิน Provider ID ที่มี QR ได้ไหม (ถ้าไม่ทราบ ถาม provider.id@moph.go.th)
- รอ: IT ยื่นขอเป็น Relying Party ThaiD กับกรมการปกครอง (client_id/secret, redirect URI, discovery URL)
- [x] (22/12/2569) QR MyMOPH ใช้ได้แล้วผ่านหน้า Provider Authentication เดิม ไม่ต้องใช้ OTP
- ⏸ (22/12/2569 ผู้ใช้สั่ง) ThaiD พักไว้: comment ปุ่ม/การเรียก api/thaid/config ใน `Login.jsx` (ป้าย `[ThaiD ปิดไว้ก่อน]` 3 จุด) และรายการ ThaiD ใน changelog 1.3.7 — โค้ด API ยังอยู่ ปิดด้วย `ThaiD:Enabled=false`
- [ ] ปุ่ม "สแกน QR ด้วย MyMOPH" (ใช้ callback เดิมที่แก้แล้วในระยะที่ 1)
- [x] (21/12/2569 เขียนโค้ดแล้ว ปิดไว้ ทดสอบกับ OIDC server จำลอง 29/29 + หน้าจอผ่าน) `ThaiDAuthController.cs` + `Services/ThaiDOidcService.cs`: OIDC Authorization Code + PKCE, state/nonce, ตรวจ id_token (ลายเซ็น JWKS, iss, aud, nonce, exp), เทียบ pid กับ `users.national_id` + Approved เท่านั้น, ไม่มีบัญชี = ปฏิเสธ (ไม่ลงทะเบียนผ่าน ThaiD) — config `ThaiD:Enabled=false` จนกว่าจะได้ client_id
- [x] ผลยืนยันจาก ThaiD ใช้ record เดียวกับ Provider (มี UserId, Method) แล้วไปขั้นที่ 2 ตามปกติ

#### ThaiD: เมื่อ IT ได้ client_id แล้ว
- ลงทะเบียน redirect URI: `https://<โดเมน API>/api/thaid/callback` (production น่าจะเป็น https://www.crhospital.org/crhrbu-api/api/thaid/callback)
- ใส่ใน appsettings.Production.json บนเซิร์ฟเวอร์: `ThaiD:Enabled=true`, `ClientId`, `ClientSecret`, `RedirectUri` (ตรงกับที่ลงทะเบียน)
- ทดสอบกับ ThaiD จริง: id_token มี claim `pid` ไหม (ชื่ออื่น → แก้ `ThaiD:PidClaim`), รองรับ PKCE ไหม (ไม่รองรับ → `UsePkce=false`), วิธียืนยัน client ที่ token endpoint (`TokenEndpointAuthMethod` = client_secret_basic / client_secret_post)
- ผู้ใช้ต้องมี `users.national_id` ตรงกับบัตร (DB dev มีเลขที่ check digit ถูกแค่ 2 บัญชี)
- ชุดทดสอบ (นอกโปรเจกต์): scratchpad/thaidtest

### อ้างอิง
- คู่มือ Provider ID OAuth (1 ก.ค. 2567): https://bdh.moph.go.th/site/wp-content/uploads/2024/07/ (ไฟล์ "คู่มือการเชื่อมต่อระบบ Provider ID ด้วย OAuth ของ Health ID")
  - `GET moph.id.th/oauth/redirect`, `POST moph.id.th/api/v1/token`, `POST provider.id.th/api/v1/services/token`, `GET provider.id.th/api/v1/services/profile` — ไม่มี API QR แยก (QR เป็นตัวเลือกบนหน้าล็อกอิน)
- ตัวอย่าง ThaiD RP: https://github.com/ETDA/ThaiD-Python-RP

---

## หมายเหตุอื่น
- 20/12/2569: Chrome เตือน "เว็บอันตราย" ครั้งเดียวหลังอัปเดต API 1.3.6 — ตรวจแล้วไม่พบโค้ดอันตราย (backend เปลี่ยนแค่ RBUAPI.dll/exe/pdb, ไม่มี agent ติดไป), เครื่องอื่นไม่เป็น → ถือเป็น false positive ถ้าเจออีกค่อยตรวจ (ขอภาพหน้าเตือน/ชื่อการตรวจพบจาก IT)
