// script.js - Xử lý toàn bộ logic: upload, thống kê, hiển thị, filter, collapse

// ---------- Dữ liệu mẫu (demo nếu chưa upload) ----------
const DEFAULT_ISSUES = [
  {
    fileName: "src/user/ProfileService.php",
    lineStart: 45,
    lineEnd: 45,
    columnStart: 12,
    columnEnd: 78,
    codeSnippet: "$sql = \"SELECT * FROM users WHERE id = \" . $_GET['id'];",
    issueType: "security",
    issueSubType: "sqlInjection",
    severity: "Cực kỳ nghiêm trọng",
    description: "Sử dụng nối chuỗi để tạo câu lệnh SQL với tham số từ query string, dẫn đến lỗ hổng SQL Injection. Kẻ tấn công có thể truyền id dạng '1 OR 1=1' để lấy toàn bộ user.",
    suggestion: "Sử dụng prepared statement với PDO hoặc mysqli. Bind tham số thay vì nối trực tiếp.",
    fixedCodeSnippet: "$stmt = $pdo->prepare(\"SELECT * FROM users WHERE id = ?\");\n$stmt->execute([$_GET['id']]);"
  },
  {
    fileName: "src/auth/login.js",
    lineStart: 22,
    lineEnd: 28,
    codeSnippet: "const password = req.body.password;\nif (password === 'admin123') { ... }",
    issueType: "security",
    issueSubType: "hardcodedSecret",
    severity: "Cực kỳ nghiêm trọng",
    description: "Mật khẩu mặc định được hardcode trong mã nguồn, dễ dàng bị lộ và tấn công.",
    suggestion: "Sử dụng biến môi trường hoặc vault để lưu secret, không hardcode trực tiếp.",
    fixedCodeSnippet: "const password = req.body.password;\nif (password === process.env.ADMIN_PASS) { ... }"
  },
  {
    fileName: "src/utils/format.js",
    lineStart: 56,
    codeSnippet: "function doProcess(a,b,c,d,e) { return a+b+c+d+e; }",
    issueType: "codeSmell",
    issueSubType: "tooManyParams",
    severity: "Nghiêm trọng",
    description: "Hàm có quá nhiều tham số (5), làm giảm khả năng đọc và dễ gây lỗi.",
    suggestion: "Nhóm các tham số thành object cấu hình hoặc chia nhỏ hàm.",
    fixedCodeSnippet: "function doProcess({a,b,c,d,e}) { return a+b+c+d+e; }"
  },
  {
    fileName: "src/utils/format.js",
    lineStart: 102,
    codeSnippet: "for(let i=0; i<10000; i++) { arr.push(i*i) }",
    issueType: "optimization",
    issueSubType: "inefficientLoop",
    severity: "Không nghiêm trọng",
    description: "Vòng lặp có thể tối ưu bằng cách cấp phát trước mảng.",
    suggestion: "Sử dụng Array.from hoặc khởi tạo độ dài trước để tăng hiệu năng.",
    fixedCodeSnippet: "const arr = Array.from({length: 10000}, (_, i) => i*i);"
  }
];

let currentIssues = [...DEFAULT_ISSUES];   // dữ liệu gốc
let filteredIssues = [...currentIssues];
let severityChart, issueTypeChart;

// Hàm sắp xếp theo mức độ (Cực kỳ > Nghiêm trọng > Không nghiêm trọng)
function sortBySeverity(issues) {
  const order = { "Cực kỳ nghiêm trọng": 0, "Nghiêm trọng": 1, "Không nghiêm trọng": 2 };
  return [...issues].sort((a, b) => order[a.severity] - order[b.severity]);
}

// Nhóm theo tên file (giữ nguyên thứ tự đã sort)
function groupByFileName(issues) {
  const groups = new Map();
  issues.forEach(issue => {
    if (!groups.has(issue.fileName)) groups.set(issue.fileName, []);
    groups.get(issue.fileName).push(issue);
  });
  return groups;
}

// Cập nhật biểu đồ tròn từ dữ liệu gốc (currentIssues)
function updateCharts(issuesData) {
  // Thống kê severity
  const severityCount = { "Cực kỳ nghiêm trọng": 0, "Nghiêm trọng": 0, "Không nghiêm trọng": 0 };
  const typeCount = new Map(); // issueType

  issuesData.forEach(issue => {
    severityCount[issue.severity]++;
    const type = issue.issueType;
    typeCount.set(type, (typeCount.get(type) || 0) + 1);
  });

  // Severity Chart
  if (severityChart) severityChart.destroy();
  const ctxSev = document.getElementById('severityChart').getContext('2d');
  severityChart = new Chart(ctxSev, {
    type: 'pie',
    data: {
      labels: ['Cực kỳ nghiêm trọng', 'Nghiêm trọng', 'Không nghiêm trọng'],
      datasets: [{
        data: [severityCount["Cực kỳ nghiêm trọng"], severityCount["Nghiêm trọng"], severityCount["Không nghiêm trọng"]],
        backgroundColor: ['#dc2626', '#f97316', '#eab308'],
        borderWidth: 0
      }]
    },
    options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { position: 'bottom' } } }
  });

  // IssueType Chart
  if (issueTypeChart) issueTypeChart.destroy();
  const ctxType = document.getElementById('issueTypeChart').getContext('2d');
  const typeLabels = Array.from(typeCount.keys());
  const typeData = typeLabels.map(l => typeCount.get(l));
  issueTypeChart = new Chart(ctxType, {
    type: 'pie',
    data: {
      labels: typeLabels,
      datasets: [{
        data: typeData,
        backgroundColor: ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#ec489a'],
        borderWidth: 0
      }]
    },
    options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { position: 'bottom' } } }
  });
}

// Render danh sách kết quả (nhóm theo file, mỗi issue có thể collapse)
function renderResults(issuesArray) {
  const container = document.getElementById('resultsContainer');
  if (!issuesArray.length) {
    container.innerHTML = `<div class="bg-white rounded-xl p-8 text-center text-slate-400 shadow-sm">
      <i class="fas fa-search-minus text-4xl mb-2 block"></i>
      <p>Không tìm thấy vấn đề nào phù hợp với bộ lọc.</p>
    </div>`;
    return;
  }

  const sorted = sortBySeverity(issuesArray);
  const grouped = groupByFileName(sorted);
  let html = '';
  
  for (const [fileName, issues] of grouped.entries()) {
    const fileSeverityBadge = issues.some(i => i.severity === "Cực kỳ nghiêm trọng") ? "bg-red-100 text-red-700" :
                              issues.some(i => i.severity === "Nghiêm trọng") ? "bg-orange-100 text-orange-700" : "bg-yellow-100 text-yellow-700";
    html += `
      <div class="bg-white rounded-xl shadow-md overflow-hidden border border-slate-200">
        <div class="bg-slate-50 px-5 py-3 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2">
          <div class="flex items-center gap-2">
            <i class="fas fa-file-code text-indigo-500"></i>
            <h3 class="font-mono font-semibold text-slate-800">${escapeHtml(fileName)}</h3>
            <span class="text-xs bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full">${issues.length} vấn đề</span>
          </div>
          <span class="text-xs px-3 py-1 rounded-full ${fileSeverityBadge}"><i class="fas fa-chart-line"></i> Mức độ cao nhất: ${getHighestSeverity(issues)}</span>
        </div>
        <div class="divide-y divide-slate-100">
    `;
    
    issues.forEach((issue, idx) => {
      const severityClass = issue.severity === "Cực kỳ nghiêm trọng" ? "severity-Cực kỳ nghiêm trọng" :
                            issue.severity === "Nghiêm trọng" ? "severity-Nghiêm trọng" : "severity-Không nghiêm trọng";
      const severityBadgeClass = issue.severity === "Cực kỳ nghiêm trọng" ? "badge-critical" :
                                 issue.severity === "Nghiêm trọng" ? "badge-high" : "badge-low";
      
      html += `
        <div class="issue-card ${severityClass} transition-all" data-issue-idx="${idx}-${Date.now()}">
          <div class="issue-header p-4 flex justify-between items-start gap-3 hover:bg-slate-50">
            <div class="flex-1">
              <div class="flex flex-wrap items-center gap-2 mb-1">
                <span class="badge-severity ${severityBadgeClass}">
                  <i class="fas ${issue.severity === 'Cực kỳ nghiêm trọng' ? 'fa-skull-crosswalk' : issue.severity === 'Nghiêm trọng' ? 'fa-exclamation-triangle' : 'fa-leaf'}"></i>
                  ${issue.severity}
                </span>
                <span class="text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full">${escapeHtml(issue.issueType)}${issue.issueSubType ? ' / ' + issue.issueSubType : ''}</span>
                ${issue.lineStart ? `<span class="text-xs text-slate-400"><i class="far fa-file-alt"></i> dòng ${issue.lineStart}${issue.lineEnd && issue.lineEnd !== issue.lineStart ? '-'+issue.lineEnd : ''}</span>` : ''}
              </div>
              <div class="text-slate-700 font-medium text-sm">${escapeHtml(issue.description.length > 100 ? issue.description.substring(0, 100) + '...' : issue.description)}</div>
            </div>
            <i class="fas fa-chevron-right text-slate-400 rotate-icon transition-all"></i>
          </div>
          <div class="issue-detail hidden p-4 bg-slate-50 border-t border-slate-100 space-y-4">
            <div>
              <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1"><i class="fas fa-code"></i> Đoạn code có vấn đề</div>
              <pre class="code-block text-sm">${escapeHtml(issue.codeSnippet)}</pre>
            </div>
            <div>
              <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1"><i class="fas fa-comment-dots"></i> Mô tả chi tiết</div>
              <p class="text-slate-700 bg-white p-3 rounded-lg border">${escapeHtml(issue.description)}</p>
            </div>
            <div>
              <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1"><i class="fas fa-lightbulb"></i> Đề xuất chỉnh sửa</div>
              <p class="text-indigo-800 bg-indigo-50 p-3 rounded-lg border border-indigo-100">${escapeHtml(issue.suggestion)}</p>
            </div>
            ${issue.fixedCodeSnippet ? `
            <div>
              <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1"><i class="fas fa-check-circle text-green-600"></i> Code sau chỉnh sửa</div>
              <pre class="code-block text-sm">${escapeHtml(issue.fixedCodeSnippet)}</pre>
            </div>
            ` : ''}
          </div>
        </div>
      `;
    });
    
    html += `</div></div>`;
  }
  
  container.innerHTML = html;
  
  // Gắn sự kiện collapse cho từng issue card
  document.querySelectorAll('.issue-card').forEach(card => {
    const header = card.querySelector('.issue-header');
    const detail = card.querySelector('.issue-detail');
    const icon = header.querySelector('.rotate-icon');
    header.addEventListener('click', () => {
      detail.classList.toggle('hidden');
      icon.classList.toggle('expanded');
    });
  });
}

// Helper: lấy mức độ cao nhất trong file
function getHighestSeverity(issues) {
  if (issues.some(i => i.severity === "Cực kỳ nghiêm trọng")) return "Cực kỳ nghiêm trọng";
  if (issues.some(i => i.severity === "Nghiêm trọng")) return "Nghiêm trọng";
  return "Không nghiêm trọng";
}

// Escape HTML để tránh XSS
function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>]/g, function(m) {
    if (m === '&') return '&amp;';
    if (m === '<') return '&lt;';
    if (m === '>') return '&gt;';
    return m;
  }).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, function(c) {
    return c;
  });
}

// Lọc dữ liệu dựa trên search & severity filter
function applyFilters() {
  const searchTerm = document.getElementById('searchInput').value.toLowerCase().trim();
  const severityVal = document.getElementById('severityFilter').value;
  
  filteredIssues = currentIssues.filter(issue => {
    // Lọc severity
    if (severityVal !== 'all' && issue.severity !== severityVal) return false;
    // Lọc search
    if (searchTerm !== '') {
      const haystack = `${issue.fileName} ${issue.issueType} ${issue.issueSubType || ''} ${issue.description} ${issue.codeSnippet}`.toLowerCase();
      if (!haystack.includes(searchTerm)) return false;
    }
    return true;
  });
  
  renderResults(filteredIssues);
}

// Xử lý upload file JSON
function handleFileUpload(file) {
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const jsonData = JSON.parse(e.target.result);
      if (Array.isArray(jsonData)) {
        currentIssues = jsonData;
        filteredIssues = [...currentIssues];
        updateCharts(currentIssues);
        applyFilters(); // sẽ render lại với filter hiện tại
      } else {
        alert("File JSON không hợp lệ: cần một mảng các issue.");
      }
    } catch (err) {
      alert("Lỗi parse JSON: " + err.message);
    }
  };
  reader.readAsText(file);
}

// Reset filter và load lại toàn bộ dữ liệu
function resetFilters() {
  document.getElementById('searchInput').value = '';
  document.getElementById('severityFilter').value = 'all';
  applyFilters();
}

// Khởi tạo sự kiện và hiển thị dữ liệu mặc định
document.addEventListener('DOMContentLoaded', () => {
  // Hiển thị dữ liệu mặc định
  currentIssues = [...DEFAULT_ISSUES];
  filteredIssues = [...currentIssues];
  updateCharts(currentIssues);
  renderResults(filteredIssues);
  
  // Upload event
  const fileInput = document.getElementById('jsonUpload');
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) handleFileUpload(e.target.files[0]);
  });
  
  // Filter events
  document.getElementById('searchInput').addEventListener('input', applyFilters);
  document.getElementById('severityFilter').addEventListener('change', applyFilters);
  document.getElementById('resetFilterBtn').addEventListener('click', resetFilters);
});