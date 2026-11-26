# MeshNote

**MeshNote** là ứng dụng web quản lý ghi chú Markdown theo kiến trúc **local-first**, tích hợp đồng bộ ngang hàng **WebRTC P2P**, **Hộp thư mã hóa đầu-cuối (E2EE Mailbox)** khi ngoại tuyến/NAT chặn, xử lý xung đột phiên bản 3 chiều và trực quan hóa **Knowledge Graph** bằng **Google Gemini AI + Cytoscape.js**.

## Kiến trúc tổng thể

1. **Local-First Storage (`src/db/`):**
   - Toàn bộ thư mục, ghi chú Markdown, hàng đợi xung đột (`conflicts`), bộ nhớ đệm đồ thị (`graphCache`) và cấu hình thiết bị lưu bền vững trên trình duyệt qua **Dexie.js / IndexedDB**.
   - Hoạt động độc lập không cần đăng nhập; hỗ trợ sao lưu/khôi phục JSON và tạo nhanh 5 ghi chú mẫu liên kết chéo.
2. **Ghép nối & Mã hóa đầu-cuối (`src/crypto/`):**
   - Mã ghép nối 10 ký tự dạng `XXXXX-XXXXX` (bảng ký tự chống nhầm lẫn 32 ký tự).
   - Chia sẻ qua URL fragment `#pair=XXXXX-XXXXX` nên trình duyệt **không gửi mã bí mật lên server HTTP log**.
   - Dẫn xuất `roomHash` (`SHA-256`) và khóa `AES-GCM` 256-bit (`PBKDF2-SHA256`, 100.000 vòng) hoàn toàn bằng **Web Crypto API**.
3. **Đồng bộ P2P & Hộp thư E2EE (`src/sync/`):**
   - **WebRTC DataChannel (`meshnote-sync`):** Signaling Presence + Broadcast qua Supabase Realtime; quy tắc chống xung đột bắt tay (glare prevention) theo `localDeviceId < remoteDeviceId`; chia mảnh UTF-8 tối đa 16 KB/khung tin.
   - **NAT Fallback (8 giây) & E2EE Mailbox:** Nếu peer đang tắt hoặc WebRTC không mở sau 8 giây, hệ thống tự động mã hóa bản cập nhật bằng `AES-256-GCM` và đẩy vào bảng `sync_mailbox` trên Supabase; thiết bị nhận kéo về, giải mã, trộn dữ liệu rồi xóa bản ghi tạm.
   - **3-Way Causal Merge:** Theo dõi `baseHash` và tối đa 30 `ancestorHashes` để tự fast-forward các chuỗi sửa đổi tuần tự/luân phiên và phát hiện đúng các xung đột thực sự với 3 lựa chọn: *Giữ bản máy này*, *Lấy bản thiết bị kia*, *Giữ cả hai bản*.
4. **AI Knowledge Graph (`api/analyze-graph.ts`, `src/graph/`):**
   - Vercel Serverless Function gọi `gemini-2.5-flash` (chỉ gửi khi người dùng bấm nút phân tích; giới hạn 50 ghi chú / 40.000 ký tự).
   - Tự động chuyển sang bộ trích xuất cục bộ (`localExtractor.ts` từ `[[wikilink]]`, `#tag`, thư mục chung và từ khóa) khi ngoại tuyến, hết quota hoặc chưa có API key.
   - Hiển thị đồ thị tương tác lực đẩy (`cose`) bằng **Cytoscape.js**.

## Cấu trúc thư mục chính

```text
api/analyze-graph.ts          # Vercel Serverless Function gọi Gemini 2.5 Flash
supabase/schema.sql           # Bảng sync_mailbox, index và RLS policies
src/
├── crypto/                   # Mã ghép nối & Web Crypto (SHA-256, PBKDF2, AES-GCM)
├── db/                       # Dexie IndexedDB schema, CRUD, JSON backup, 5 ghi chú mẫu
├── sync/                     # Chunking 16KB, 3-way merge, WebRTC, E2EE Mailbox, Coordinator
├── graph/                    # Service gọi AI + bộ trích xuất đồ thị cục bộ
├── components/               # TopBar, NotesWorkspace, MarkdownEditor, KnowledgeGraphView, SyncModal, SettingsModal
└── types/                    # Kiểu dữ liệu TypeScript dùng chung
```

## Cài đặt & Chạy cục bộ (Local Development)

Yêu cầu: **Node.js v22+** và **npm**.

```bash
npm install
npm run dev
```

Mở trình duyệt tại địa chỉ Vite hiển thị (mặc định `http://localhost:5173`). Khi chưa cấu hình biến môi trường Supabase, ứng dụng tự chạy ở **Chế độ Cục bộ (Local-first)** đầy đủ ghi chú và đồ thị cục bộ.

### Chạy kiểm thử & build

```bash
npm test -- --run
npx tsc --noEmit
npm run build
```

## Cấu hình Supabase (`supabase/schema.sql` + Realtime)

1. Tạo một dự án mới trên [Supabase](https://supabase.com/) (Free tier).
2. Vào **SQL Editor** trên Supabase Dashboard, dán toàn bộ nội dung tệp `supabase/schema.sql` và bấm **Run** để tạo:
   - Bảng `public.sync_mailbox` và chỉ mục `idx_sync_mailbox_room_created`.
   - Row Level Security (`RLS`) kèm 3 policy cho `anon` (`room_hash` đúng 64 ký tự, `ciphertext <= 500000`, `iv <= 64`).
3. Vào **Project Settings → API** để lấy `Project URL` (`VITE_SUPABASE_URL`) và `anon public key` (`VITE_SUPABASE_ANON_KEY`).
4. Đảm bảo **Realtime** đang bật trên dự án Supabase (kênh Signaling dùng Realtime Presence & Broadcast theo `signaling:${roomHash}`).

## Triển khai trên Vercel

1. Đẩy mã nguồn lên GitHub và import dự án vào [Vercel](https://vercel.com/).
2. Cấu hình các biến môi trường (**Environment Variables**) trên Vercel (tham khảo `.env.example`):

| Biến môi trường | Bắt buộc | Mô tả |
|---|---|---|
| `VITE_SUPABASE_URL` | Có (để bật P2P/Mailbox) | URL dự án Supabase |
| `VITE_SUPABASE_ANON_KEY` | Có (để bật P2P/Mailbox) | Supabase `anon` public key |
| `GEMINI_API_KEY` | Tùy chọn | API key Google AI Studio cho `/api/analyze-graph` (người dùng cũng có thể tự nhập key riêng trong **Cài đặt**) |
| `VITE_TURN_URL` | Tùy chọn | URL TURN server (vd `turn:example.com:3478`) nếu cần vượt Symmetric NAT nghiêm ngặt |
| `VITE_TURN_USERNAME` | Tùy chọn | Tên đăng nhập TURN server |
| `VITE_TURN_CREDENTIAL` | Tùy chọn | Mật khẩu / credential TURN server |

3. Bấm **Deploy**. Tệp `vercel.json` đã cấu hình sẵn SPA rewrite cho mọi đường dẫn ngoài `/api/*`.

## Kịch bản Demo 2 Thiết bị (5 bước)

1. **Chế độ độc lập (Local-first):** Mở ứng dụng trên Laptop (chưa ghép nối) → bấm **Tạo 5 ghi chú mẫu** hoặc tạo thư mục/ghi chú Markdown mới, gắn `#tag` → bấm `F5` tải lại trang hoặc ngắt mạng để xác nhận dữ liệu vẫn còn nguyên trong `IndexedDB`.
2. **Đồng bộ P2P trực tiếp trên 2 thiết bị:** Mở biểu tượng trạng thái trên thanh trên cùng → tab **Ghép nối & QR** → bấm **Tạo mã ghép nối & QR** → dùng điện thoại quét mã QR (mở `#pair=XXXXX-XXXXX`) → xem tab **Nhật ký mạng** hiển thị quá trình `Presence`, `SDP Offer/Answer`, `ICE Candidate` và `DataChannel` mở → sửa ghi chú trên Laptop và thấy cập nhật tức thì trên Điện thoại.
3. **Phát hiện & Xử lý xung đột:** Tạm tắt mạng trên cả hai thiết bị → sửa cùng một ghi chú với hai nội dung khác nhau trên Laptop và Điện thoại → bật lại mạng → quan sát huy hiệu **Xung đột (1)** trên thanh trên cùng → mở tab **Xử lý xung đột**, so sánh song song hai bản và chọn **Giữ cả hai bản** (hoặc *Giữ bản máy này* / *Lấy bản thiết bị kia*).
4. **Đồng bộ lệch giờ qua Hộp thư E2EE:** Đóng hoàn toàn tab trình duyệt trên Điện thoại → tạo hoặc sửa một ghi chú trên Laptop → kiểm tra bảng `sync_mailbox` trên Supabase Dashboard để xác nhận chỉ lưu `iv` và `ciphertext` đã mã hóa → đóng Laptop → mở lại ứng dụng trên Điện thoại → Điện thoại tự kéo về, giải mã nội dung đúng và xóa bản ghi tạm khỏi `sync_mailbox`.
5. **AI Knowledge Graph (`Cytoscape.js`):** Chuyển sang tab **Đồ thị tri thức** → bấm **Phân tích Knowledge Graph (AI)** → quan sát đồ thị lực đẩy phân biệt node ghi chú và node khái niệm, tìm kiếm/lọc node và bấm **Mở ghi chú** để nhảy về trình soạn thảo. Thử ngắt mạng hoặc không đặt API key và phân tích lại để kiểm chứng chế độ **Phân tích cục bộ (Offline/Fallback)**.
