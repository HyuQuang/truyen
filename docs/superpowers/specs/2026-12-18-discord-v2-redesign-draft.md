# Bản Thảo Thiết Kế & Tối Ưu Toàn Diện — Hyu Multiverse v2 (Discord Authentic + Motion Studio)

> **Trạng thái:** Bản thảo (Draft) chờ duyệt trước khi viết kế hoạch triển khai và chỉnh sửa code.

---

## 1. Chẩn Đoán Thực Tế Web Hiện Tại (Đo Bằng Chrome DevTools)

### A. 5 Nguyên Nhân Gây Cảm Giác "Nhựa / Kiểu AI"
| Chỉ số đo được | Thực tế hiện tại | Vì sao trông bị "nhựa / AI" | Cách Discord thật làm |
| :--- | :--- | :--- | :--- |
| **Gradient nền & nút** | **54** `linear/radial-gradient` | Nút, nền, tiêu đề bóng loáng cyan–tím trên nền xanh navy `#06080e` | Bề mặt **lì (matte)** màu than trung tính (`#121214` → `#1A1B1E` → `#2B2D31` → `#313338`) |
| **Hào quang phát sáng** | **34** `box-shadow` neon | Khung nào cũng phát sáng xanh/đỏ/tím gây rối mắt | Viền siêu mảnh `1px solid rgba(255,255,255,0.06)`, đổ bóng trung tính |
| **Kính mờ lạm dụng** | **18** `backdrop-filter: blur()` | Nặng GPU khi cuộn và làm đục bề mặt nội dung | Chỉ dùng mờ nhẹ cho Popout/Modal nổi |
| **Icon / Emoji** | **116** emoji đủ màu trong HTML | Emoji hệ điều hành thiếu đồng bộ, sặc sỡ | Bộ **SVG nét mảnh 1 màu đồng bộ** (Lucide / Discord style) |
| **Bố cục tổng thể** | 3 cột thiếu Server Rail & Topbar | Thiếu Server Rail tròn bên trái (`72px`) và Topbar cố định (`48px`) | Bố cục **4 vùng chuẩn Discord Desktop**: Server Rail (`72px`) + Channel List (`240px`) + Topbar (`48px`) + Stage + Member Rail (`248px`) |

### B. 4 Nút Thắt Hiệu Năng (Đo Trên Kho 1,241 Video)
| Thông số đo thực tế | Giá trị hiện tại | Mục tiêu 60fps | Nguyên nhân gốc |
| :--- | :--- | :--- | :--- |
| **Dung lượng `index.html`** | **1.71 MB** (12,189 dòng) | `< 35 KB` HTML | Nhồi `1.21 MB` JSON tĩnh trong file HTML |
| **Số DOM nodes mở 1 kho** | **26,526 nodes** (~35,000 ở kho Anime) | `< 1,200 nodes` | `renderCurrentRepo()` đổ hết 1,241–1,633 thẻ vào DOM cùng 1 lúc |
| **Thời gian chuyển kho** | **105 ms** khóa luồng chính | `< 12 ms` | Không phân lô render & không dùng `DocumentFragment` |
| **Tìm kiếm trong kho** | Re-render 1,241 thẻ mỗi phím bấm | `< 3 ms` (Debounce `120ms`) | Chưa có debounce và chưa pre-index chuỗi không dấu |

---

## 2. So Sánh 3 Phương Án

1. **Phương án A (Chỉ đổi CSS trên 1 file `index.html`):** Nhanh nhưng vẫn giữ nguyên 1.71 MB & 26,526 DOM nodes, dễ khựng khi chạy cùng hiệu ứng chuyển động.
2. **Phương án B (KHUYÊN DÙNG ⭐ — Discord Desktop Authentic + Modular Static + GPU Motion Studio):** Tách sạch thành `index.html` (~28 KB) + `css/discord-core.css` + `css/motion-fx.css` + `js/fx-engine.js` + `js/app-core.js` + `data/default-repos.json` (lazy-load). Vẫn chạy **100% tĩnh trên GitHub Pages** không cần server/build tool, giảm 20x DOM nodes, lột xác chuẩn Discord 4 vùng, tích hợp Studio Hiệu Ứng 60fps.
3. **Phương án C (Viết lại bằng React + Vite + Framer Motion):** Nặng bundle & phức tạp hóa quy trình deploy GitHub Pages không cần thiết.

---

## 3. Thiết Kế Chi Tiết Phương Án B

### 3.1. Giao Diện Chuẩn Discord Desktop (4 Vùng)
- **Server Rail (`72px`):** Logo `H▶` + các cụm biểu tượng tròn `48×48` có vạch trắng chỉ báo bên trái & hiệu ứng biến hình tròn → bo vuông `16px` + nút `+` xanh lá tạo kho mới.
- **Channel Sidebar (`240px`):** Nhóm thu gọn/mở rộng (`KHO VIDEO`, `KHO TRUYỆN`, `CÔNG CỤ`) dùng SVG nét mảnh + **User Panel Dock (`52px`)** ở đáy.
- **Top Header Bar (`48px`):** `# tên-kho` + thống kê nhanh + thanh tìm kiếm + nút Đồng bộ + nút **✨ FX Studio** + nút **👥 Kênh Live**.
- **3 Bảng màu chuẩn Discord:** Onyx (`#121214 / #1A1B1E / #222327`), Ash (`#1E1F22 / #2B2D31 / #313338`), Midnight (`#090A0F / #111218 / #161820`); nhấn Blurple `#5865F2`, Green `#23A55A`, Red `#DA373C`.
- **Cột phải Member Rail (`248px`):** Giữ toàn bộ tính năng Live + Popout Discord + Trang Kênh 5 tab cuộn vô hạn + Tìm kiếm không dấu xuyên kho; nâng cấp thêm **Nameplate gradient mảnh** cho kênh LIVE & Top kênh.

### 3.2. Studio Hiệu Ứng Chuyển Động 60fps (`js/fx-engine.js` + `css/motion-fx.css`)
- **Scroll-Driven Parallax & Ambient Artwork:** Ảnh bìa Parallax đa lớp GPU (`translate3d`) ở Đại Sảnh & Trang Kênh, nền Ambient chuyển sắc mượt theo nội dung khi lướt lên xuống, thanh tiến độ cuộn Blurple `2px`, Staggered Spring Reveal khi thẻ đi vào khung nhìn.
- **1 Canvas GPU Cho Hiệu Ứng Thời Tiết / Hạt Rơi (`pointer-events: none`):**
  - ❄️ Tuyết rơi 3 lớp bokeh có gió tương tác theo chuột
  - 🌸 Hoa anh đào rơi (Sakura) xoay 3D
  - ✨ Đom đóm / Bụi sao
  - 🌧️ Mưa đêm
  - 🚫 Tắt (0% GPU) — tự ngủ đông khi ẩn tab + FPS Guard tự giảm hạt nếu máy tụt dưới 40fps.
- **Hiệu Ứng Nhấp Chuột & Con Trỏ:** Click Ripple + Micro-Spark Burst (dùng Object Pool trên Canvas — 0 rác DOM), Cursor Spotlight Border (`--mx`, `--my`), 3D Micro-Tilt (`±2.5°`) cho Portal/Spotlight, tùy chọn vệt bụi sao theo chuột.
- **Bảng Điều Khiển `✨ Studio Hiệu Ứng`** ngay trên Topbar, lưu cài đặt tự động.

### 3.3. Tối Ưu Hiệu Năng 10x
- Lazy-load `data/default-repos.json` (chỉ tải khi chưa có dữ liệu Cloud).
- Chunked Infinite Render `40 card/lô` bằng `DocumentFragment` + `IntersectionObserver`.
- Debounced Search `120ms` + Pre-indexed chuỗi không dấu tiếng Việt.
- Loại bỏ `backdrop-filter` khỏi card cuộn + thêm `contain: layout style paint`.

---

## 4. Lộ Trình 5 Giai Đoạn
1. **Chặng 1:** Tách module (`css/`, `js/`, `data/`) + Chunked Infinite Render 40 card/lô + verify 10/10 E2E & benchmark.
2. **Chặng 2:** Lột xác giao diện chuẩn Discord Desktop 4 vùng + bộ SVG icon đồng bộ + 3 theme Onyx/Ash/Midnight.
3. **Chặng 3:** Scroll-Driven Parallax Showcase, Ambient Backdrop, và Staggered Spring Card Reveal.
4. **Chặng 4:** Canvas FX Engine (Tuyết rơi / Hoa anh đào / Đom đóm / Mưa đêm / Click Burst / Spotlight / Tilt / FPS Guard) + bảng Studio Hiệu Ứng.
5. **Chặng 5:** E2E test đầy đủ (Desktop + Mobile) + đo benchmark Trước/Sau + kiểm tra ảnh chụp thực tế + đẩy LIVE lên GitHub Pages.
