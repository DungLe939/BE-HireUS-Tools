import { normalizedQuestion } from './supabase-question-bank';

// Từ khóa VI/EN cho các ID trong danh mục chung, ưu tiên thuật ngữ có nghĩa riêng.
const aliases: Record<string, string[]> = {
  'general.career': ['career goals', 'mục tiêu nghề nghiệp'],
  'general.teamwork': ['teamwork', 'agile', 'scrum', 'làm việc nhóm', 'phối hợp nhóm'],
  'general.project': ['project trade off', 'quyết định trong dự án', 'project ownership'],
  'programming.oop': ['oop', 'inheritance', 'polymorphism', 'encapsulation', 'hướng đối tượng', 'đa hình', 'kế thừa'],
  'programming.algorithms': ['algorithm', 'algorithms', 'complexity', 'binary search', 'thuật toán', 'độ phức tạp'],
  'programming.data_structures': ['data structure', 'linked list', 'hash map', 'cấu trúc dữ liệu', 'danh sách liên kết'],
  'programming.concurrency': ['concurrency', 'deadlock', 'race condition', 'async', 'đồng thời', 'bất đồng bộ'],
  'engineering.testing': ['test', 'testing', 'jest', 'unit test', 'integration test', 'kiểm thử'],
  'engineering.debugging': ['debug', 'debugging', 'gỡ lỗi', 'tìm nguyên nhân'],
  'engineering.git': ['git', 'git rebase', 'merge conflict', 'quản lý phiên bản'],
  'engineering.cicd': ['ci cd', 'deployment', 'deploy', 'github actions', 'triển khai', 'pipeline'],
  'engineering.architecture': ['system design', 'architecture', 'scalability', 'kiến trúc', 'thiết kế hệ thống'],
  'engineering.performance': ['performance', 'latency', 'profiling', 'hiệu năng', 'độ trễ'],
  'engineering.security': ['security', 'xss', 'csrf', 'sql injection', 'bảo mật', 'lỗ hổng'],
  'engineering.os': ['operating system', 'thread', 'kernel', 'virtual memory', 'hệ điều hành', 'bộ nhớ ảo'],
  'http.protocol': ['http', 'https', 'tcp', 'http request', 'giao thức'],
  'http.caching': ['http caching', 'cache control', 'etag', 'cdn', 'cache trình duyệt'],
  'api.rest': ['rest', 'restful', 'rest api', 'status code', 'mã trạng thái'],
  'api.graphql': ['graphql', 'resolver', 'dataloader'],
  'api.auth': ['jwt', 'oauth', 'authentication', 'authorization', 'xác thực', 'phân quyền'],
  'web.html': ['html', 'semantic html', 'html form', 'thẻ html'],
  'web.css': ['css', 'flexbox', 'css grid', 'responsive', 'stylesheet'],
  'web.javascript': ['javascript', 'closure', 'event loop', 'promise', 'hoisting'],
  'web.typescript': ['typescript', 'type narrowing', 'type guard', 'generic type'],
  'web.frameworks': ['react', 'vue', 'angular', 'redux', 'component lifecycle'],
  'web.accessibility': ['accessibility', 'aria', 'screen reader', 'trình đọc màn hình'],
  'web.browser': ['browser', 'dom', 'trình duyệt', 'local storage', 'rendering pipeline'],
  'backend.runtime': ['node js', 'express', 'spring', 'asp net', 'java virtual machine'],
  'backend.caching': ['redis', 'memcached', 'cache invalidation', 'application cache'],
  'backend.distributed': ['microservices', 'message queue', 'kafka', 'hệ phân tán', 'hàng đợi'],
  'sql.query': ['sql', 'join', 'select', 'group by', 'having', 'truy vấn sql'],
  'sql.schema': ['schema', 'foreign key', 'primary key', 'database normalization', 'khóa ngoại', 'chuẩn hóa'],
  'sql.index': ['index', 'indexing', 'query plan', 'explain analyze', 'chỉ mục'],
  'sql.transaction': ['transaction', 'transactions', 'acid', 'isolation level', 'giao dịch', 'mức cô lập'],
  'database.nosql': ['nosql', 'mongodb', 'dynamodb', 'document database'],
  'mobile.android': ['android', 'kotlin', 'jetpack compose', 'activity lifecycle'],
  'mobile.ios': ['ios', 'swift', 'swiftui', 'uikit'],
  'mobile.cross_platform': ['flutter', 'react native', 'dart', 'đa nền tảng'],
  'mobile.storage': ['room database', 'core data', 'offline', 'sqlite', 'đồng bộ dữ liệu'],
  'data.python': ['python', 'pandas', 'numpy', 'dataframe'],
  'data.statistics': ['statistics', 'probability', 'hypothesis test', 'thống kê', 'xác suất'],
  'data.pipeline': ['etl', 'data pipeline', 'data cleaning', 'làm sạch dữ liệu'],
  'ml.fundamentals': ['machine learning', 'feature engineering', 'supervised learning', 'học máy'],
  'ml.evaluation': ['overfit', 'overfitting', 'precision recall', 'cross validation', 'đánh giá mô hình'],
  'ml.deep_learning': ['deep learning', 'neural network', 'backpropagation', 'mạng nơ ron', 'học sâu'],
  'ml.llm': ['llm', 'embedding', 'rag', 'tokenizer', 'large language model'],
};

// Bỏ dấu để nhận cả bản chép có dấu và phần người dùng gõ nhanh. Giữ dấu cách để so theo ranh giới từ.
function searchable(text: string): string {
  return ' ' + normalizedQuestion(text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd')) + ' ';
}

// Chỉ xếp tag thực sự có câu ứng viên. Câu trả lời ưu tiên hơn chủ đề của câu vừa hỏi.
export function matchLocalQuestionTags(answer: string, question: string, available: ReadonlySet<string>): string[] {
  const response = searchable(answer);
  const previous = searchable(question);
  return [...available].map((id) => {
    const terms = new Set((aliases[id] ?? []).map(searchable));
    let score = 0;
    for (const term of terms) {
      const specificity = term.trim().split(' ').length;
      if (response.includes(term)) score += 10 + specificity;
      else if (previous.includes(term)) score += specificity;
    }
    return { id, score };
  }).filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, 3)
    .map(({ id }) => id);
}
