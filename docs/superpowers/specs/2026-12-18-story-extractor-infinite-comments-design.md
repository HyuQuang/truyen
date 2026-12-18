# Thiết Kế Tính Năng: Tự Động Lấy Tên & Link Truyện + Bình Luận Cuộn Vô Tận

**Ngày:** 2026-12-18  
**Dự án:** Hyu Multiverse (`https://hyuquang.github.io/truyen/`)  
**Phạm vi:** 2 nâng cấp trực tiếp trong khung chi tiết video (`Video Modal`) và cài đặt từng kho (`Repo Manager`).

---

## 1. Mục tiêu & Nguyên tắc (Intent & Constraints)

1. **Tự động lấy Tên & Link truyện cho một số kho chọn lọc:**
   - **Chỉ hiện khi bấm mở video** (bên trong `#modalVideoOverlay`), tuyệt đối không hiển thị lên thẻ lưới ngoài kho để giữ giao diện Discord gọn sạch.
   - **Bật/tắt độc lập theo từng kho** (lưu vào `repoMetaOverrides` / `customReposMeta` và đồng bộ Firebase Cloud).
   - **Kết hợp cả 2 nguồn + lọc sạch link rác:**
     - Trích xuất **Tên truyện** & **Link truyện thật** từ Mô tả YouTube và Bình luận (ưu tiên chủ kênh / bình luận trả lời hỏi tên), **chặn triệt để link rác** (Facebook, TikTok, Shopee/Affiliate, Donate, Discord, YouTube kênh/playlist, nhạc nền, email...).
     - Khi video chỉ có Tên truyện mà chưa có link đọc, tự động tra thêm thông tin & link chính chủ qua **AniList GraphQL API** (miễn phí, CORS `*`, không cần key) và dựng sẵn dãy nút 1-chạm tìm đọc trên web truyện (`Đọc Tiếng Việt`, `MangaDex`, `TruyenQQ`, `NetTruyen`) luôn sống kể cả khi web truyện đổi tên miền.
     - Hỗ trợ **Chỉnh sửa / Ghim thủ công** Tên & Link cho từng video (lưu vĩnh viễn vào `localStorage` + Firebase Cloud `/meta/videoStoryOverrides/{vidId}`).
2. **Cơ chế tải bình luận cuộn vô tận (Infinite Scroll Comments):**
   - Đồng bộ trải nghiệm giống hệt cơ chế tự tải video của Trang Kênh trên web ([`setupLiveChannelInfiniteScroll`](file:///home/huyquang/Desktop/website_truyen/js/app.js#L6928-L6949)).
   - Bỏ nút bấm thủ công `Tải thêm (+100)` / `Tải TẤT CẢ`; dùng `IntersectionObserver` (gắn `root` vào `.modal-container`) + listener `scroll` dự phòng để tự động tải trang bình luận kế tiếp và **append mượt vào cuối danh sách** không làm giật hay mất vị trí đọc.

---

## 2. Phương án triển khai & Lý do chọn (Approaches)

| Phương án | Ưu điểm | Nhược điểm | Kết luận |
| :--- | :--- | :--- | :--- |
| **A. Chỉ dùng Regex trên client + không gọi API tra cứu** | Nhanh, 0 request ngoài | Hơn 70% video review chỉ ghi tên truyện, không dán link → thiếu link đọc | Bỏ |
| **B. Dùng Backend crawler cào NetTruyen/TruyenQQ** | Lấy được trực tiếp link chapter | Không chạy được trên GitHub Pages tĩnh, web đọc truyện đổi domain & chặn bot liên tục | Bỏ |
| **C. Module tĩnh `js/story-extractor.js` (Regex đa tầng + Bộ lọc link rác + AniList CORS `*` + Smart VN Search Links + Cloud Override)** | 100% tĩnh trên GitHub Pages, lọc sạch link rác, có cả link thật trong video lẫn link tra cứu sống vĩnh viễn, sửa tay lưu Cloud, 0 độ trễ cho lần mở lại | Độ chính xác tên ở video clickbait không ghi mô tả phụ thuộc tiêu đề/bình luận (khắc phục bằng nút sửa tay 1 chạm) | **ĐƯỢC CHỌN** |

---

## 3. Thiết kế chi tiết

### 3.1. Công tắc bật/tắt theo từng kho (`autoExtractStory`)
- Thêm trường boolean `autoExtractStory` vào metadata kho video:
  - **Trong `⚙️ Cài Đặt Kho` (`#repoManagerModal`):** Thêm ô tick `"🔍 Tự động tách Tên & Link truyện khi bấm vào video trong kho này"` (chỉ hiện với kho loại `video`).
  - **Giá trị mặc định thông minh** (khi người dùng chưa chỉnh tay):
    - **BẬT mặc định** cho các kho truyện/review/anime (`manhua_review`, `manhua_short`, `ggggg`, `gggg_short` và các kho custom video có tên chứa `manhua`, `manhwa`, `manga`, `truyện`, `truyen`, `anime`, `gggg`, `review`, `audio`).
    - **TẮT mặc định** cho các kho video không liên quan (hoặc kho loại `comic` vốn đã có dữ liệu truyện sẵn).
  - Bật/tắt thay đổi được bất cứ lúc nào và đồng bộ ngay lên Firebase Cloud cùng `repoMetaOverrides` / `customReposMeta`.

### 3.2. Bộ máy tách Tên & Lọc Link Rác (`js/story-extractor.js`)
1. **Lọc link rác (`isSpamOrNonStoryUrl`):**
   - **Danh sách chặn cứng:** `facebook.com`, `fb.com`, `fb.watch`, `m.me`, `tiktok.com`, `vt.tiktok.com`, `instagram.com`, `twitter.com`, `x.com`, `youtube.com`, `youtu.be`, `discord.gg`, `discord.com`, `t.me`, `zalo.me`, `shopee`, `shope.ee`, `lazada`, `tiki.vn`, `sendo`, `accesstrade`, `isclix`, `wescan`, `playerduo`, `unghotoi`, `buymeacoffee`, `patreon`, `ko-fi`, `paypal`, `momo`, `vnpay`, `ncs.io`, `epidemicsound`, `spotify`, `soundcloud`, `creativecommons`, `google.com/policies`, `support.google`, `bit.ly` *(nếu nằm cùng dòng với từ khóa donate/shop/group/fanpage/tiktok/fb/liên hệ)*.
   - **Nhận diện link truyện ưu tiên cao:** URL hoặc ngữ cảnh quanh URL chứa từ khóa `truyen`, `manga`, `manhua`, `manhwa`, `comic`, `novel`, `webtoon`, `doc`, `chap`, `raw`, `mangadex`, `anilist`, `myanimelist`, `cuutruyen`, `nettruyen`, `truyenqq`, `cmanga`, `blogtruyen`, `metruyencv`, `truyenfull`, `wikidich`, `tangthuvien`, `comicride`, `mangaplus`, `webtoons`, `naver`, `kakaopage`, `ac.qq`.
2. **Tách Tên Truyện 4 tầng ưu tiên:**
   - **Tầng 0 (Ghim thủ công):** Dữ liệu người dùng tự sửa/lưu cho `vid_id` (lưu Cloud `/meta/videoStoryOverrides/{vidId}`).
   - **Tầng 1 (Mô tả YouTube):** Bắt nhãn tường minh (`Name Manga:`, `Manga Name:`, `Manga Recap:`, `Tên truyện:`, `Tên gốc:`, `Truyện:`, `Tóm tắt truyện:`, `Bộ truyện:`, `Tác phẩm:`, `Raw:`, `Title:`, dấu ngoặc `《...》`, `"..."` đi sau từ khóa truyện) + gom thêm dòng tên tiếng Anh/Nhật kế tiếp làm tên phụ (`altNames`).
   - **Tầng 2 (Bình luận YouTube):** Tự chạy lại sau khi bình luận trang 1 tải xong — quét bình luận của **chủ kênh** (`authorChannelId === currentVideoChannelId`) hoặc bình luận/phản hồi trả lời câu hỏi `"xin tên" / "tên truyện" / "tên gì" / "sauce"`.
   - **Tầng 3 (Làm sạch tiêu đề video):** Chỉ dùng khi Tầng 0–2 không tìm thấy nhãn tường minh; cắt bỏ tiền tố/hậu tố rác (`[FULL BỘ]`, `120 Giờ`, `Full END`, `Chap 1-500`, `| Tên Kênh Review`, `#hashtag`) và hiển thị rõ nhãn `Gợi ý từ tiêu đề`.
3. **Tra cứu bổ sung tự động (AniList GraphQL + Smart Links):**
   - Gọi `POST https://graphql.anilist.co` với `Media(search: $name, type: MANGA)` (có cache RAM + `localStorage` 7 ngày, kiểm tra độ khớp tên tránh trả nhầm bộ khác).
   - Lấy được: Link AniList chính chủ, ảnh bìa nhỏ, trạng thái (`Đang ra` / `Hoàn thành`), tên gốc Anh/Nhật/Hàn, và `externalLinks` của nhà xuất bản (nếu có).
   - Luôn tạo thêm nhóm nút mở nhanh tìm đọc 1 chạm (dùng tên sạch đã trích): **🔎 Tìm đọc tiếng Việt**, **📖 MangaDex**, **⚡ TruyenQQ**, **🌐 NetTruyen**.

### 3.3. Bố cục hộp hiển thị trong Video Modal
Nằm ngay dưới **Khung Kênh** (`#modalChannelCardSlot`) và trên **Hộp Mô Tả** (ẩn hoàn toàn khi kho chưa bật):

```text
┌────────────────────────────────────────────────────────────────────┐
│ 📚 TÊN & LINK TRUYỆN   [📄 Lấy từ mô tả]        [📋 Copy] [✏️ Sửa] │
│ ┌────┐  Deretai Kanojo no Uraomote                                 │
│ │Bìa │  Tên khác: The Two Sides of a Sweet Girlfriend • デレたい... │
│ │mini│  • Đang ra (AniList)                                        │
│ └────┘                                                             │
│ Link từ video (đã lọc rác):                                        │
│   [🔗 truyentopone.com ↗]                                          │
│ Đọc & tra cứu nhanh:                                               │
│   [📘 AniList ↗] [🔗 Comic Ride ↗] [🔎 Đọc Tiếng Việt ↗]           │
│   [📖 MangaDex ↗] [⚡ TruyenQQ ↗] [🌐 NetTruyen ↗]                 │
└────────────────────────────────────────────────────────────────────┘
```

### 3.4. Bình luận cuộn vô tận trong Video Modal
- Container cuộn của modal là `#modalVideoOverlay .modal-container`.
- Thay cụm 2 nút thủ công ở `#modalCommentsFooter` bằng thanh sentinel `#modalCommentsInfiniteSentinel` dùng chung giao diện `.live-infinite-sentinel` của Trang Kênh:
  - Khi còn `currentCommentNextPageToken`: gắn `IntersectionObserver({ root: modalContainer, rootMargin: '380px 0px', threshold: 0.01 })` + listener `scroll` dự phòng trên `.modal-container`.
  - Khi tải thêm trang mới (`loadVideoCommentsPage(..., false)`): **chỉ append DOM các comment card mới** vào `#modalCommentsList` bằng `DocumentFragment` (không ghi đè `innerHTML` toàn bộ danh sách → không mất vị trí cuộn, không đóng các luồng phản hồi đang mở!).
  - Nếu người dùng gõ tìm kiếm trong bình luận (`#modalCommentSearchInput`) mà danh sách khớp ít (`< 5`) và còn trang tiếp, tự tải sâu tối đa 3 trang để ra kết quả ngay.
  - Khi chuyển `sort` (`Hàng đầu` / `Mới nhất`) hoặc đóng modal (`closeVideoModal`), ngắt `IntersectionObserver` sạch sẽ, chống race condition bằng `currentVideoModalSessionId`.

---

## 4. Phạm vi tệp thay đổi & Kiểm thử
- **Tạo mới:** `js/story-extractor.js` (bộ tách tên, lọc link rác, cache & tra cứu AniList, lưu Cloud overrides).
- **Cập nhật:** `index.html` (slot `#modalStoryCardSlot` trong Video Modal, checkbox bật/tắt trong `#repoManagerModal`, thẻ `<script src="./js/story-extractor.js?v=1">`), `css/discord-v2.css` (style matte Discord cho hộp Tên & Link truyện), `js/app.js` (tích hợp vòng đời Video Modal + Repo Manager + Infinite Scroll Comments append-only).
- **Kiểm thử E2E:** Cập nhật `test_e2e.py` (Check 9 cập nhật sang Infinite Scroll Comments + thêm **Check 13** kiểm tra toàn diện: chỉ hiện trong Video Modal ở kho được bật, ẩn ở kho tắt, lọc sạch link rác FB/TikTok/Shopee/Donate/YT, giữ link truyện thật, tách tên từ mô tả/bình luận/tiêu đề, AniList lookup, sửa/ghim tay lưu bền vững, và tự động cuộn tải trang 2 bình luận không mất vị trí).
