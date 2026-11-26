import { createFolder, createNote, db, type MeshNoteDB } from './database';

interface SampleNoteSpec {
  folderKey: 'p2p' | 'knowledge';
  title: string;
  tags: string[];
  content: string;
}

const SAMPLE_NOTES: SampleNoteSpec[] = [
  {
    folderKey: 'p2p',
    title: 'Đồng bộ WebRTC P2P',
    tags: ['webrtc', 'p2p', 'sync'],
    content: `# Đồng bộ WebRTC P2P

MeshNote sử dụng **WebRTC DataChannel** để truyền ghi chú trực tiếp giữa các thiết bị trong cùng mạng hoặc qua Internet mà không cần lưu dữ liệu rõ trên máy chủ trung tâm.

## Luồng kết nối
1. Hai thiết bị nhập chung mã ghép đôi và tính \`roomHash\` bằng SHA-256.
2. Kênh signaling trao đổi SDP Offer/Answer và ICE candidate đã được bọc qua [[Mã hóa đầu cuối E2EE]].
3. Khi DataChannel mở, hai bên đối chiếu bảng tóm tắt ghi chú từ [[Lưu trữ cục bộ IndexedDB]].

## Xử lý khi ngoại tuyến
Nếu một thiết bị ngoại tuyến, gói thay đổi đã mã hóa được gửi tạm vào hộp thư đồng bộ và kiểm tra xung đột theo [[Xử lý xung đột phiên bản]].

#webrtc #p2p #sync`,
  },
  {
    folderKey: 'p2p',
    title: 'Mã hóa đầu cuối E2EE',
    tags: ['e2ee', 'crypto', 'security'],
    content: `# Mã hóa đầu cuối E2EE

Mọi thông điệp signaling, gói đồng bộ trong hộp thư và dữ liệu truyền qua [[Đồng bộ WebRTC P2P]] đều được bảo vệ bằng **AES-256-GCM**.

## Dẫn xuất khóa từ mã ghép đôi
- Mã ghép đôi (dạng \`MESH-XXXX-XXXX\`) được chuẩn hóa trước khi băm.
- \`deriveRoomHash\` tạo định danh phòng 64 ký tự hex để máy chủ không biết mã gốc.
- \`deriveAesKey\` dùng **PBKDF2-SHA256** (100.000 vòng) để sinh khóa mã hóa đối xứng.

## Tính toàn vẹn nội dung
Mỗi ghi chú trong [[Lưu trữ cục bộ IndexedDB]] đều được tính \`contentHash\` nhằm phát hiện thay đổi và hỗ trợ [[Xử lý xung đột phiên bản]].

#e2ee #crypto #security`,
  },
  {
    folderKey: 'p2p',
    title: 'Xử lý xung đột phiên bản',
    tags: ['conflict', 'sync', 'merge'],
    content: `# Xử lý xung đột phiên bản

Khi hai thiết bị chỉnh sửa cùng một ghi chú ngoại tuyến trước khi kết nối lại qua [[Đồng bộ WebRTC P2P]], hệ thống cần phân biệt cập nhật nối tiếp với xung đột thực sự.

## Chuỗi lịch sử ancestorHashes
- Mỗi lần chỉnh sửa hoặc xóa mềm, \`contentHash\` cũ được lưu vào \`ancestorHashes\` (tối đa 30 băm gần nhất).
- Nếu băm gốc của bản từ xa nằm trong \`ancestorHashes\` của bản cục bộ (hoặc ngược lại), hệ thống tự động nhận diện **fast-forward** mà không làm phiền người dùng.
- Nếu hai nhánh rẽ độc lập, bản ghi xung đột được lưu vào [[Lưu trữ cục bộ IndexedDB]] để người dùng chọn *Giữ bản máy này*, *Giữ bản từ xa*, hoặc *Giữ cả hai*.

Xem thêm mối liên hệ khái niệm trong [[Đồ thị tri thức Knowledge Graph]].

#conflict #sync #merge`,
  },
  {
    folderKey: 'knowledge',
    title: 'Lưu trữ cục bộ IndexedDB',
    tags: ['indexeddb', 'dexie', 'offline'],
    content: `# Lưu trữ cục bộ IndexedDB

MeshNote áp dụng triết lý **Local-First**: toàn bộ thư mục, ghi chú, hàng đợi xung đột và bộ nhớ đệm đồ thị đều lưu trực tiếp trên trình duyệt thông qua **Dexie / IndexedDB**.

## Các bảng dữ liệu chính
- \`folders\` & \`notes\`: lưu trạng thái nội dung, \`version\`, \`deletedAt\` (tombstone) và \`syncStatus\`.
- \`conflicts\`: giữ snapshot hai phía khi [[Xử lý xung đột phiên bản]] phát hiện chỉnh sửa song song.
- \`graphCache\`: lưu kết quả phân tích của [[Đồ thị tri thức Knowledge Graph]] để mở lại tức thì.

## Sao lưu & Di chuyển
Người dùng có thể xuất toàn bộ không gian làm việc ra JSON hoặc nhập lại bất kỳ lúc nào mà không phụ thuộc máy chủ, đồng thời kết hợp [[Mã hóa đầu cuối E2EE]] khi đồng bộ.

#indexeddb #dexie #offline`,
  },
  {
    folderKey: 'knowledge',
    title: 'Đồ thị tri thức Knowledge Graph',
    tags: ['knowledge-graph', 'ai', 'wikilinks'],
    content: `# Đồ thị tri thức Knowledge Graph

Đồ thị tri thức giúp trực quan hóa mạng lưới ý tưởng từ các ghi chú lưu trong [[Lưu trữ cục bộ IndexedDB]].

## Hai chế độ xây dựng đồ thị
1. **Phân tích ngữ nghĩa bằng Gemini AI**: trích xuất các khái niệm cốt lõi và quan hệ ngữ nghĩa giữa các ghi chú như [[Đồng bộ WebRTC P2P]] và [[Mã hóa đầu cuối E2EE]].
2. **Chế độ dự phòng ngoại tuyến (Local Fallback)**: tự động phân tích liên kết \`[[wikilink]]\`, \`#tag\` và từ khóa chung ngay trên trình duyệt khi không có khóa API hoặc mất mạng.

Kết quả được lưu đệm theo dấu vân tay dữ liệu để tránh phân tích lại không cần thiết sau mỗi lần [[Xử lý xung đột phiên bản]].

#knowledge-graph #ai #wikilinks`,
  },
];

/**
 * Seeds 2 Vietnamese folders and 5 interlinked sample notes when no active notes exist.
 */
export async function seedSampleNotes(
  database: MeshNoteDB = db
): Promise<number> {
  const activeCount = await database.notes
    .filter((note) => note.deletedAt === null)
    .count();
  if (activeCount > 0) {
    return 0;
  }

  const p2pFolder = await createFolder('Mạng P2P & Bảo mật', database);
  const knowledgeFolder = await createFolder(
    'Lưu trữ & Đồ thị tri thức',
    database
  );

  const folderIds = {
    p2p: p2pFolder.id,
    knowledge: knowledgeFolder.id,
  };

  for (const spec of SAMPLE_NOTES) {
    await createNote(
      {
        folderId: folderIds[spec.folderKey],
        title: spec.title,
        content: spec.content,
        tags: spec.tags,
      },
      database
    );
  }

  return SAMPLE_NOTES.length;
}
