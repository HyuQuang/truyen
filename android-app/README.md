# 📲 Hyu Multiverse — App Android Gốc (`.APK`)

Thư mục này chứa mã nguồn dự án Android gốc (**Kotlin + Gradle**) đóng gói toàn bộ web **Hyu Multiverse** thành file cài đặt **`HyuMultiverse.apk`** với:
- Thanh trạng thái & thanh điều hướng tối chuẩn Discord (`#121214`)
- Màn hình chờ (Splash Screen) logo Hyu Multiverse riêng
- Xem video YouTube **xoay ngang toàn màn hình** (`onShowCustomView`)
- Nút **Back** thông minh: tự đóng hộp thoại/modal đang mở → thoát trang kênh → về Trang Chủ → nhấn 2 lần mới thoát app
- Tự mở link đọc truyện bên ngoài bằng **Chrome Custom Tabs** nền tối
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
