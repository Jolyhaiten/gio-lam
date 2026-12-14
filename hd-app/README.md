# HD App (tên tạm): làm nét ảnh lên HD

App Android và iOS dùng AI làm nét và phóng to ảnh 2x hoặc 4x. AI chạy ngay trên điện thoại, ảnh không gửi lên mạng.

Tên app, logo và giao diện hiện là bản tạm, sẽ làm sau.

## Tính năng (bản 1)

- Chọn ảnh từ máy và phóng to 2x hoặc 4x bằng AI
- Thanh tiến trình kèm thời gian còn lại, có nút huỷ
- So sánh trước/sau: kéo ngang trên ảnh
- Lưu ảnh vào thư viện (Android: album "HD App"). Nếu lưu thẳng không được thì app mở bảng chia sẻ.
- Ảnh kết quả có cạnh dài tối đa 4096 px để vừa bộ nhớ điện thoại

## Cách hoạt động

- Mô hình AI: `realesr-general-x4v3` của Real-ESRGAN (giấy phép BSD-3, dùng thương mại được), đã chuyển sang ONNX tại `www/models/` (4,9 MB). Script chuyển đổi: `tools/convert_model.py`.
- Chạy AI bằng ONNX Runtime Web: ưu tiên GPU (WebGPU), máy nào không hỗ trợ thì chạy bằng CPU.
- Ảnh được chia thành từng ô nhỏ để xử lý. Mỗi ô phóng 4x rồi ghép lại; ô kề nhau chồng lên nhau một chút nên không lộ đường nối.
- Đóng gói thành app Android và iOS bằng Capacitor 8.

## Chạy thử trên máy tính

```bash
npm install
npm run serve   # mở http://localhost:8080
```

## Build Android

Cần Android SDK (API 36) và JDK 21.

```bash
npm install
npm run sync                 # chép file web và file AI vào dự án Android/iOS
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Bản build sẵn để cài thử: `../tai-ve/HDApp.apk`. Đây là bản debug, cần bật "Cho phép cài từ nguồn không xác định".

## Build iOS

Cần máy Mac có Xcode 16 trở lên. Muốn cài lên iPhone thật thì cần thêm tài khoản Apple Developer (bản miễn phí cài được lên máy của chính mình trong 7 ngày).

```bash
npm install
npm run sync
npx cap open ios     # mở Xcode → chọn Team ở mục Signing → bấm Run
```

## Lưu ý tốc độ

- Máy có GPU hỗ trợ WebGPU (đa số Android đời mới, iOS 26 trở lên) chạy nhanh.
- Máy chỉ chạy được bằng CPU sẽ chậm: ảnh khoảng 300×225 mất chừng 15–20 giây, ảnh 1 MP có thể mất vài phút.
