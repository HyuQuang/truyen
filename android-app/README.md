# 📲 Hyu Multiverse — App Android Gốc (`.APK`)

Thư mục này chứa mã nguồn dự án Android gốc (**Kotlin + Gradle**, `minSdk 24` / `targetSdk 35`) đóng gói toàn bộ web **Hyu Multiverse** thành file cài đặt **`HyuMultiverse.apk`** với giao diện native **Atelier Obsidian & Warm Paper Studio** (bảng màu Flexoki chuẩn đọc lâu):

- **Đồng bộ màu thanh hệ thống thời gian thực (`HyuAndroidBridge`)**: Tự động đổi màu Status Bar, Navigation Bar, độ tương phản icon sáng/tối (`WindowInsetsControllerCompat`) và thanh tải trang 3dp theo 4 chủ đề của web (`onyx` `#100F0F`, `ash` `#1C1B1A`, `midnight` `#0A1018`, `light` `#FFFCF0`).
- **Màn hình chờ (Splash Screen) & màn hình mất mạng nâng cấp**: Khung logo bo tròn nổi trên nền Obsidian `#100F0F`, thanh tải mượt tint Cyan `#3AA99F`, hiệu ứng mờ dần 260ms khi trang vẽ xong khung hình đầu tiên, cùng thẻ báo lỗi ngoại tuyến hiển thị chẩn đoán kết nối trực tiếp và nút pill **Thử tải lại**.
- **Đăng nhập Google / Firebase OAuth mượt ngay trong app**: Cửa sổ OAuth overlay nội bộ (`onCreateWindow` / `onCloseWindow`) giữ nguyên `window.opener` cho `signInWithPopup`, tự đóng sau khi đăng nhập xong hoặc khi nhấn nút Back/Đóng, đồng thời tách sạch liên kết ngoài sang **Chrome Custom Tabs** cùng tông màu chủ đề hiện tại.
- **Xem video YouTube xoay ngang toàn màn hình** (`onShowCustomView` / `onHideCustomView`) và tự khôi phục đúng màu icon thanh trạng thái khi thoát fullscreen.
- **Nút Back thông minh**: Ưu tiên thoát fullscreen → đóng cửa sổ đăng nhập OAuth → đóng hộp thoại/modal web (`window.hyuHandleNativeBack()`) → quay lại lịch sử trang → nhấn 2 lần mới thoát app.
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
