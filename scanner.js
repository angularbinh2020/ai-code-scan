/**
 * ============================================================
 * CÔNG CỤ QUÉT BẢO MẬT & CHẤT LƯỢNG CODE
 * ============================================================
 * Chức năng:
 *   - Đệ quy quét tất cả file code trong một thư mục
 *   - Gửi từng file tới LM Studio (LLM local) để phân tích
 *   - Thu thập các vấn đề: bảo mật, code smell, refactor, tối ưu
 *   - Phân loại mức độ nghiêm trọng: 3 cấp độ
 *   - Lưu kết quả tổng hợp ra file JSON
 *
 * Cách dùng:
 *   node scanner.js
 *
 * Biến môi trường (tùy chọn):
 *   SCAN_DIR      - Thư mục cần quét (mặc định: ./open)
 *   LM_STUDIO_URL - Địa chỉ LM Studio API
 *   LM_MODEL      - Tên model sử dụng
 * ============================================================
 */

const fs = require("fs").promises;
const fsSync = require("fs");
const path = require("path");

// ==================== CẤU HÌNH ====================

/** Thư mục gốc cần quét. Ưu tiên biến môi trường SCAN_DIR, fallback về ./open */
const SCAN_DIR = process.env.SCAN_DIR || path.join(__dirname, "open");

/** Địa chỉ endpoint API của LM Studio */
const LM_STUDIO_URL =
  process.env.LM_STUDIO_URL || "http://192.168.1.155:1234/v1/chat/completions";

/** Tên model LLM sẽ được sử dụng */
const LM_MODEL = process.env.LM_MODEL || "qwen/qwen3-4b-thinking-2507";

/** Đường dẫn đến file chứa prompt template */
const PROMPT_FILE = path.join(__dirname, "prompt.txt");

/** Timeout cho mỗi lần gọi API (ms). Tăng nếu model chạy chậm */
const REQUEST_TIMEOUT = 10 * 60000;

/** Kích thước file tối đa được chấp nhận (bytes). File lớn hơn sẽ bị bỏ qua */
const MAX_FILE_SIZE = 1024 * 1024; // 1MB

/** Số ký tự tối đa của nội dung file gửi vào LLM. Giúp tránh vượt context window */
const MAX_FILE_CONTENT_LEN = 15000;

/**
 * Số lần thử lại khi gọi API thất bại.
 * Ví dụ: MAX_RETRIES = 2 → tối đa 3 lần gọi (1 lần đầu + 2 lần retry)
 */
const MAX_RETRIES = 2;

/**
 * Thời gian chờ giữa các lần retry (ms).
 * Tránh gọi API liên tục khi server đang quá tải
 */
const RETRY_DELAY_MS = 2000;

/**
 * Danh sách phần mở rộng file sẽ được quét.
 * Có thể mở rộng thêm nếu cần (ví dụ: .vue, .svelte, .kt, .swift)
 */
const TEXT_EXTENSIONS = new Set([
  ".js",
  ".ts",
  ".py",
  ".java",
  ".php",
  ".go",
  ".rb",
  ".cs",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".html",
  ".css",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".sh",
  ".bat",
  ".ps1",
]);

/**
 * Các thư mục con sẽ bị bỏ qua trong quá trình quét đệ quy.
 * Thêm tên thư mục vào đây nếu cần loại trừ (ví dụ: "dist", "build")
 */
const SKIP_DIRS = new Set(["node_modules", ".git", ".vscode", "dist", "build"]);

// ==================== HÀM TIỆN ÍCH ====================

/**
 * In log thông tin thông thường kèm timestamp ISO
 * @param {string} message - Nội dung cần log
 */
function logInfo(message) {
  console.log(`[${new Date().toISOString()}] ℹ️  ${message}`);
}

/**
 * In log lỗi ra stderr kèm timestamp ISO
 * @param {string} message - Nội dung lỗi cần log
 */
function logError(message) {
  console.error(`[${new Date().toISOString()}] ❌ ${message}`);
}

/**
 * In log thành công kèm timestamp ISO
 * @param {string} message - Nội dung cần log
 */
function logSuccess(message) {
  console.log(`[${new Date().toISOString()}] ✅ ${message}`);
}

/**
 * In tiến độ xử lý file hiện tại
 * @param {number} current  - Số thứ tự file đang xử lý
 * @param {number} total    - Tổng số file
 * @param {string} fileName - Tên/đường dẫn file hiện tại
 */
function logProgress(current, total, fileName) {
  const percent = ((current / total) * 100).toFixed(1);
  console.log(
    `[${new Date().toISOString()}] 📊 Tiến độ: ${current}/${total} (${percent}%) - ${fileName}`,
  );
}

/**
 * Chờ một khoảng thời gian nhất định (dùng cho retry delay)
 * @param {number} ms - Số millisecond cần chờ
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ==================== ĐỌC FILE VÀ DUYỆT THƯ MỤC ====================

/**
 * Đệ quy lấy danh sách tất cả file text trong thư mục.
 * Bỏ qua các thư mục trong SKIP_DIRS và file có phần mở rộng không nằm trong TEXT_EXTENSIONS.
 *
 * @param {string} dir          - Đường dẫn thư mục hiện tại cần duyệt
 * @param {string} relativePath - Đường dẫn tương đối tính từ SCAN_DIR (dùng trong kết quả)
 * @returns {Promise<Array<{fullPath: string, relativePath: string}>>}
 */
async function getAllFiles(dir, relativePath = "") {
  let files = [];

  // fs là require("fs").promises — readdir đã là Promise, KHÔNG dùng promisify
  const entries = await fs.readdir(dir);

  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    const relPath = relativePath ? path.join(relativePath, entry) : entry;

    // fs.stat từ fs.promises — đã là Promise
    const fileStat = await fs.stat(fullPath);

    if (fileStat.isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue;
      const subFiles = await getAllFiles(fullPath, relPath);
      files = files.concat(subFiles);
    } else {
      const ext = path.extname(entry).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext)) {
        files.push({ fullPath, relativePath: relPath });
      }
    }
  }

  return files;
}

/**
 * Đọc nội dung file dưới dạng UTF-8.
 * Bỏ qua file vượt MAX_FILE_SIZE.
 * Tự động cắt ngắn nếu nội dung dài hơn MAX_FILE_CONTENT_LEN ký tự.
 *
 * @param {string} filePath - Đường dẫn tuyệt đối đến file
 * @returns {Promise<string|null>} - Nội dung file, hoặc null nếu không đọc được
 */
async function readFileContent(filePath) {
  try {
    const stats = await fs.stat(filePath);

    if (stats.size > MAX_FILE_SIZE) {
      logError(`File quá lớn (${stats.size} bytes), bỏ qua: ${filePath}`);
      return null;
    }

    const content = await fs.readFile(filePath, "utf-8");

    if (content.length > MAX_FILE_CONTENT_LEN) {
      logInfo(
        `File ${filePath} có ${content.length} ký tự, cắt xuống ${MAX_FILE_CONTENT_LEN}`,
      );
      return (
        content.substring(0, MAX_FILE_CONTENT_LEN) +
        "\n... [cắt ngắn do quá dài]"
      );
    }

    return content;
  } catch (err) {
    logError(`Không thể đọc file ${filePath}: ${err.message}`);
    return null;
  }
}

// ==================== TƯƠNG TÁC VỚI LM STUDIO ====================

/**
 * Gửi prompt đến LM Studio và trả về phản hồi dạng text.
 * Sử dụng AbortController để enforce REQUEST_TIMEOUT.
 *
 * @param {string} prompt - Nội dung prompt đầy đủ (đã điền file_path và file_content)
 * @returns {Promise<string>} - Nội dung phản hồi từ LLM
 * @throws {Error} Nếu HTTP lỗi hoặc timeout
 */
async function callLMStudio(prompt) {
  const payload = {
    model: LM_MODEL,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.2, // Giữ thấp để kết quả ổn định, ít hallucination
    max_tokens: 20000,
    stream: false,
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(LM_STUDIO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "";
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === "AbortError") {
      throw new Error(`Request timeout sau ${REQUEST_TIMEOUT}ms`);
    }
    throw err;
  }
}

// ==================== XỬ LÝ PHẢN HỒI LLM ====================

/**
 * Trích xuất chuỗi JSON từ phản hồi của LLM.
 * LLM thường bọc JSON trong code block markdown (```json ... ```).
 * Hàm này xử lý cả hai trường hợp: có và không có markdown wrapper.
 *
 * @param {string} text - Văn bản thô từ LLM
 * @returns {string} - Chuỗi JSON đã được trích xuất
 */
function extractJSONFromResponse(text) {
  // Ưu tiên tìm block ```json ... ```
  let jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/i);
  if (!jsonMatch) {
    // Fallback: tìm block ``` ... ``` bất kỳ
    jsonMatch = text.match(/```\s*([\s\S]*?)\s*```/i);
  }
  let jsonStr = jsonMatch ? jsonMatch[1] : text;

  // Trích xuất mảng JSON đầu tiên xuất hiện (bắt đầu [ kết thúc ])
  const arrayMatch = jsonStr.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrayMatch) {
    jsonStr = arrayMatch[0];
  }

  return jsonStr;
}

/**
 * Validate một issue object trả về từ LLM.
 * Kiểm tra: sự tồn tại của các trường bắt buộc, kiểu dữ liệu,
 * và giá trị hợp lệ của severity / issueType.
 * Ghi đè fileName bằng đường dẫn thực tế để tránh LLM tự ý thay đổi.
 * Trường fixedCode là tùy chọn (optional) — nếu có phải là string.
 *
 * @param {Object} issue            - Đối tượng issue cần kiểm tra
 * @param {string} expectedFileName - Đường dẫn tương đối thực tế của file
 * @returns {boolean} - true nếu hợp lệ, false nếu không
 */
function validateIssue(issue, expectedFileName) {
  // Các trường bắt buộc phải có và phải là string không rỗng
  const requiredFields = [
    "fileName",
    "codeSnippet",
    "issueType",
    "severity",
    "description",
    "suggestion",
  ];

  for (const field of requiredFields) {
    if (!issue[field] || typeof issue[field] !== "string") {
      logError(`Issue thiếu hoặc sai kiểu trường bắt buộc: "${field}"`);
      return false;
    }
  }

  // Validate severity — phải là một trong 3 mức cho phép
  const validSeverities = [
    "Không nghiêm trọng",
    "Nghiêm trọng",
    "Cực kỳ nghiêm trọng",
  ];
  if (!validSeverities.includes(issue.severity)) {
    logError(
      `Severity không hợp lệ: "${issue.severity}". ` +
        `Hợp lệ: ${validSeverities.join(", ")}`,
    );
    return false;
  }

  // Validate issueType — phải là một trong 5 loại cho phép
  const validTypes = [
    "security",
    "codeSmell",
    "refactor",
    "optimization",
    "bestPractice",
  ];
  if (!validTypes.includes(issue.issueType)) {
    logError(
      `issueType không hợp lệ: "${issue.issueType}". ` +
        `Hợp lệ: ${validTypes.join(", ")}`,
    );
    return false;
  }

  // fixedCode là trường tùy chọn — nếu LLM trả về thì phải là string
  if (issue.fixedCode !== undefined && typeof issue.fixedCode !== "string") {
    logError(
      `Trường "fixedCode" phải là string nếu có, nhận được: ${typeof issue.fixedCode}`,
    );
    return false;
  }

  // Ghi đè fileName bằng đường dẫn thực tế — không tin vào LLM tự điền
  issue.fileName = expectedFileName;

  return true;
}

/**
 * Xử lý toàn bộ phản hồi text từ LLM: trích xuất JSON, parse, validate từng issue.
 *
 * @param {string} responseText     - Phản hồi thô từ LLM
 * @param {string} expectedFileName - Đường dẫn tương đối của file đang xử lý
 * @returns {Array<Object>} - Mảng các issue hợp lệ (có thể rỗng)
 */
function processLLMResponse(responseText, expectedFileName) {
  try {
    const jsonStr = extractJSONFromResponse(responseText);
    const parsed = JSON.parse(jsonStr);

    if (!Array.isArray(parsed)) {
      logError(`Phản hồi không phải mảng JSON, nhận được: ${typeof parsed}`);
      return [];
    }

    const validIssues = [];
    for (const issue of parsed) {
      if (validateIssue(issue, expectedFileName)) {
        validIssues.push(issue);
      } else {
        logError(`Bỏ qua issue không hợp lệ: ${JSON.stringify(issue)}`);
      }
    }

    return validIssues;
  } catch (err) {
    logError(`Lỗi parse JSON từ phản hồi LLM: ${err.message}`);
    logError(`200 ký tự đầu phản hồi: ${responseText.substring(0, 200)}`);
    return [];
  }
}

// ==================== OUTPUT ====================

/**
 * Tạo thư mục đầu ra mới với tên dựa trên tên thư mục scan và timestamp hiện tại.
 * Đảm bảo mỗi lần chạy tạo ra một thư mục riêng, không ghi đè kết quả cũ.
 *
 * @param {string} basePath - Đường dẫn thư mục đang được scan
 * @returns {string} - Đường dẫn thư mục đầu ra vừa tạo
 */
function createOutputDir(basePath) {
  const baseName = path.basename(basePath);
  const timestamp = Date.now();
  const dirName = `${baseName}_${timestamp}`;
  const outputDir = path.join(process.cwd(), dirName);

  if (!fsSync.existsSync(outputDir)) {
    fsSync.mkdirSync(outputDir, { recursive: true });
  }

  return outputDir;
}

/**
 * In báo cáo tổng kết sau khi hoàn thành scan.
 * Thống kê số lượng issue theo mức độ nghiêm trọng và theo loại.
 *
 * @param {Array<Object>} issues    - Toàn bộ danh sách issue tìm được
 * @param {number}        totalFiles - Tổng số file đã quét
 * @param {number}        skipped    - Số file bị bỏ qua (không đọc được / LLM lỗi)
 */
function printSummary(issues, totalFiles, skipped) {
  console.log("\n" + "=".repeat(60));
  console.log("📋 BÁO CÁO TỔNG KẾT");
  console.log("=".repeat(60));
  console.log(`📁 Tổng số file đã quét : ${totalFiles}`);
  console.log(`⚠️  File bị bỏ qua       : ${skipped}`);
  console.log(`🔍 Tổng số vấn đề        : ${issues.length}`);

  if (issues.length === 0) {
    console.log("✨ Không tìm thấy vấn đề nào!");
    console.log("=".repeat(60) + "\n");
    return;
  }

  // Thống kê theo severity
  console.log("\n── Theo mức độ nghiêm trọng ──");
  const bySeverity = {};
  for (const issue of issues) {
    bySeverity[issue.severity] = (bySeverity[issue.severity] || 0) + 1;
  }
  const severityOrder = [
    "Cực kỳ nghiêm trọng",
    "Nghiêm trọng",
    "Không nghiêm trọng",
  ];
  for (const sev of severityOrder) {
    if (bySeverity[sev]) {
      const icon =
        sev === "Cực kỳ nghiêm trọng"
          ? "🔴"
          : sev === "Nghiêm trọng"
            ? "🟠"
            : "🟡";
      console.log(`  ${icon} ${sev.padEnd(24)}: ${bySeverity[sev]}`);
    }
  }

  // Thống kê theo issueType
  console.log("\n── Theo loại vấn đề ──");
  const byType = {};
  for (const issue of issues) {
    byType[issue.issueType] = (byType[issue.issueType] || 0) + 1;
  }
  for (const [type, count] of Object.entries(byType).sort(
    (a, b) => b[1] - a[1],
  )) {
    console.log(`  • ${type.padEnd(14)}: ${count}`);
  }

  console.log("=".repeat(60) + "\n");
}

// ==================== HÀM CHÍNH ====================

/**
 * Hàm chính điều phối toàn bộ quá trình scan:
 *   1. Kiểm tra thư mục và prompt template
 *   2. Lấy danh sách file cần quét
 *   3. Với mỗi file: đọc nội dung → tạo prompt → gọi LLM → validate kết quả
 *   4. Ghi toàn bộ kết quả ra file JSON
 *   5. In báo cáo tổng kết
 */
async function main() {
  logInfo(`Bắt đầu quét thư mục: ${SCAN_DIR}`);

  // Kiểm tra thư mục scan tồn tại
  try {
    await fs.access(SCAN_DIR);
  } catch {
    logError(`Thư mục không tồn tại: ${SCAN_DIR}`);
    process.exit(1);
  }

  // Đọc prompt template — file này phải có các placeholder {file_path} và {file_content}
  let promptTemplate;
  try {
    promptTemplate = await fs.readFile(PROMPT_FILE, "utf-8");
  } catch {
    logError(`Không thể đọc file prompt tại: ${PROMPT_FILE}`);
    process.exit(1);
  }

  // Liệt kê toàn bộ file cần xử lý
  logInfo("Đang liệt kê các file...");
  const files = await getAllFiles(SCAN_DIR);
  logInfo(`Tìm thấy ${files.length} file cần quét.`);

  if (files.length === 0) {
    logInfo("Không có file nào phù hợp để quét.");
    return;
  }

  // Tạo thư mục đầu ra — mỗi lần chạy tạo thư mục riêng theo timestamp
  const outputDir = createOutputDir(SCAN_DIR);
  const outputFile = path.join(outputDir, "scan_results.json");
  logInfo(`Kết quả sẽ được lưu vào: ${outputFile}`);

  const allIssues = [];
  let processed = 0;
  let skippedCount = 0;

  for (const file of files) {
    processed++;
    logProgress(processed, files.length, file.relativePath);

    // Bước 1: Đọc nội dung file
    const content = await readFileContent(file.fullPath);
    if (content === null) {
      logError(`Bỏ qua: ${file.relativePath}`);
      skippedCount++;
      continue;
    }

    // Bước 2: Điền nội dung vào prompt template
    const prompt = promptTemplate
      .replace(/{file_path}/g, file.relativePath)
      .replace(/{file_content}/g, content);

    // Bước 3: Gọi LM Studio với cơ chế retry
    let llmResponse = null;
    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      try {
        const startTime = new Date().getTime();
        logInfo(
          `Gửi yêu cầu đến LM Studio (lần thử ${attempt}/${MAX_RETRIES + 1})...`,
        );
        llmResponse = await callLMStudio(prompt);
        const endTime = new Date().getTime();
        logInfo(
          `LM Studio trả lời thành công! (${Math.round((endTime - startTime) / 1000)}s)`,
        );
        break; // Thành công — thoát vòng retry
      } catch (err) {
        logError(`Lỗi gọi LM Studio (lần ${attempt}): ${err.message}`);
        if (attempt <= MAX_RETRIES) {
          logInfo(`Chờ ${RETRY_DELAY_MS}ms rồi thử lại...`);
          await sleep(RETRY_DELAY_MS);
        }
      }
    }

    if (!llmResponse) {
      logError(
        `Bỏ qua file ${file.relativePath} — không lấy được phản hồi sau ${MAX_RETRIES + 1} lần.`,
      );
      skippedCount++;
      continue;
    }

    // Bước 4: Validate và xử lý kết quả
    const issues = processLLMResponse(llmResponse, file.relativePath);
    if (issues.length > 0) {
      logSuccess(
        `Tìm thấy ${issues.length} vấn đề trong: ${file.relativePath}`,
      );
      allIssues.push(...issues);
    } else {
      logInfo(`Không có vấn đề trong: ${file.relativePath}`);
    }
  }

  // Bước 5: Ghi kết quả ra file JSON
  try {
    await fs.writeFile(outputFile, JSON.stringify(allIssues, null, 2), "utf-8");
    logSuccess(`Đã lưu ${allIssues.length} vấn đề vào: ${outputFile}`);
  } catch (err) {
    logError(`Không thể ghi file kết quả: ${err.message}`);
    process.exit(1);
  }

  // Bước 6: In báo cáo tổng kết
  printSummary(allIssues, files.length, skippedCount);
  logInfo("Quá trình quét hoàn tất!");
}

// Khởi chạy — bắt mọi lỗi chưa được xử lý để tránh crash thầm lặng
main().catch((err) => {
  logError(`Lỗi không xử lý được: ${err.stack}`);
  process.exit(1);
});
