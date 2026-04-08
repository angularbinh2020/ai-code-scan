# 🔍 Code Scanner với LM Studio

Công cụ quét mã nguồn tự động phát hiện lỗi bảo mật, code smell, vấn đề cần refactor và đề xuất tối ưu. Sử dụng LM Studio để phân tích từng file, sau đó xuất kết quả dạng JSON theo cấu trúc chuẩn.

## 📦 Tính năng nổi bật

- ✅ Quét toàn bộ thư mục (hỗ trợ đệ quy, bỏ qua `node_modules`, `.git`,...)
- ✅ Xử lý lần lượt từng file, tránh quá tải LM Studio
- ✅ Tự động cắt ngắn nội dung file nếu vượt quá giới hạn token
- ✅ Gọi API LM Studio với cơ chế retry và timeout
- ✅ Trích xuất JSON từ phản hồi của LLM (kể cả trong markdown)
- ✅ Validate dữ liệu đầu ra đúng schema (severity, issueType, các trường bắt buộc)
- ✅ Log chi tiết từng bước: tiến độ, số file đang xử lý, lỗi phát sinh
- ✅ Lưu kết quả vào thư mục riêng theo tên thư mục gốc + timestamp
- ✅ Tất cả kết quả gộp trong một file JSON duy nhất

## 🖥️ Yêu cầu hệ thống

- Node.js **18.x** trở lên (có hỗ trợ `fetch` global)
- LM Studio đã cài đặt và có model phù hợp (khuyến nghị: deepseek-coder, llama3, codellama)
- RAM ≥ 8GB (tuỳ model sử dụng)

## 📥 Cài đặt

1. **Clone hoặc tạo file script**  
   Tạo file `scanner.js` và copy toàn bộ mã nguồn đã cung cấp.

2. **Cài đặt dependencies** (không cần thư viện bên ngoài, chỉ dùng core modules)

3. **Tạo file `prompt.txt`** trong cùng thư mục với `scanner.js` (xem mẫu bên dưới).

## ⚙️ Cấu hình biến môi trường

Tạo file `.env` hoặc export trực tiếp trong terminal:

| Biến | Mô tả | Ví dụ |
|------|-------|-------|
| `SCAN_DIR` | Đường dẫn thư mục cần quét (bắt buộc) | `/home/user/my-project` |
| `LM_STUDIO_URL` | URL endpoint của LM Studio | `http://localhost:1234/v1/chat/completions` |
| `LM_MODEL` | Tên model đang chạy trong LM Studio | `local-model` hoặc `deepseek-coder-6.7b` |

**Cách export (Linux/macOS):**
```bash
export SCAN_DIR="/path/to/your/project"
export LM_STUDIO_URL="http://localhost:1234/v1/chat/completions"
export LM_MODEL="local-model"
```

**Windows (Command Prompt):**
```cmd
set SCAN_DIR=C:\path\to\project
set LM_STUDIO_URL=http://localhost:1234/v1/chat/completions
set LM_MODEL=local-model
```

## 📄 Tạo file prompt.txt

Nội dung mẫu (có thể tuỳ chỉnh để phù hợp với ngôn ngữ lập trình của bạn):

```text
Bạn là chuyên gia bảo mật và chất lượng mã nguồn. Hãy phân tích file sau đây:
Đường dẫn: {file_path}
Nội dung:
```
{file_content}
```

Hãy phát hiện các vấn đề bảo mật, code smell, cần refactor hoặc tối ưu. Trả về một mảng JSON các issue theo schema dưới đây. Nếu không có vấn đề, trả về mảng rỗng [].

Schema (TypeScript):
interface Issue {
  fileName: string; // phải là "{file_path}"
  lineStart?: number;
  lineEnd?: number;
  columnStart?: number;
  columnEnd?: number;
  codeSnippet: string;
  issueType: "security" | "codeSmell" | "refactor" | "optimization" | "bestPractice";
  issueSubType?: string;
  severity: "Không nghiêm trọng" | "Nghiêm trọng" | "Cực kỳ nghiêm trọng";
  description: string;
  suggestion: string;
  fixedCodeSnippet?: string;
}

Chú ý: 
- Chỉ trả về JSON, không có text giải thích thêm.
- Với mỗi issue, hãy trích dẫn chính xác codeSnippet từ file.
- fixedCodeSnippet nếu có thể tự động sửa.
- Đảm bảo fileName giống với "{file_path}".
```

**Giải thích:**  
- `{file_path}` và `{file_content}` sẽ được thay thế tự động bằng đường dẫn tương đối và nội dung file thực tế.

## 🚀 Cách chạy

1. **Khởi động LM Studio**  
   - Mở LM Studio → Load model mong muốn  
   - Bật Local Inference Server (thường cổng 1234)

2. **Chạy script**
```bash
node scanner.js
```

3. **Theo dõi log**  
   Ví dụ output:
```
[2025-01-15T10:30:00.123Z] ℹ️ Bắt đầu quét thư mục: /home/user/project
[2025-01-15T10:30:00.456Z] ℹ️ Tìm thấy 42 file cần quét.
[2025-01-15T10:30:00.789Z] ℹ️ Kết quả sẽ được lưu vào: /home/user/project_1736926200789/scan_results.json
[2025-01-15T10:30:01.001Z] 📊 Tiến độ: 1/42 (2.4%) - Đang xử lý: src/index.js
[2025-01-15T10:30:05.234Z] ✅ Tìm thấy 2 vấn đề trong file src/index.js
...
[2025-01-15T10:35:20.123Z] ℹ️ Quá trình quét hoàn tất!
```

4. **Kết quả**  
   Thư mục mới được tạo: `TenThuMucCanQuet_1736926200789/`  
   Bên trong có file `scan_results.json` với nội dung như sau:
```json
[
  {
    "fileName": "src/user/ProfileService.php",
    "lineStart": 45,
    "codeSnippet": "$sql = \"SELECT * FROM users WHERE id = \" . $_GET['id'];",
    "issueType": "security",
    "severity": "Cực kỳ nghiêm trọng",
    "description": "Sử dụng nối chuỗi để tạo câu lệnh SQL...",
    "suggestion": "Sử dụng prepared statement với PDO...",
    "fixedCodeSnippet": "$stmt = $pdo->prepare(...);"
  }
]
```

## 🛠️ Tùy chỉnh mở rộng

Bạn có thể dễ dàng sửa đổi hành vi của công cụ bằng cách chỉnh các hằng số trong file `scanner.js`:

| Hằng số | Dòng code | Mô tả |
|----------|-----------|-------|
| `MAX_FILE_SIZE` | `1024 * 1024` | Giới hạn kích thước file (bytes), file lớn hơn sẽ bị bỏ qua |
| `MAX_FILE_CONTENT_LEN` | `8000` | Số ký tự tối đa gửi vào LLM (cắt ngắn nếu vượt) |
| `REQUEST_TIMEOUT` | `60000` | Timeout cho mỗi request (ms) |
| `RETRIES` (trong code) | `1` | Số lần retry khi gọi API thất bại |
| `textExtensions` | mảng trong hàm `getAllFiles` | Các đuôi file được phép quét (mặc định: .js, .ts, .py, .java, .php...) |

**Ví dụ thêm đuôi `.vue` và `.jsx`:**
```javascript
const textExtensions = ['.js', '.ts', '.py', ..., '.vue', '.jsx'];
```

**Bỏ qua thêm thư mục:**  
Trong hàm `getAllFiles`, thêm tên thư mục vào điều kiện:
```javascript
if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'build') continue;
```

## ⚠️ Xử lý lỗi thường gặp

| Lỗi | Nguyên nhân | Cách khắc phục |
|-----|-------------|----------------|
| `Biến môi trường SCAN_DIR chưa được thiết lập!` | Chưa export SCAN_DIR | Export biến như hướng dẫn ở trên |
| `Không thể đọc file prompt.txt` | Thiếu file prompt.txt trong thư mục hiện tại | Tạo file prompt.txt với nội dung mẫu |
| `ECONNREFUSED` hoặc `fetch failed` | LM Studio chưa chạy hoặc sai URL | Mở LM Studio, bật server, kiểm tra URL và cổng |
| `Response không phải mảng JSON` | Model trả về text không đúng định dạng | Kiểm tra prompt, thử model khác hoặc giảm nhiệt độ |
| `File quá lớn, bỏ qua` | File > MAX_FILE_SIZE | Tăng MAX_FILE_SIZE hoặc loại file đó khỏi danh sách quét |

## 📜 Giấy phép

MIT – Tự do sử dụng, sửa đổi và phân phối.

---

**Tác giả:** Deepseek + claude + Tôi :D
**Hỗ trợ:** Vui lòng mở issue nếu gặp vấn đề.