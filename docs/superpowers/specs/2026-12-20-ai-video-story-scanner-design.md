# Thiết Kế Tính Năng: AI Quét Video/Bình Luận + Xác Thực Tên Truyện + Kho Tổng Hợp Truyện & Gom Video Cùng Bộ

**Ngày:** 2026-12-20  
**Dự án:** Hyu Multiverse (`https://hyuquang.github.io/truyen/`)  
**Phạm vi:** Tích hợp Google Gemini (`gemini-2.5-flash` / `gemini-2.5-flash-lite`) trực tiếp từ trình duyệt (CORS HTTP 200 từ `hyuquang.github.io`) với **xác thực tên truyện thật 2 lớp**, **Kho Tổng Hợp Truyện (`story_hub`)**, **chế độ Tổng Hợp Nhanh & Gom Nhóm video cùng tên truyện**, và hiển thị đầy đủ trong **Video Modal**.

---

## 1. Yêu cầu cốt lõi đã chốt
1. **AI Quét cả 2 chế độ + Xem trực tiếp Video:**
   - **Chế độ 1 (Trong Video Modal):** Tự động hoặc bấm nút **`✨ AI Quét Cmt`** / **`🎬 AI Xem Video`** ngay trong hộp `#modalStoryCardSlot` khi bấm mở video.
   - **Chế độ 2 (Quét hàng loạt theo kho — `#aiScannerModalOverlay`):** Hỗ trợ 3 mức (`⚡ Thông minh: Chữ+Cmt rồi tự xem video ca khó`, `📝 Chỉ Mô tả & Bình luận`, `🎬 Luôn xem trực tiếp Video 0–120s + Mô tả + Bình luận`), có thanh tiến trình, nhật ký trực tiếp, tạm dừng/tiếp tục, giãn nhịp chống `429`.
2. **Xác thực tên truyện thật trước khi giữ lại (2 lớp):**
   - **Lớp 1 (Gemini Structured Verification):** Trả JSON bắt buộc có `is_real_story_title: boolean`, `story_name`, `alt_names`, `confidence` (`high`/`medium`/`low`), `evidence`, `rejection_reason`, `direct_links`. Prompt yêu cầu loại bỏ tuyệt đối câu clickbait, câu mô tả nhân vật/tình tiết, tên kênh review.
   - **Lớp 2 (Bộ lọc chống clickbait + Kiểm chứng AniList):** Hàm `isPlausibleRealStoryTitle()` lọc bỏ các chuỗi câu tóm tắt dài kiểu `"Xuyên không thành ... bị ... không ngờ ..."`; kiểm chứng chéo AniList để gắn huy hiệu `✓ Xác thực AniList` + lấy ảnh bìa, trạng thái, link gốc. Chỉ các kết quả đạt xác thực (`verified === true`) mới được giữ lại và đưa vào Kho Tổng Hợp Truyện.
3. **Kho riêng `📖 Kho Tổng Hợp Truyện` (`story_hub`):**
   - Mục riêng trên Sidebar (`#nav-story_hub`), Guild Rail (`#guild-stories`), và Trang Chủ với badge tổng số bộ truyện đã tổng hợp.
   - Tự động **gom nhóm toàn bộ các video có cùng tên truyện** (khớp không dấu & khớp chéo `altNames` Việt/Anh/Romaji/Nhật/Hàn) xuyên suốt tất cả các kho video!
   - Có **⚡ Tổng Hợp Nhanh** (quét 0ms toàn bộ ghim tay + kết quả AI + mô tả đã cache + trích xuất tiêu đề rõ tên để lập chỉ mục tức thì không tốn quota AI), **🤖 AI Quét & Xác Thực Cả Kho**, lọc theo kho / trạng thái xác thực / nhiều video cùng bộ, và xem danh sách toàn bộ video của từng bộ truyện.
4. **Hiện tên truyện & Video cùng bộ ngay trong Video Modal + Chế độ Gom Truyện ngay trong kho video:**
   - Trong `#modalVideoOverlay`: hiện hộp `#modalStoryCardSlot` gồm Tên truyện đã xác thực, bằng chứng AI, link sạch + AniList + đọc nhanh, **và danh sách/nút chuyển nhanh các video khác cùng tên truyện** nếu có!
   - Trong kho video: thêm chế độ xem **`📚 Gom Truyện`** ngay cạnh `Lưới` / `Danh sách` để phân loại và gộp các video có cùng tên truyện ngay tại chỗ.
5. **Bảo mật & Bền vững:**
   - `Gemini API Key` chỉ lưu ở `localStorage` máy người dùng (tuyệt đối không đẩy lên Firebase RTDB `.read: true`).
   - Kết quả AI đã xác thực lưu vĩnh viễn vào `localStorage` + Firebase RTDB `aiStoryCache/{vidId}` (mỗi video chỉ cần quét đúng 1 lần!).

---

## 2. Kiến trúc tệp
- **Tạo mới:** `js/ai-story-scanner.js` (`window.HyuAiScanner`) — quản lý Gemini API Key, gọi Gemini REST (text & multimodal YouTube `file_data` + `video_metadata`), xác thực 2 lớp, cache `aiStoryCache`, bộ gom nhóm & chỉ mục truyện (`buildAggregatedStoryCatalog`), và công cụ Tổng Hợp Nhanh (`runQuickStoryAggregation`).
- **Cập nhật:**
  - `js/story-extractor.js`: tích hợp tầng ưu tiên **Tầng 1 (Kết quả AI đã xác thực)** ngay sau Ghim thủ công, chuẩn hóa khóa tên truyện (`normalizeStoryMatchKey`), thêm bộ kiểm tra `isPlausibleRealStoryTitle`.
  - `index.html`: thêm `#nav-story_hub` (Sidebar), `#guild-stories` (Guild Rail), nút `🤖 AI Quét Tên` (Hero Actions), nút `📚 Gom Truyện` (View Switcher), modal `#aiScannerModalOverlay`, và `<script src="./js/ai-story-scanner.js?v=1">`.
  - `css/discord-v2.css`: style matte Discord cho Kho Tổng Hợp Truyện (`story_hub`), thẻ bộ truyện gom nhóm, modal AI Scanner, chế độ Gom Truyện trong kho video, và dải Video cùng bộ trong Video Modal.
  - `js/app.js`: đồng bộ Firebase `aiStoryCache`, tích hợp `switchRepo('story_hub')` / `renderStoryHubPage()`, chế độ `currentView === 'grouped'`, nút AI trong Video Modal + dải video cùng truyện, và điều khiển Batch Scanner.
