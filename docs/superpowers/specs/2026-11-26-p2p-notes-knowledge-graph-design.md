# Tài liệu Thiết kế Hệ thống: MeshNote — Ứng dụng Web Quản lý Ghi chú P2P & Knowledge Graph

**Ngày tạo:** 26/11/2026  
**Đề tài:** Xây dựng ứng dụng Web quản lý ghi chú tích hợp đồng bộ P2P và trực quan hóa dữ liệu dạng Graph (Đồ án Cơ sở 4 — VKU)  
**Tài liệu tham chiếu:** `docs/KTMT_De_Cuong_Do_An_Template.docx`  
**Quy mô:** Dự án hoàn chỉnh (xây dựng và deploy trong quỹ thời gian 3 ngày)

---

## 1. Tổng quan, Mục đích & Bối cảnh (Intent & Why)

**MeshNote** *(tên đề xuất mặc định, có thể đổi)* là ứng dụng Web quản lý ghi chú cá nhân theo kiến trúc **local-first**, tích hợp đồng bộ ngang hàng **P2P** bảo mật và trực quan hóa **Knowledge Graph** bằng AI.

Mục đích cốt lõi của hệ thống là giải quyết đồng thời bài toán bảo mật dữ liệu cá nhân (không lưu ghi chú dạng rõ trên máy chủ tập trung) và bài toán tổ chức tri thức tự động, đồng thời chứng minh trọn vẹn 3 trụ cột kỹ thuật trong buổi demo bảo vệ trực tiếp trên **2 thiết bị thật** (ví dụ laptop và điện thoại) thông qua link deploy **Vercel**:

1. **Mạng máy tính & Bảo mật:**
   - Truyền tải ghi chú trực tiếp giữa hai trình duyệt qua `WebRTC DataChannel`.
   - Cơ chế Signaling minh bạch qua `Supabase Realtime` (Presence + Broadcast) kèm nhật ký bắt tay (SDP/ICE) trực quan.
   - Đồng bộ lệch giờ khi một thiết bị tắt/offline thông qua **Hộp thư mã hóa đầu-cuối (E2EE Mailbox)** sử dụng `AES-GCM` 256-bit — máy chủ trung gian chỉ thấy bản mã (`ciphertext`), không thể đọc nội dung.
   - Phát hiện và xử lý xung đột phiên bản dữ liệu giữa hai thiết bị.
2. **Lập trình Web:**
   - Trải nghiệm *local-first*: mở web là tạo, sửa, tổ chức ghi chú ngay lập tức không cần đăng nhập; dữ liệu lưu bền vững tại `IndexedDB` trên từng thiết bị.
   - Giao diện responsive hỗ trợ cả máy tính (3 cột) và điện thoại (khi quét QR ghép đôi).
3. **Tích hợp AI & Trực quan hóa:**
   - Phân tích nội dung các ghi chú qua `Google Gemini API` để trích xuất khái niệm/thực thể và mối quan hệ ngữ nghĩa dưới dạng JSON.
   - Dựng đồ thị mạng lưới tri thức tương tác bằng `Cytoscape.js` (có chế độ trích xuất cục bộ dự phòng khi offline hoặc hết quota API).

---

## 2. Mục tiêu, Phi mục tiêu & Điều cần tránh (Goals, Non-Goals, Anti-Goals)

### 2.1. Mục tiêu (Goals)
- **Quản lý ghi chú độc lập:** CRUD thư mục (1 cấp) và ghi chú Markdown (soạn thảo, xem trước, gắn `#tag`, liên kết `[[wikilink]]`, tìm kiếm toàn văn, xuất/nhập JSON backup) lưu hoàn toàn trên `IndexedDB`. Tính năng ghép nối P2P là tùy chọn.
- **Ghép nối P2P nhanh chóng:** Tạo mã phòng 10 ký tự kèm mã QR (`https://<domain>/#pair=XXXXX-XXXXX`) để thiết bị thứ 2 quét và kết nối ngay trên điện thoại.
- **Đồng bộ 2 chiều thời gian thực:** Khi cả 2 thiết bị cùng online, đồng bộ trực tiếp qua `WebRTC DataChannel` với cơ chế chia gói 16 KB (chunking) và bảng **Nhật ký mạng (Protocol Log)** hiển thị rõ quá trình bắt tay SDP/ICE và lưu lượng truyền.
- **Đồng bộ lệch giờ E2EE (Kịch bản 2):** Khi thiết bị A có mạng nhưng thiết bị B đang tắt/offline (hoặc mạng chặn WebRTC P2P), thiết bị A mã hóa thay đổi bằng `AES-GCM` và đẩy vào bảng `sync_mailbox` trên Supabase; khi thiết bị B mở lại ứng dụng sẽ tự kéo về, giải mã cục bộ, trộn dữ liệu và xóa bản ghi tạm trên Supabase.
- **Xử lý xung đột rõ ràng:** Phát hiện xung đột bằng so sánh 3 chiều (`baseHash` vs `contentHash`) và mở hộp thoại trực quan cho người dùng chọn **Giữ bản máy này**, **Lấy bản thiết bị kia**, hoặc **Giữ cả hai bản**.
- **AI Knowledge Graph:** Endpoint serverless `/api/analyze-graph` trên Vercel gọi Gemini API trích xuất đồ thị; có nút nhập key cá nhân trong Cài đặt và fallback cục bộ nếu mất mạng/lỗi API; hiển thị tương tác bằng `Cytoscape.js`.
- **Tổ chức mã nguồn & Deploy:** Mã nguồn cấu trúc rõ ràng trên GitHub, deploy thành công trên Vercel trong 3 ngày.

### 2.2. Phi mục tiêu (Non-Goals)
- Không xây dựng hệ thống đăng ký/đăng nhập tài khoản người dùng (mã ghép đôi đóng vai trò vừa là định danh phòng vừa là nguồn sinh khóa mã hóa E2EE).
- Không xây dựng cơ chế cộng tác gõ từng ký tự đồng thời theo thời gian thực (CRDT/Yjs) — đồng bộ theo cấp độ phiên bản tài liệu giúp thể hiện rõ yêu cầu *"xử lý xung đột file"* trong đề cương.
- Không hỗ trợ tải lên/lưu trữ tệp nhị phân nặng (ảnh, video, PDF) bên trong ghi chú; chỉ tập trung văn bản Markdown.
- Không tối ưu kiến trúc mesh phức tạp cho nhiều hơn 2 thiết bị cùng lúc (tập trung đảm bảo 2 thiết bị demo ổn định tuyệt đối; nếu có máy thứ 3 vào cùng mã phòng vẫn xử lý an toàn ở mức cơ bản theo cùng giao thức).
- Không bao gồm việc viết báo cáo (20+ trang) và slide tiếng Anh trong giai đoạn thiết kế & code này.

### 2.3. Điều cần tránh (Anti-Goals)
- Tuyệt đối không lưu nội dung ghi chú dạng văn bản rõ (`plaintext`) trên Supabase hoặc gửi mã ghép đôi lên URL query/server logs.
- Không để demo bị treo hoàn toàn khi Wi-Fi trường học/mạng 4G chặn kết nối WebRTC trực tiếp (Symmetric NAT) — phải có fallback tự động sang Hộp thư E2EE.
- Không để tính năng Knowledge Graph bị lỗi trắng màn hình khi Gemini API hết quota hoặc khi đang offline.
- Không để giao diện mobile bị tràn khung hoặc khó bấm khi demo quét QR bằng điện thoại.

---

## 3. Ràng buộc & Môi trường (Constraints)

- **Quỹ thời gian:** 3 ngày cho toàn bộ quá trình cài đặt, kiểm thử và deploy.
- **Kịch bản vận hành demo:** 2 thiết bị thật (laptop + điện thoại hoặc 2 laptop) truy cập ứng dụng qua HTTPS trên **Vercel**.
- **Môi trường phát triển cục bộ hiện có:** `Node.js v22.15.0`, `npm 11.14.1`, `Git 2.46.1` trên Windows.
- **Tài nguyên bên ngoài cần chuẩn bị 1 lần trước khi deploy:**
  - 1 dự án **Supabase** (Free tier) lấy `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` và chạy file `supabase/schema.sql`.
  - 1 **Google AI Studio API Key** (`GEMINI_API_KEY`) cấu hình trên Vercel Environment Variables *(tùy chọn khi chạy local nhờ bộ trích xuất cục bộ dự phòng)*.

---

## 4. Các hướng kiến trúc đã cân nhắc & Hướng được chọn (Approaches)

1. **Hướng 1 (ĐƯỢC CHỌN) — Vite + React (TypeScript) + Tailwind CSS + Vercel Serverless Function + Dexie (`IndexedDB`) + Native WebRTC (`Supabase Realtime`) + Supabase E2EE Mailbox + `Cytoscape.js`:**
   - *Cách tiếp cận:* Xây dựng SPA nhẹ chạy hoàn toàn trên trình duyệt cho phần lưu trữ, mã hóa và đồng bộ P2P; dùng 1 Serverless Function mỏng (`api/analyze-graph.ts`) trên Vercel để gọi Gemini API an toàn.
   - *Lý do chọn:* Rất phù hợp với quỹ thời gian 3 ngày; không gặp xung đột SSR/hydration vì toàn bộ công nghệ lõi (`IndexedDB`, `RTCPeerConnection`, `crypto.subtle`, `Cytoscape.js`) đều chạy ở browser; tự cài đặt WebRTC thuần giúp kiểm soát và hiển thị minh bạch luồng SDP/ICE cho hội đồng xem; deploy mượt trên Vercel.
2. **Hướng 2 (Loại) — Next.js App Router Fullstack trên Vercel:**
   - *Đánh đổi:* Quá trình build và cấu hình nặng hơn; phải tách ranh giới Client/Server Component cho mọi thư viện browser-only dù ứng dụng local-first không cần SSR, dễ tốn thời gian gỡ lỗi vặt trong 3 ngày.
3. **Hướng 3 (Loại) — Vite + PeerJS + D3.js:**
   - *Đánh đổi:* Phụ thuộc PeerJS public broker dễ mất ổn định khi demo và che giấu tầng Signaling; `D3.js` tốn nhiều công tự xử lý thao tác chạm/zoom trên điện thoại hơn `Cytoscape.js`.

---

## 5. Phân tách quyết định

### Các điểm bạn đã chốt
- Quỹ thời gian code & deploy: **3 ngày**.
- Nền tảng deploy: **Vercel**; kịch bản demo tương tác trên **2 thiết bị**.
- Kiến trúc tổng thể: **Hướng 1** (Vite + React + TS + Serverless Function).
- Phân vai lưu trữ: **`IndexedDB`** lưu toàn bộ ghi chú/thư mục cục bộ; **`Supabase`** dùng cho Signaling WebRTC và hộp thư tạm E2EE (không lưu plaintext).
- Mô hình đồng bộ: **Cách A + Kịch bản 2** — Ghép đôi tùy chọn bằng Mã phòng / QR, xử lý xung đột trực quan, kết hợp đồng bộ trực tiếp `WebRTC DataChannel` và **Hộp thư mã hóa E2EE** khi một thiết bị offline/tắt.

### Các đề xuất mặc định của mình `[Đề xuất mặc định]`
- **Tên ứng dụng:** `MeshNote`.
- **Giao diện mặc định:** Chế độ sáng (Light theme) có độ tương phản cao để trình chiếu máy chiếu rõ nét khi bảo vệ.
- **Định dạng ghi chú:** Markdown chuẩn kèm cú pháp liên kết nội bộ `[[Tên ghi chú]]` và `#tag`, có chế độ chuyển nhanh Sửa / Chia đôi / Xem trước.
- **AI Model:** Sử dụng `gemini-2.5-flash` (qua `@google/genai` hoặc REST API chuẩn) trả về JSON có cấu trúc; kèm ô nhập API key riêng trong Cài đặt và bộ trích xuất cục bộ fallback khi offline/hết quota.
- **Dữ liệu mẫu khởi tạo nhanh:** Cung cấp nút **"Tạo 5 ghi chú mẫu"** trong Cài đặt / màn hình trống để test nhanh Knowledge Graph và đồng bộ P2P ngay khi mở ứng dụng lần đầu.
- **Timeout fallback NAT:** Nếu kết nối WebRTC không lên được trạng thái `open` sau **8 giây** khi peer đang có mặt hoặc peer không online, hệ thống tự động đẩy bản cập nhật đã mã hóa E2EE vào `sync_mailbox` để đảm bảo không bị mất đồng bộ trên mạng có tường lửa chặt.
- **Theo dõi lịch sử nhân quả cho Hộp thư E2EE (`ancestorHashes` & `lastMailboxHash`) `[Đề xuất mặc định]`:** Thay vì bắt thiết bị nhận phải ghi thêm bản tin `MAILBOX_ACK` ngược lại lên Supabase (sẽ để lại dòng dữ liệu trên bảng `sync_mailbox` sau khi nhận), hệ thống lưu chuỗi `ancestorHashes` trong từng ghi chú và `lastMailboxHash` cục bộ để tránh đẩy trùng lặp và tránh báo xung đột giả khi một máy sửa nhiều lần lúc máy kia tắt hoặc đồng bộ lệch giờ luân phiên.

---

## 6. Thiết kế kiến trúc chi tiết

### 6.1. Cấu trúc thư mục dự án

```text
├── api/
│   └── analyze-graph.ts          # Vercel Serverless Function gọi Gemini API
├── supabase/
│   └── schema.sql                # Tạo bảng sync_mailbox, index và RLS policies
├── src/
│   ├── db/
│   │   ├── database.ts           # Định nghĩa Dexie IndexedDB schema & CRUD helpers
│   │   └── sampleNotes.ts        # Bộ 5 ghi chú mẫu liên kết chủ đề Mạng & AI
│   ├── crypto/
│   │   ├── pairingCode.ts        # Sinh/chuẩn hóa mã ghép đôi XXXXX-XXXXX & tạo QR URL
│   │   └── e2ee.ts               # Web Crypto: roomHash (SHA-256), aesKey (PBKDF2), encrypt/decrypt AES-GCM
│   ├── sync/
│   │   ├── protocol.ts           # Định nghĩa bản tin đồng bộ & hàm chunk/reassemble 16KB
│   │   ├── mergeEngine.ts        # Thuật toán 3-way merge & phát hiện/giải quyết xung đột
│   │   ├── webrtcManager.ts      # Quản lý RTCPeerConnection, DataChannel, SDP/ICE & glare
│   │   ├── mailboxClient.ts      # Gửi/kéo/xóa gói tin E2EE trên Supabase sync_mailbox
│   │   └── syncCoordinator.ts    # Điều phối kết hợp WebRTC + E2EE Mailbox + Protocol Log
│   ├── graph/
│   │   ├── graphService.ts       # Gọi /api/analyze-graph, cache kết quả, fallback cục bộ
│   │   └── localExtractor.ts     # Trích xuất đồ thị từ [[wikilink]], #tag, từ khóa (offline fallback)
│   ├── components/
│   │   ├── TopBar.tsx            # Điều hướng, badge trạng thái sync, nút Pairing/Settings
│   │   ├── NotesWorkspace.tsx    # Layout 3 cột desktop / responsive drawer mobile
│   │   ├── MarkdownEditor.tsx    # Soạn thảo + Preview Markdown + Tags
│   │   ├── KnowledgeGraphView.tsx# Render Cytoscape.js, bộ lọc, drawer chi tiết node
│   │   ├── SyncModal.tsx         # 3 tab: Ghép nối & QR | Nhật ký mạng | Xử lý xung đột
│   │   └── SettingsModal.tsx     # Tên thiết bị, API key cá nhân, Export/Import JSON, dữ liệu mẫu
│   ├── types/
│   │   └── index.ts              # Kiểu dữ liệu dùng chung cho DB, Sync, Graph
│   ├── App.tsx
│   └── main.tsx
├── vercel.json                   # Cấu hình SPA rewrite & API routes cho Vercel
├── .env.example                  # Mẫu biến môi trường (Supabase + Gemini + TURN tùy chọn)
└── package.json
```

### 6.2. Mô hình dữ liệu cục bộ (`IndexedDB` qua `Dexie.js`)

Cơ sở dữ liệu cục bộ `MeshNoteDB` gồm 5 bảng (object stores):

1. **`folders`**:
   - `id: string` (UUID v4, Primary Key)
   - `name: string`
   - `parentId: string | null` *(mặc định `null` — hỗ trợ danh sách thư mục 1 cấp gọn nhẹ cho 3 ngày)*
   - `updatedAt: number` (Unix ms)
   - `updatedBy: string` (`deviceId`)
   - `deletedAt: number | null` *(soft-delete tombstone để đồng bộ thao tác xóa thư mục)*
   - `syncStatus: 'local' | 'synced' | 'pending'`
   - `lastMailboxUpdatedAt: number | null` *(cục bộ, không đồng bộ — mốc `updatedAt` gần nhất đã đẩy lên `sync_mailbox`)*

2. **`notes`**:
   - `id: string` (UUID v4, Primary Key)
   - `folderId: string | null`
   - `title: string`
   - `content: string` (Markdown)
   - `tags: string[]`
   - `version: number` (tăng 1 mỗi lần sửa cục bộ)
   - `contentHash: string` *(SHA-256 của `{ folderId, title, content, tags, deletedAt }`)*
   - `baseHash: string | null` *(hash của phiên bản đã đồng bộ thành công gần nhất với peer qua WebRTC hoặc đã biết cả 2 bên cùng giữ; `null` nếu ghi chú tạo mới chưa từng đồng bộ)*
   - `ancestorHashes: string[]` *(`[Đề xuất mặc định]` danh sách tối đa 30 `contentHash` tiền nhiệm gần nhất theo thứ tự sửa đổi trước khi tạo `contentHash` hiện tại — luôn thêm `contentHash` cũ vào mảng mỗi lần chỉnh sửa hoặc nhận bản mới để kiểm tra quan hệ cha-con khi đồng bộ lệch giờ qua hộp thư)*
   - `lastMailboxHash: string | null` *(`[Đề xuất mặc định]` cục bộ, không đồng bộ — lưu `contentHash` gần nhất đã gửi thành công lên `sync_mailbox` để không gửi trùng lặp khi khởi động lại hoặc khi sửa ghi chú khác)*
   - `updatedAt: number`
   - `updatedBy: string` (`deviceId`)
   - `deletedAt: number | null` *(soft-delete tombstone)*
   - `syncStatus: 'local' | 'synced' | 'pending' | 'conflict'`

3. **`conflicts`**:
   - `id: string` (UUID, Primary Key)
   - `noteId: string`
   - `localSnapshot: NoteSnapshot`
   - `remoteSnapshot: NoteSnapshot`
   - `remoteDeviceName: string`
   - `detectedAt: number`

4. **`graphCache`**:
   - `id: 'workspace'` (Primary Key)
   - `nodes: GraphNode[]` (`id`, `label`, `type: 'note' | 'concept'`, `noteId?`, `weight`)
   - `edges: GraphEdge[]` (`id`, `source`, `target`, `label`)
   - `sourceMode: 'gemini' | 'local-fallback'`
   - `analyzedAt: number`
   - `fingerprint: string` *(hash toàn bộ danh sách ghi chú hiện tại để biết đồ thị đã lỗi thời chưa)*

5. **`meta`** (key-value store):
   - `deviceId`: UUID v4 sinh 1 lần khi mở app lần đầu.
   - `deviceName`: Tên thiết bị mặc định (vd: `"Chrome trên Windows"` / `"Safari trên iPhone"`, sửa được).
   - `pairing`: `{ pairingCode: string, roomHash: string, pairedAt: number, autoSync: boolean } | null`.
   - `customGeminiKey`: `string | null`.

### 6.3. Giao thức Ghép nối & Mã hóa đầu-cuối (`src/crypto/`)

- **Định dạng mã ghép đôi:** 10 ký tự chia làm 2 cụm `XXXXX-XXXXX` dùng bảng ký tự dễ đọc không gây nhầm lẫn (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, 32 ký tự → 50 bit entropy).
- **Chia sẻ qua QR Code:** QR chứa URL `https://<domain>/#pair=XXXXX-XXXXX`. Việc đặt mã trong URL fragment (`#`) đảm bảo **trình duyệt không gửi mã bí mật lên server HTTP log của Vercel** khi thiết bị thứ 2 quét mã mở trang.
- **Dẫn xuất khóa độc lập bằng Web Crypto API (`crypto.subtle`):**
  - Chuẩn hóa mã `normalizedCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '')`.
  - `roomHash = hex(SHA-256("meshnote-room-v1:" + normalizedCode))` (64 ký tự hex) → Dùng làm tên kênh Realtime và giá trị cột `room_hash` trên Supabase. Máy chủ Supabase không bao giờ biết `pairingCode` gốc nên không thể suy ngược ra khóa giải mã.
  - `aesKey = PBKDF2(normalizedCode, salt = "meshnote-e2ee-v1", iterations = 100_000, hash = "SHA-256") -> AES-GCM (256-bit)`.
- **Đóng gói mã hóa mỗi thông điệp hộp thư:**
  - Tạo `iv` ngẫu nhiên 12 bytes (`crypto.getRandomValues(new Uint8Array(12))`) cho mỗi lần mã hóa.
  - Nén nhẹ/encode UTF-8 payload JSON → mã hóa `AES-GCM` → chuyển `iv` và `ciphertext` sang Base64 để lưu trữ.

### 6.4. Giao thức Đồng bộ P2P trực tiếp (`WebRTC` + `Supabase Realtime`)

1. **Kênh Signaling (`signaling:${roomHash}` trên Supabase Realtime):**
   - Sử dụng **Presence** để thiết bị công bố `{ deviceId, deviceName, joinedAt }` và phát hiện khi peer kia online/offline.
   - Sử dụng **Broadcast** để trao đổi các bản tin tín hiệu: `sdp-offer`, `sdp-answer`, `ice-candidate` (mọi sự kiện đều ghi vào **Nhật ký mạng** trên UI).
2. **Quy tắc chống xung đột bắt tay (Glare prevention):**
   - Khi 2 thiết bị cùng thấy nhau qua Presence, thiết bị có `deviceId` nhỏ hơn theo thứ tự chuỗi (`localDeviceId < remoteDeviceId`) luôn đóng vai **Offerer** (tạo Offer và khởi tạo DataChannel); thiết bị còn lại là **Answerer**.
3. **Cấu hình ICE Servers:**
   - Mặc định dùng Google Public STUN (`stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`).
   - Đọc thêm biến môi trường tùy chọn `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` nếu triển khai thêm TURN server bên ngoài.
4. **Truyền tải tin cậy qua `RTCDataChannel("meshnote-sync")`:**
   - Cấu hình kênh mặc định reliable/ordered (`ordered: true`).
   - **Chunking 16 KB:** Mọi gói JSON lớn hơn 16 KB được tách thành các mảnh `{ type: 'CHUNK', msgId, index, total, data }` để tương thích tốt giữa Chrome/Edge Desktop và Safari iOS (tránh lỗi vượt giới hạn SCTP message size).
5. **Chu trình bản tin đồng bộ P2P:**
   - Khi DataChannel chuyển sang `open`:
     1. Hai bên gửi `SYNC_MANIFEST`: `{ deviceId, deviceName, folders: FolderMeta[], notes: NoteSummary[] }` (chỉ gồm `id, updatedAt, contentHash, baseHash, deletedAt`).
     2. Mỗi bên đối chiếu danh sách để xác định các `noteId` phía kia có thay đổi mới hơn hoặc khác hash → gửi `SYNC_REQUEST` chứa danh sách ID cần lấy.
     3. Bên được hỏi gửi `SYNC_PAYLOAD` chứa đầy đủ nội dung các ghi chú/thư mục được yêu cầu.
     4. Bên nhận chạy qua `mergeEngine` → gửi `SYNC_ACK` với danh sách `syncedHashes` để bên gửi cập nhật `baseHash = contentHash` và `syncStatus = 'synced'` (trừ các bản ghi đang bị đánh dấu `conflict`).
   - Khi đang kết nối mà người dùng sửa/tạo ghi chú mới (debounce 800ms), thiết bị tự động đẩy bản tin `SYNC_PAYLOAD` trực tiếp qua DataChannel.

### 6.5. Hộp thư mã hóa lệch giờ (`sync_mailbox` trên Supabase) & Cơ chế NAT Fallback

#### Schema SQL (`supabase/schema.sql`)
```sql
create table if not exists public.sync_mailbox (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null,
  sender_id text not null,
  iv text not null,
  ciphertext text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sync_mailbox_room_created
  on public.sync_mailbox (room_hash, created_at asc);

alter table public.sync_mailbox enable row level security;

-- Cho phép client ẩn danh đọc/ghi/xóa gói mã hóa theo room_hash với giới hạn kích thước an toàn
create policy "Allow anon select mailbox" on public.sync_mailbox
  for select to anon using (char_length(room_hash) = 64);

create policy "Allow anon insert mailbox" on public.sync_mailbox
  for insert to anon with check (
    char_length(room_hash) = 64
    and char_length(ciphertext) <= 500000
    and char_length(iv) <= 64
  );

create policy "Allow anon delete mailbox" on public.sync_mailbox
  for delete to anon using (char_length(room_hash) = 64);
```

*(Lưu ý triển khai: bật Supabase Realtime Postgres Changes cho bảng `sync_mailbox` nếu muốn nhận thông báo đẩy khi một máy đang online nhưng WebRTC bị chặn NAT, hoặc đơn giản hơn là phát một Broadcast `mailbox-notify` trên kênh Signaling).*

#### Luồng hoạt động Đẩy & Kéo hộp thư E2EE
- **Khi nào đẩy lên `sync_mailbox`:**
  1. Người dùng đang ghép nối (`pairing !== null`), có ít nhất 1 ghi chú trạng thái `syncStatus === 'pending'` thỏa `contentHash !== lastMailboxHash` (hoặc thư mục `syncStatus === 'pending'` thỏa `updatedAt !== lastMailboxUpdatedAt`), được gom theo debounce 1.5s sau khi sửa hoặc ngay khi có mạng trở lại (`window.online`), VÀ:
     - Peer kia không có mặt trong Presence (đang tắt/offline), **HOẶC**
     - WebRTC không đạt trạng thái `open` sau **8 giây** (bị Symmetric NAT chặn).
  2. Hệ thống gom các bản ghi đủ điều kiện trên (chỉ gửi delta chưa từng đẩy ở phiên bản hiện tại, chia lô tối đa ~200 KB plaintext/gói để luôn nằm dưới giới hạn 500 KB của RLS), mã hóa bằng `aesKey` → `INSERT` vào `sync_mailbox`.
  3. Sau khi `INSERT` thành công, thiết bị cập nhật cục bộ `lastMailboxHash = contentHash` (và `lastMailboxUpdatedAt = updatedAt` cho thư mục) để tránh đẩy trùng lặp khi mở lại app hoặc khi sửa ghi chú khác. Giao diện hiển thị nhãn phụ *"Đã gửi vào hộp thư E2EE (chờ thiết bị kia nhận)"*, giữ nguyên `baseHash` cũ cho đến khi đồng bộ trực tiếp hoặc hợp nhất về sau.
- **Khi nào kéo về & xóa tạm:**
  1. Ngay khi mở ứng dụng (nếu đã ghép nối và có mạng), khi sự kiện `window.online` kích hoạt, khi nhận thông báo từ peer, hoặc khi người dùng bấm **"Đồng bộ ngay"**.
  2. Truy vấn `SELECT * FROM sync_mailbox WHERE room_hash = :myRoomHash AND sender_id <> :myDeviceId ORDER BY created_at ASC`.
  3. Giải mã từng dòng bằng `aesKey` → đưa dữ liệu vào **cùng bộ máy `mergeEngine` 3-way** như WebRTC → nếu toàn bộ gói tin xử lý thành công không lỗi giải mã, thực hiện `DELETE FROM sync_mailbox WHERE id IN (...)` để dọn sạch bản tạm trên máy chủ.

### 6.6. Thuật toán Trộn dữ liệu & Xử lý Xung đột (`src/sync/mergeEngine.ts`)

Với mỗi ghi chú nhận được từ thiết bị kia (`R`) đối chiếu với bản ghi cục bộ (`L`) có cùng `id`:

1. **Chưa tồn tại `L`:** Lưu `R` vào IndexedDB, gán `baseHash = R.contentHash`, `ancestorHashes = R.ancestorHashes`, `syncStatus = 'synced'`.
2. **Nội dung & trạng thái xóa giống hệt nhau (`L.contentHash === R.contentHash && L.deletedAt === R.deletedAt`):** Không đổi nội dung, cập nhật `baseHash = L.contentHash`, hợp nhất `ancestorHashes`, gán `syncStatus = 'synced'`.
3. **Phía kia mới hơn theo quan hệ cha-con (fast-forward):** Nếu `L.syncStatus !== 'conflict'` và (`L.contentHash === R.baseHash` **HOẶC** `R.ancestorHashes.includes(L.contentHash)`) — tức bản hiện tại của máy mình là tiền nhiệm trực tiếp của `R` và máy mình chưa rẽ nhánh sửa riêng → cập nhật (fast-forward) `L` thành `R`, gán `baseHash = R.contentHash`, `ancestorHashes = R.ancestorHashes`, `syncStatus = 'synced'`. *(Nhờ kiểm tra `R.ancestorHashes`, máy B nhận nhiều lần sửa liên tiếp từ máy A hoặc đồng bộ lệch giờ luân phiên sẽ nối tiếp trơn tru không bị báo xung đột giả).*
4. **Phía mình mới hơn theo quan hệ cha-con (bản nhận cũ hơn):** Nếu `R.contentHash === L.baseHash` **HOẶC** `L.ancestorHashes.includes(R.contentHash)` → bản phía kia là phiên bản cũ hơn thay đổi hiện tại của máy mình → giữ nguyên `L` (giữ `syncStatus = 'pending'` nếu chưa khớp bản peer), bỏ qua gói cũ.
5. **Xung đột thực sự (cả hai nhánh đã rẽ khác nhau — không bên nào nằm trong `ancestorHashes`/`baseHash` của bên kia, kể cả 1 bên xóa mềm trong khi bên kia sửa nội dung):**
   - Tạo bản ghi vào bảng `conflicts` lưu đầy đủ `localSnapshot` và `remoteSnapshot`.
   - Đánh dấu `L.syncStatus = 'conflict'`.
   - Hiển thị huy hiệu cảnh báo **`Xung đột (N)`** trên thanh trên cùng và cho phép mở tab **Xử lý xung đột** để so sánh trực tiếp 2 phiên bản với 3 hành động:
     - **Giữ bản máy này:** Nâng `version`, ghi nhận `R.contentHash` và `L.contentHash` vào `ancestorHashes`, đặt `baseHash = R.contentHash`, xóa bản ghi conflict, đặt `syncStatus = 'pending'` (xóa `lastMailboxHash` nếu cần phát lại).
     - **Lấy bản thiết bị kia:** Ghi đè `L` bằng `R`, đặt `baseHash = R.contentHash`, `ancestorHashes = R.ancestorHashes`, `syncStatus = 'synced'`, xóa bản ghi conflict.
     - **Giữ cả hai bản:** Giữ bản máy này làm một ghi chú mới (tạo UUID mới, `baseHash = null`, `ancestorHashes = []`, tiêu đề `"<Tiêu đề> (Bản máy này)"`, `syncStatus = 'pending'`), đồng thời cập nhật ghi chú gốc theo `R` (`baseHash = R.contentHash`, `syncStatus = 'synced'`) để cả hai phiên bản cùng tồn tại an toàn và được đồng bộ lại cho cả 2 máy.
- **Đối với thư mục (`folders`):** Áp dụng *Last-Write-Wins (LWW)* theo trường `updatedAt`; nếu `updatedAt` bằng nhau thì chọn bản có `updatedBy` lớn hơn theo thứ tự từ điển. Nếu một ghi chú trỏ tới `folderId` đã bị xóa mềm, hệ thống hiển thị ghi chú đó ở mục *"Chưa phân loại"*.

### 6.7. Module AI & Trực quan hóa Knowledge Graph

- **Serverless Endpoint (`api/analyze-graph.ts`):**
  - Nhận `POST` JSON `{ notes: Array<{ id, title, content, tags }>, apiKey?: string }`.
  - Xác thực đầu vào an toàn: tối đa 50 ghi chú, cắt/tổng hợp nội dung giới hạn tổng payload ở mức 40.000 ký tự để tránh timeout Serverless Function trên Vercel.
  - Ưu tiên dùng `apiKey` người dùng gửi lên từ Cài đặt nếu có; nếu không thì dùng `process.env.GEMINI_API_KEY`. Nếu không có cả hai, trả HTTP `503` kèm mã `{ fallback: true, reason: 'NO_API_KEY' }` để frontend tự động chuyển sang bộ tách cục bộ không gián đoạn trải nghiệm.
  - Gọi Gemini API (`gemini-2.5-flash`) với `responseMimeType: "application/json"` yêu cầu trả về `{ concepts: [{ id, label }], noteLinks: [{ noteId, conceptId, relation }], conceptRelations: [{ sourceConceptId, targetConceptId, relation }] }`.
- **Quyền riêng tư minh bạch:** Ứng dụng **không tự động gửi ghi chú lên AI** khi gõ; chỉ gửi khi người dùng chủ động bấm nút *"Phân tích Knowledge Graph (AI)"* và hiển thị chú thích rõ ràng cạnh nút bấm.
- **Local Fallback (`src/graph/localExtractor.ts`):**
  - Khi offline, khi API trả lỗi/429 quota, hoặc khi không có key → tự động xây dựng đồ thị từ:
    1. Liên kết tường minh `[[Tiêu đề ghi chú]]` giữa các ghi chú.
    2. Nhãn `#tag` dùng chung (mỗi tag thành 1 node khái niệm).
    3. Từ khóa/cụm danh từ nổi bật xuất hiện lặp lại giữa >= 2 ghi chú (loại bỏ stopwords tiếng Việt & tiếng Anh cơ bản).
  - Hiển thị nhãn rõ trên thanh đồ thị: *"Nguồn: Gemini AI"* hoặc *"Nguồn: Phân tích cục bộ (Offline/Fallback)"*.
- **Trực quan hóa (`Cytoscape.js`):**
  - Layout force-directed (`cose`) có nút chạy lại bố cục và nút vừa màn hình (`Fit`).
  - Phân biệt trực quan: Node **Ghi chú** (hình chữ nhật bo góc, màu xanh dương nhạt) và Node **Khái niệm/Tag** (hình tròn/elip, màu tím/cam nhạt).
  - Hỗ trợ tìm kiếm node, lọc ẩn/hiện node khái niệm, chạm/click vào 1 node để làm sáng các node/cạnh liên quan và mở bảng xem nhanh bên cạnh có nút **"Mở ghi chú"** nhảy thẳng về trình soạn thảo.

### 6.8. Giao diện & Luồng người dùng (Desktop + Mobile Responsive)

- **Thanh điều hướng trên cùng (Top Bar):**
  - Logo & tên `MeshNote`.
  - 2 tab chính: **Ghi chú** | **Đồ thị tri thức**.
  - **Huy hiệu trạng thái đồng bộ** (bấm vào mở Modal Đồng bộ P2P): hiển thị rõ các trạng thái `Chế độ Cục bộ (Chưa ghép)` / `Đang chờ peer` / `P2P Trực tiếp` / `Hộp thư E2EE` / `Xung đột (N)` / `Offline`.
  - Nút **Cài đặt** (hình bánh răng).
- **Màn hình Ghi chú:**
  - *Desktop (`>= 768px`):* 3 cột — Cột trái (Thư mục, Tất cả ghi chú, Lọc theo #tag), Cột giữa (Ô tìm kiếm + Danh sách ghi chú + Nút tạo mới), Cột phải (Tiêu đề, chọn Thư mục, nhập Tag, thanh công cụ Markdown, chế độ Sửa / Chia đôi / Xem trước, chỉ báo trạng thái đồng bộ của riêng ghi chú đó).
  - *Mobile (`< 768px`):* Tự động xếp 1 màn hình tại một thời điểm (Danh sách ghi chú ↔ Trình soạn thảo có nút Quay lại, ngăn kéo Thư mục trượt từ cạnh trái).
- **Modal Đồng bộ P2P (3 Tab):**
  - **Tab 1 — Ghép nối & Đồng bộ:** Chế độ chưa ghép (nút *"Tạo mã ghép nối & QR"* hoặc ô nhập mã + nút *"Tham gia"*); chế độ đã ghép (hiển thị mã phòng ẩn/hiện, QR code, trạng thái peer, nút *"Đồng bộ ngay"*, nút *"Ngắt ghép nối"*).
  - **Tab 2 — Nhật ký mạng (Protocol Log):** Bảng log thời gian thực ghi lại các mốc Signaling (`Presence join/leave`), `SDP Offer/Answer`, `ICE Candidate`, `DataChannel Open/Close`, gói tin `SYNC_MANIFEST/PAYLOAD`, dung lượng KB truyền P2P và các lượt đẩy/kéo `E2EE Mailbox`.
  - **Tab 3 — Xử lý xung đột:** Danh sách ghi chú xung đột, khung so sánh song song 2 bản (nội dung, thời gian sửa, tên thiết bị) và 3 nút giải quyết.

---

## 7. Phần để lại cho quá trình xây dựng (What's Left to the Builder)

- Lựa chọn chi tiết bảng màu Tailwind CSS, typography, icon (`lucide-react`) và hiệu ứng chuyển cảnh UI.
- Thiết kế chi tiết các React hooks/context quản lý state nội bộ (`useNotes`, `useSync`, `useGraph`).
- Tinh chỉnh System Prompt gửi Gemini API để tối ưu chất lượng gộp đồng nghĩa khái niệm song ngữ Việt–Anh.
- Viết bộ unit test (Vitest) kiểm thử các phần logic cốt lõi: `e2ee.ts` (mã hóa/giải mã), `protocol.ts` (chia & ghép mảnh 16 KB), `mergeEngine.ts` (5 nhánh 3-way merge & conflict), và `localExtractor.ts`.

---

## 8. Tiêu chí nghiệm thu & Kịch bản Demo bảo vệ (Acceptance Criteria)

1. **Chế độ độc lập (Local-first):** Mở app không ghép nối → tạo thư mục, tạo/sửa/xóa ghi chú Markdown, gắn tag → F5 tải lại trang hoặc tắt mạng → dữ liệu vẫn còn nguyên vẹn từ `IndexedDB`.
2. **Đồng bộ P2P trực tiếp trên 2 thiết bị:** Mở app trên laptop tạo mã QR → dùng điện thoại quét QR mở URL `#pair=...` → hai máy tự bắt tay qua Supabase Realtime và mở `WebRTC DataChannel` → Nhật ký mạng hiển thị rõ luồng SDP/ICE/DataChannel → sửa ghi chú trên máy này lập tức hiện trên máy kia.
3. **Xử lý xung đột:** Tạm ngắt kết nối/offline cả 2 máy → sửa cùng 1 ghi chú với nội dung khác nhau trên laptop và điện thoại → kết nối lại → app phát hiện xung đột, hiển thị huy hiệu cảnh báo và cho phép chọn giữ bản/giữ cả hai thành công.
4. **Đồng bộ lệch giờ E2EE (Kịch bản 2):** Đóng hoàn toàn tab trình duyệt trên Máy B → tạo/sửa ghi chú mới trên Máy A (có mạng) → mở bảng `sync_mailbox` trên Supabase Dashboard chứng minh chỉ lưu chuỗi `ciphertext` mã hóa → đóng Máy A → mở lại Máy B → Máy B tự kéo về, giải mã đúng nội dung và tự xóa bản ghi tạm khỏi `sync_mailbox`.
5. **AI Knowledge Graph:** Bấm *"Phân tích AI"* (với 5 ghi chú mẫu hoặc ghi chú tự tạo) → hiển thị đồ thị `Cytoscape.js` tương tác mượt trên cả desktop và mobile; khi ngắt mạng hoặc xóa key, bấm phân tích vẫn dựng được đồ thị bằng chế độ trích xuất cục bộ.
