# 📲 Hyu Multiverse — App Android Gốc (`.APK`)

Thư mục này chứa mã nguồn dự án Android gốc (**Kotlin + Gradle**, `minSdk 24` / `targetSdk 35`, `v1.2.0`) đóng gói toàn bộ web **Hyu Multiverse** thành file cài đặt **`HyuMultiverse.apk`** với giao diện native **Frosted Cinema + Android 15 Edge-to-Edge**:

- **Mặc định Frosted Cinema sáng pastel (`cinema-light`) & đồng bộ 6 chủ đề (`HyuAndroidBridge` + `SharedPreferences`)**: Khởi động lạnh bằng nền sáng `#EEF1FB` với thanh trạng thái/điều hướng sáng (`windowLightStatusBar = true`, `windowLightNavigationBar = true`) không chớp tối; đồng bộ thời gian thực đầy đủ `cinema-light` (`#EEF1FB`), `cinema-dark` (`#0F0F11`), `cotton-dark` (`#0A162E`), `cotton-light` (`#ECF5FF`), `midnight`, `light` (và `ash`) giữa web và toàn bộ giao diện native (splash, thẻ ngoại tuyến, thanh OAuth, icon thanh hệ thống). Lưu chủ đề gần nhất trong `SharedPreferences` để tôn trọng lựa chọn Dark/Cotton Candy của người dùng ở lần mở sau.
- **Android 15 (`targetSdk 35`) True Edge-to-Edge (`WindowInsetsCompat`)**: Gọi `WindowCompat.setDecorFitsSystemWindows(window, false)` kết hợp `WindowInsetsCompat` xử lý chính xác `systemBars`, `displayCutout` và `ime`:
  - Thanh top pill của web luôn nằm gọn dưới tai thỏ/nốt ruồi; Magic Dock luôn nằm gọn trên thanh cử chỉ; mở bàn phím IME tự động đẩy ô nhập liệu lên mượt mà.
  - Màn hình chờ **Frosted Cinema** & thẻ mất mạng kính mờ tràn nền 100% edge-to-edge trong khi nội dung bên trong vẫn nằm trọn trong vùng an toàn.
  - Thanh tải trang 3dp chạy dải gradient Frosted Cinema (`#5B4CF0` → `#8F5CF7` → `#EC5F9B`).
- **Chống OEM Force-Dark, khóa zoom & tải bản web mới tức thì**:
  - Tắt hoàn toàn `ALGORITHMIC_DARKENING` / `FORCE_DARK` trên cả WebView chính và popup OAuth (không bị MIUI/OneUI/Android 13+ tự đảo màu).
  - Khóa zoom pinch và giới hạn cỡ chữ hệ thống (`textZoom` trong khoảng `90–110%`) giữ bố cục di động luôn cân đối.
  - Cơ chế **Smart Cache Freshness**: khi có mạng hợp lệ sẽ nạp tài liệu chính với `LOAD_NO_CACHE` rồi chuyển ngay về `LOAD_DEFAULT` tại `onPageCommitVisible` để vừa nhận bản deploy GitHub Pages mới nhất vừa giữ tốc độ tài nguyên phụ; khi ngoại tuyến tự dùng `LOAD_CACHE_ELSE_NETWORK`.
  - Bắt trọn lỗi HTTP 5xx (gồm `503 Offline` từ Service Worker) để hiển thị thẻ ngoại tuyến kính mờ kèm chẩn đoán mạng & nút pill độ tương phản cao, đồng thời có watchdog `4.5s` bảo vệ splash không bao giờ kẹt.
- **Đăng nhập Google / Firebase OAuth mượt ngay trong app**: Cửa sổ OAuth overlay nội bộ (`onCreateWindow` / `onCloseWindow`) giữ nguyên `window.opener` cho `signInWithPopup`, nút đóng chạm chuẩn `48dp × 48dp`, hỗ trợ điều hướng Back bên trong popup trước khi đóng, tự xử lý lỗi tải popup sạch sẽ, và tách liên kết ngoài sang **Chrome Custom Tabs** đúng tông màu hiện tại.
- **Xem video YouTube xoay ngang toàn màn hình tràn viền**: Hỗ trợ `shortEdges` cutout (`values-v28`), tự giữ sáng màn hình (`FLAG_KEEP_SCREEN_ON`), loại bỏ poster xám mặc định (`getDefaultVideoPoster`), và khôi phục trọn vẹn insets + màu thanh hệ thống khi thoát fullscreen.
- **Nút Back thông minh & vòng đời chuẩn**: Ưu tiên thoát fullscreen → quay lại/đóng cửa sổ OAuth → thoát gọn khi đang ở thẻ ngoại tuyến → đóng modal web (`window.hyuHandleNativeBack()`) → quay lại lịch sử trang → nhấn 2 lần mới thoát app. Đồng bộ đầy đủ `onResume()` / `onPause()` / `onDestroy()`.
- Kết nối trực tiếp với web live `https://hyuquang.github.io/truyen/` nên mọi tính năng mới trên web sẽ **tự cập nhật mà không cần cài lại file APK**!

---

## ⚡ Cách kích hoạt GitHub Actions tự build file `HyuMultiverse.apk` (15 giây — làm 1 lần duy nhất)

1. Mở file mẫu [`android-app/github-workflow-build-apk.yml`](./github-workflow-build-apk.yml) → bấm nút **Copy raw file** (biểu tượng sao chép góc phải trên).
2. Bấm link tạo nhanh file workflow tại đây:
   👉 https://github.com/HyuQuang/truyen/new/main?filename=.github/workflows/build-android-apk.yml
3. **Dán (Ctrl+V)** nội dung vừa copy vào ô soạn thảo → bấm **Commit changes...** → **Commit changes**.
4. Chờ khoảng **2 phút**, GitHub Actions sẽ tự biên dịch, ký số và phát hành file cài đặt trực tiếp tại:
   👉 https://github.com/HyuQuang/truyen/releases/latest/download/HyuMultiverse.apk

*(Ngoài ra, nếu bạn muốn build thủ công bằng Android Studio trên máy tính: mở trực tiếp thư mục `android-app/` này trong Android Studio rồi chọn **Build → Build Bundle(s) / APK(s) → Build APK(s)**).*
