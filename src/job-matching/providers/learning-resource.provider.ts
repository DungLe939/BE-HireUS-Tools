import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sanitizeLlmErrorMessage } from './llm.provider';

// Token DI cho nhà cung cấp tài liệu học tập chính thống phục vụ phân hệ Skill Gap.
export const LEARNING_RESOURCE_PROVIDER = Symbol('LEARNING_RESOURCE_PROVIDER');

// Truy vấn tìm tài liệu học tập theo mã chuẩn KB (canonicalCode), featureKey, ngữ cảnh JD và vai trò đích.
export interface LearningResourceQuery {
  featureKey: string;
  canonicalCode?: string | null;
  label: string;
  // Trích dẫn yêu cầu gốc từ JD giúp RAG vector search khớp đúng Deep Link chuyên sâu.
  jdQuote?: string | null;
  // Mã chuyên môn của JD (ví dụ SPEC_AI_ML, SPEC_DEVOPS_CLOUD) để ưu tiên sách/khóa học/chứng chỉ đúng Role.
  targetRole?: string | null;
  limit?: number;
}

// Một tài liệu học tập hợp lệ để lưu vào bảng public.recommended_links (kèm metadata nội bộ cho prompt LLM).
export interface LearningResourceItem {
  title: string;
  providerName: string;
  url: string;
  relevanceNote: string;
  // Các trường tùy chọn trả về từ FastAPI RAG để LLM bám sát mục lục thật và loại tài liệu (không lưu thêm vào DB).
  level?: string | null;
  resourceType?: string | null;
  language?: string | null;
  contentSummary?: string | null;
}

// Giao diện trừu tượng cho phép hoán đổi giữa RAG Qdrant/FastAPI và danh mục kiểm chứng cục bộ.
export interface LearningResourceProvider {
  findResources(query: LearningResourceQuery): Promise<LearningResourceItem[]>;
}

// Biểu thức kiểm tra URL khớp đúng ràng buộc CHECK của bảng public.recommended_links.
const VALID_HTTP_URL_REGEX = /^https?:\/\/[^\s/?#]+([/?#]\S*)?$/i;

// Thời gian chờ mặc định khi gọi dịch vụ RAG Qdrant/FastAPI bên ngoài (15 giây).
const DEFAULT_RAG_TIMEOUT_MS = 15_000;

// Danh mục tài liệu chính thống kiểm chứng cục bộ ánh xạ theo canonical_id trong KB.
const CANONICAL_RESOURCE_CATALOG: Record<string, LearningResourceItem[]> = {
  PL_PYTHON: [
    {
      title: 'The Python Tutorial — Official Documentation',
      providerName: 'Python Software Foundation',
      url: 'https://docs.python.org/3/tutorial/',
      relevanceNote: 'Tài liệu chính thức giúp củng cố cú pháp, cấu trúc dữ liệu và thực hành Python chuẩn.',
    },
    {
      title: 'Real Python — Core Python Learning Paths',
      providerName: 'Real Python',
      url: 'https://realpython.com/learning-paths/',
      relevanceNote: 'Lộ trình thực hành Python từ nền tảng đến xây dựng ứng dụng thực tế.',
    },
  ],
  PL_TYPESCRIPT: [
    {
      title: 'TypeScript Handbook',
      providerName: 'Microsoft TypeScript',
      url: 'https://www.typescriptlang.org/docs/handbook/intro.html',
      relevanceNote: 'Tài liệu chuẩn về hệ thống kiểu tĩnh, generics và cấu hình TypeScript cho dự án.',
    },
  ],
  PL_JAVASCRIPT: [
    {
      title: 'JavaScript Guide — MDN Web Docs',
      providerName: 'MDN Web Docs',
      url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide',
      relevanceNote: 'Hướng dẫn chính thống về ngôn ngữ JavaScript, bất đồng bộ và ES modules.',
    },
  ],
  PL_JAVA: [
    {
      title: 'Dev.java — Learn Java',
      providerName: 'Oracle Java',
      url: 'https://dev.java/learn/',
      relevanceNote: 'Tài liệu học Java hiện đại từ Oracle gồm OOP, Collections và Stream API.',
    },
  ],
  PL_GO: [
    {
      title: 'A Tour of Go & Official Documentation',
      providerName: 'Go Team',
      url: 'https://go.dev/doc/',
      relevanceNote: 'Hướng dẫn chính thức về cú pháp Go, goroutines và chuẩn viết mã.',
    },
  ],
  PL_CSHARP: [
    {
      title: 'C# Documentation',
      providerName: 'Microsoft Learn',
      url: 'https://learn.microsoft.com/en-us/dotnet/csharp/',
      relevanceNote: 'Tài liệu chính thức về C#, LINQ và lập trình bất đồng bộ trong .NET.',
    },
  ],
  PL_SQL: [
    {
      title: 'PostgreSQL Tutorial & SQL Language Reference',
      providerName: 'PostgreSQL Global Development Group',
      url: 'https://www.postgresql.org/docs/current/sql.html',
      relevanceNote: 'Tham chiếu chuẩn về truy vấn SQL, JOIN, chỉ mục và tối ưu hóa câu lệnh.',
    },
  ],
  FW_REACT: [
    {
      title: 'Learn React — Official Documentation',
      providerName: 'React Team',
      url: 'https://react.dev/learn',
      relevanceNote: 'Hướng dẫn chính thức về component, state, hooks và luồng dữ liệu React.',
    },
  ],
  FW_NEXTJS: [
    {
      title: 'Next.js Documentation',
      providerName: 'Vercel',
      url: 'https://nextjs.org/docs',
      relevanceNote: 'Tài liệu App Router, Server Components và tối ưu hiệu năng Next.js.',
    },
  ],
  FW_NESTJS: [
    {
      title: 'NestJS Official Documentation',
      providerName: 'NestJS',
      url: 'https://docs.nestjs.com/',
      relevanceNote: 'Tài liệu chuẩn về Module, Dependency Injection, Guards, Pipes và REST API.',
    },
  ],
  FW_NODEJS: [
    {
      title: 'Node.js Learn & API Docs',
      providerName: 'OpenJS Foundation',
      url: 'https://nodejs.org/en/learn/getting-started/introduction-to-nodejs',
      relevanceNote: 'Kiến thức cốt lõi về event loop, streams và xây dựng dịch vụ backend Node.js.',
    },
  ],
  FW_SPRING_BOOT: [
    {
      title: 'Spring Boot Reference Documentation',
      providerName: 'Spring',
      url: 'https://docs.spring.io/spring-boot/index.html',
      relevanceNote: 'Hướng dẫn chính thức xây dựng REST API, bảo mật và truy cập dữ liệu với Spring Boot.',
    },
  ],
  FW_FASTAPI: [
    {
      title: 'FastAPI User Guide',
      providerName: 'FastAPI',
      url: 'https://fastapi.tiangolo.com/tutorial/',
      relevanceNote: 'Tài liệu chính thức về Pydantic, Dependency Injection và API bất đồng bộ Python.',
    },
  ],
  FW_PYTORCH: [
    {
      title: 'PyTorch Tutorials',
      providerName: 'PyTorch Foundation',
      url: 'https://pytorch.org/tutorials/',
      relevanceNote: 'Thực hành tensor, autograd, huấn luyện mạng nơ-ron và suy luận với PyTorch.',
    },
  ],
  FW_HF_TRANSFORMERS: [
    {
      title: 'Hugging Face Transformers Documentation',
      providerName: 'Hugging Face',
      url: 'https://huggingface.co/docs/transformers/index',
      relevanceNote: 'Tài liệu chính thức về tokenizer, fine-tuning và pipeline mô hình Transformer.',
    },
  ],
  FW_LANGCHAIN: [
    {
      title: 'LangChain Documentation',
      providerName: 'LangChain',
      url: 'https://python.langchain.com/docs/introduction/',
      relevanceNote: 'Hướng dẫn xây dựng chuỗi xử lý LLM, công cụ và tích hợp truy xuất dữ liệu.',
    },
  ],
  FW_LANGGRAPH: [
    {
      title: 'LangGraph Documentation',
      providerName: 'LangChain',
      url: 'https://langchain-ai.github.io/langgraph/',
      relevanceNote: 'Thiết kế luồng AI Agent có trạng thái, rẽ nhánh và kiểm soát vòng lặp.',
    },
  ],
  FW_LLAMAINDEX: [
    {
      title: 'LlamaIndex Documentation',
      providerName: 'LlamaIndex',
      url: 'https://docs.llamaindex.ai/en/stable/',
      relevanceNote: 'Xây dựng chỉ mục tài liệu và pipeline RAG nâng cao với LlamaIndex.',
    },
  ],
  DB_POSTGRES: [
    {
      title: 'PostgreSQL Official Documentation',
      providerName: 'PostgreSQL',
      url: 'https://www.postgresql.org/docs/current/',
      relevanceNote: 'Tài liệu chuẩn về thiết kế bảng, transaction, khóa ngoại và tối ưu truy vấn.',
    },
  ],
  DB_REDIS: [
    {
      title: 'Redis Documentation',
      providerName: 'Redis',
      url: 'https://redis.io/docs/latest/',
      relevanceNote: 'Hướng dẫn cấu trúc dữ liệu in-memory, bộ nhớ đệm và hàng đợi trên Redis.',
    },
  ],
  DB_MONGODB: [
    {
      title: 'MongoDB Manual',
      providerName: 'MongoDB',
      url: 'https://www.mongodb.com/docs/manual/',
      relevanceNote: 'Thiết kế schema tài liệu, aggregation pipeline và index trong MongoDB.',
    },
  ],
  DB_QDRANT: [
    {
      title: 'Qdrant Vector Database Documentation',
      providerName: 'Qdrant',
      url: 'https://qdrant.tech/documentation/',
      relevanceNote: 'Hướng dẫn lưu trữ vector embedding, lọc payload và tìm kiếm ngữ nghĩa.',
    },
  ],
  DB_FAISS: [
    {
      title: 'FAISS Wiki & Official Guide',
      providerName: 'Meta Research',
      url: 'https://github.com/facebookresearch/faiss/wiki',
      relevanceNote: 'Tài liệu chuẩn về lập chỉ mục vector và tìm kiếm láng giềng gần nhất bằng FAISS.',
    },
  ],
  DB_MILVUS: [
    {
      title: 'Milvus Documentation',
      providerName: 'Milvus',
      url: 'https://milvus.io/docs',
      relevanceNote: 'Hướng dẫn triển khai và truy vấn cơ sở dữ liệu vector quy mô lớn với Milvus.',
    },
  ],
  CLD_AWS: [
    {
      title: 'AWS Documentation & Getting Started',
      providerName: 'Amazon Web Services',
      url: 'https://docs.aws.amazon.com/',
      relevanceNote: 'Tài liệu chính thức về các dịch vụ tính toán, lưu trữ và mạng trên AWS.',
    },
  ],
  CLD_GCP: [
    {
      title: 'Google Cloud Documentation',
      providerName: 'Google Cloud',
      url: 'https://cloud.google.com/docs',
      relevanceNote: 'Hướng dẫn triển khai hạ tầng, container và dịch vụ dữ liệu trên GCP.',
    },
  ],
  CLD_AZURE: [
    {
      title: 'Microsoft Azure Documentation',
      providerName: 'Microsoft Learn',
      url: 'https://learn.microsoft.com/en-us/azure/',
      relevanceNote: 'Tài liệu chính thức về kiến trúc đám mây, IAM và dịch vụ vận hành trên Azure.',
    },
  ],
  TOOL_GIT: [
    {
      title: 'Pro Git Book (Official Reference)',
      providerName: 'Git SCM',
      url: 'https://git-scm.com/book/en/v2',
      relevanceNote: 'Sách tham khảo chuẩn về nhánh, merge/rebase và quy trình làm việc nhóm bằng Git.',
    },
  ],
  TOOL_DOCKER: [
    {
      title: 'Docker Get Started & Manuals',
      providerName: 'Docker',
      url: 'https://docs.docker.com/get-started/',
      relevanceNote: 'Hướng dẫn đóng gói ứng dụng bằng Dockerfile và điều phối cục bộ với Docker Compose.',
    },
  ],
  TOOL_K8S: [
    {
      title: 'Kubernetes Official Tutorials',
      providerName: 'CNCF / Kubernetes',
      url: 'https://kubernetes.io/docs/tutorials/',
      relevanceNote: 'Tài liệu chuẩn về Pod, Deployment, Service và vận hành cụm Kubernetes.',
    },
  ],
  TOOL_GITHUB_ACTIONS: [
    {
      title: 'GitHub Actions Documentation',
      providerName: 'GitHub',
      url: 'https://docs.github.com/en/actions',
      relevanceNote: 'Thiết lập pipeline CI/CD tự động kiểm thử và triển khai trên GitHub.',
    },
  ],
  FOUND_DSA: [
    {
      title: 'NeetCode & LeetCode Study Plan — Data Structures & Algorithms',
      providerName: 'LeetCode',
      url: 'https://leetcode.com/explore/',
      relevanceNote: 'Luyện tập cấu trúc dữ liệu, giải thuật và phân tích độ phức tạp có hệ thống.',
    },
  ],
  FOUND_CLEAN_CODE: [
    {
      title: 'Refactoring Guru — Design Patterns & Clean Code Principles',
      providerName: 'Refactoring Guru',
      url: 'https://refactoring.guru/refactoring',
      relevanceNote: 'Kỹ thuật tái cấu trúc mã nguồn sạch, dễ bảo trì và áp dụng mẫu thiết kế phù hợp.',
    },
  ],
  FOUND_REST_API: [
    {
      title: 'REST API Design Best Practices — MDN HTTP Overview',
      providerName: 'MDN Web Docs',
      url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview',
      relevanceNote: 'Nắm vững chuẩn HTTP methods, status codes, xác thực và thiết kế tài nguyên RESTful.',
    },
  ],
  FOUND_ML_DL: [
    {
      title: 'Machine Learning Crash Course',
      providerName: 'Google Developers',
      url: 'https://developers.google.com/machine-learning/crash-course',
      relevanceNote: 'Hệ thống hóa kiến thức học máy, đánh giá mô hình và mạng nơ-ron cơ bản.',
    },
  ],
  FOUND_NLP_CORE: [
    {
      title: 'Hugging Face LLM / NLP Course',
      providerName: 'Hugging Face',
      url: 'https://huggingface.co/learn/nlp-course/chapter1/1',
      relevanceNote: 'Khóa học miễn phí về tokenization, embedding, attention và bài toán NLP.',
    },
  ],
  DOMK_RAG: [
    {
      title: 'Retrieval-Augmented Generation Guide',
      providerName: 'Hugging Face',
      url: 'https://huggingface.co/learn/cookbook/rag_zephyr_langchain',
      relevanceNote: 'Hướng dẫn từng bước xây dựng pipeline ingestion, chunking, retrieval và đánh giá RAG.',
    },
  ],
  DOMK_AI_AGENT: [
    {
      title: 'Building Effective AI Agents',
      providerName: 'Anthropic Engineering',
      url: 'https://www.anthropic.com/engineering/building-effective-agents',
      relevanceNote: 'Nguyên tắc kiến trúc AI Agent, tool calling và kiểm soát độ tin cậy khi thực thi.',
    },
  ],
  LCERT_IELTS: [
    {
      title: 'IELTS Official Preparation Resources',
      providerName: 'British Council / IELTS',
      url: 'https://takeielts.britishcouncil.org/take-ielts/prepare',
      relevanceNote: 'Tài liệu ôn luyện chính thức 4 kỹ năng IELTS và bài thi thử chuẩn hóa.',
    },
  ],
  LCERT_TOEIC: [
    {
      title: 'ETS TOEIC Official Preparation',
      providerName: 'ETS',
      url: 'https://www.ets.org/toeic/test-takers/about/prepare.html',
      relevanceNote: 'Tài liệu luyện thi và cấu trúc đề thi chuẩn từ đơn vị tổ chức ETS.',
    },
  ],
  PCERT_ISTQB: [
    {
      title: 'ISTQB Certified Tester Foundation Level (CTFL) Syllabus',
      providerName: 'ISTQB',
      url: 'https://www.istqb.org/certifications/certified-tester-foundation-level/',
      relevanceNote: 'Giáo trình chính thức cho chứng chỉ kiểm thử phần mềm ISTQB.',
    },
  ],
  LINK_GITHUB: [
    {
      title: 'GitHub Docs — Creating a Strong Profile & README',
      providerName: 'GitHub',
      url: 'https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-github-profile/customizing-your-profile/managing-your-profile-readme',
      relevanceNote: 'Cách tổ chức kho mã nguồn, README và ghim dự án nổi bật để nhà tuyển dụng đối chiếu.',
    },
  ],
};

// Danh mục dự phòng theo tiền tố `featureKey` khi chưa có bản ghi khớp chính xác `canonicalCode`.
const FEATURE_PREFIX_CATALOG: Array<{
  prefix: string;
  items: LearningResourceItem[];
}> = [
  {
    prefix: 'skills.programming_languages',
    items: [
      {
        title: 'roadmap.sh — Computer Science & Language Roadmaps',
        providerName: 'roadmap.sh',
        url: 'https://roadmap.sh/',
        relevanceNote: 'Lộ trình hệ thống hóa ngôn ngữ lập trình và thực hành qua bài tập cụ thể.',
      },
    ],
  },
  {
    prefix: 'skills.frameworks',
    items: [
      {
        title: 'MDN Web Docs — Server-Side & Client-Side Frameworks',
        providerName: 'MDN Web Docs',
        url: 'https://developer.mozilla.org/en-US/docs/Learn_web_development',
        relevanceNote: 'Nền tảng phát triển web và cách tiếp cận framework chuẩn mực.',
      },
    ],
  },
  {
    prefix: 'skills.databases',
    items: [
      {
        title: 'PostgreSQL Documentation — Data Modeling & Indexing',
        providerName: 'PostgreSQL',
        url: 'https://www.postgresql.org/docs/current/ddl.html',
        relevanceNote: 'Củng cố tư duy thiết kế cơ sở dữ liệu, chỉ mục và tối ưu hóa truy vấn.',
      },
    ],
  },
  {
    prefix: 'skills.cloud_platforms',
    items: [
      {
        title: 'AWS Well-Architected & Cloud Foundations',
        providerName: 'Amazon Web Services',
        url: 'https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html',
        relevanceNote: 'Nguyên tắc thiết kế hệ thống đám mây an toàn, sẵn sàng cao và tối ưu chi phí.',
      },
    ],
  },
  {
    prefix: 'skills.tools',
    items: [
      {
        title: 'The Missing Semester of Your CS Education',
        providerName: 'MIT CSAIL',
        url: 'https://missing.csail.mit.edu/',
        relevanceNote: 'Làm chủ Git, shell, công cụ dòng lệnh và quy trình phát triển phần mềm chuyên nghiệp.',
      },
    ],
  },
  {
    prefix: 'skills.foundations',
    items: [
      {
        title: 'System Design Primer & CS Foundations',
        providerName: 'roadmap.sh',
        url: 'https://roadmap.sh/system-design',
        relevanceNote: 'Hệ thống hóa kiến thức nền tảng khoa học máy tính và thiết kế hệ thống.',
      },
    ],
  },
  {
    prefix: 'skills.domain_knowledge',
    items: [
      {
        title: 'Google Engineering Practices & Applied AI Guides',
        providerName: 'Google',
        url: 'https://google.github.io/eng-practices/',
        relevanceNote: 'Chuẩn thực hành kỹ thuật phần mềm và áp dụng kiến thức miền vào dự án thực tế.',
      },
    ],
  },
  {
    prefix: 'languages.',
    items: [
      {
        title: 'British Council — English Skills & Workplace Communication',
        providerName: 'British Council',
        url: 'https://learnenglish.britishcouncil.org/skills',
        relevanceNote: 'Tài liệu rèn luyện đọc hiểu tài liệu kỹ thuật và giao tiếp ngoại ngữ công việc.',
      },
    ],
  },
  {
    prefix: 'certifications.',
    items: [
      {
        title: 'Coursera — Professional Certificate Tracks',
        providerName: 'Coursera',
        url: 'https://www.coursera.org/professional-certificates',
        relevanceNote: 'Tham khảo lộ trình ôn luyện và chuẩn bị chứng chỉ chuyên môn theo ngành.',
      },
    ],
  },
  {
    prefix: 'evidence.',
    items: [
      {
        title: 'GitHub Docs — Documenting Your Projects with README',
        providerName: 'GitHub',
        url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes',
        relevanceNote: 'Hướng dẫn viết mô tả kiến trúc, kết quả đo lường và liên kết demo rõ ràng trong dự án.',
      },
    ],
  },
  {
    prefix: 'soft_skills.',
    items: [
      {
        title: 'Atlassian Team Playbook — Communication & Collaboration',
        providerName: 'Atlassian',
        url: 'https://www.atlassian.com/team-playbook',
        relevanceNote: 'Phương pháp giao tiếp kỹ thuật, phối hợp nhóm và giải quyết vấn đề có cấu trúc.',
      },
    ],
  },
  {
    prefix: 'experience.',
    items: [
      {
        title: 'Tech Interview Handbook — Resume & Experience Framing',
        providerName: 'Tech Interview Handbook',
        url: 'https://www.techinterviewhandbook.org/resume/',
        relevanceNote: 'Cách trình bày kinh nghiệm, dự án và số liệu tác động định lượng vào CV.',
      },
    ],
  },
  {
    prefix: 'education.',
    items: [
      {
        title: 'MIT OpenCourseWare — Computer Science & Engineering',
        providerName: 'MIT OpenCourseWare',
        url: 'https://ocw.mit.edu/search/?d=Electrical%20Engineering%20and%20Computer%20Science',
        relevanceNote: 'Tài liệu học thuật chính thống bổ sung kiến thức nền tảng tương ứng bậc đại học.',
      },
    ],
  },
];

// Nguồn mặc định cuối cùng khi không khớp bất kỳ nhóm chuyên biệt nào.
const DEFAULT_FALLBACK_ITEMS: LearningResourceItem[] = [
  {
    title: 'roadmap.sh — Developer Roadmaps & Best Practices',
    providerName: 'roadmap.sh',
    url: 'https://roadmap.sh/best-practices',
    relevanceNote: 'Tài liệu tham khảo có hệ thống giúp bổ sung kiến thức và minh chứng dự án thực tế.',
  },
];

/**
 * Adapter tìm kiếm tài liệu học tập thích ứng cho phân hệ Skill Gap (UC-JM-03):
 * - Nếu đã cấu hình `SKILL_GAP_RAG_URL`: gọi dịch vụ Qdrant/FastAPI qua `POST ${SKILL_GAP_RAG_URL}/resources/search`
 *   (tùy chọn gửi kèm `X-API-Key` từ `SKILL_GAP_RAG_API_KEY` và tự gắn header bỏ qua cảnh báo trình duyệt khi dùng tunnel ngrok).
 *   Khi dịch vụ RAG lỗi sẽ ném lỗi để `SkillGapService` cô lập trạng thái `failed` cho mục đó (FR-JM-30).
 * - Nếu chưa cấu hình `SKILL_GAP_RAG_URL`: tra cứu danh mục tài liệu chính thống đã kiểm chứng cục bộ
 *   theo `canonicalCode` và tiền tố `featureKey`, luôn trả về URL `https://` hợp lệ với DB CHECK constraint.
 */
@Injectable()
export class AdaptiveLearningResourceProvider
  implements LearningResourceProvider
{
  private readonly logger = new Logger(AdaptiveLearningResourceProvider.name);

  constructor(private readonly configService: ConfigService) {}

  // Tìm tối đa `limit` tài liệu học tập phù hợp với điều kiện còn thiếu của yêu cầu JD.
  async findResources(
    query: LearningResourceQuery,
  ): Promise<LearningResourceItem[]> {
    const limit = Math.max(1, Math.min(query.limit ?? 3, 10));
    const ragUrl = (
      this.configService.get<string>('SKILL_GAP_RAG_URL') ?? ''
    ).trim();

    if (ragUrl) {
      return this.fetchFromRagService(ragUrl, query, limit);
    }

    return this.lookupFromVerifiedCatalog(query, limit);
  }

  // Gọi HTTP POST tới dịch vụ Qdrant/FastAPI khi biến môi trường SKILL_GAP_RAG_URL được cấu hình.
  private async fetchFromRagService(
    ragUrl: string,
    query: LearningResourceQuery,
    limit: number,
  ): Promise<LearningResourceItem[]> {
    const rawTimeout = (
      this.configService.get<string>('SKILL_GAP_RAG_TIMEOUT_MS') ?? ''
    ).trim();
    const parsedTimeout = Number(rawTimeout);
    const timeoutMs =
      Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.floor(parsedTimeout)
        : DEFAULT_RAG_TIMEOUT_MS;

    const normalizedRagUrl = ragUrl.replace(/\/+$/, '');
    const ragApiKey = (
      this.configService.get<string>('SKILL_GAP_RAG_API_KEY') ?? ''
    ).trim();
    // Đưa cả URL tunnel (có/không dấu '/' cuối) và khóa API RAG vào danh sách lọc ẩn
    // để `sanitizeLlmErrorMessage` che sạch bí mật trước khi ghi log hoặc ném Error ra ngoài.
    const secretsToMask =
      normalizedRagUrl !== ragUrl ? [ragUrl, normalizedRagUrl] : [ragUrl];
    if (ragApiKey) {
      secretsToMask.push(ragApiKey);
    }
    const endpoint = `${normalizedRagUrl}/resources/search`;

    // Gắn header Content-Type, tùy chọn X-API-Key khi dịch vụ FastAPI bật xác thực,
    // và gắn thêm `ngrok-skip-browser-warning` nếu URL tunnel thuộc ngrok để tránh nhận trang HTML cảnh báo.
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (ragApiKey) {
      headers['X-API-Key'] = ragApiKey;
    }
    if (normalizedRagUrl.toLowerCase().includes('ngrok')) {
      headers['ngrok-skip-browser-warning'] = 'true';
    }

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          featureKey: query.featureKey, // Nhóm thuộc tính KB (Tầng 2)
          canonicalCode: query.canonicalCode ?? null, // Mã chuẩn KB (Tầng 1)
          label: query.label, // Nhãn kỹ năng/điều kiện còn thiếu
          jdQuote: query.jdQuote ?? null, // Trích dẫn JD giúp tìm trúng Deep Link
          targetRole: query.targetRole ?? null, // Mã vai trò SPEC_* ưu tiên tài liệu theo Role
          limit,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const safeMsg = sanitizeLlmErrorMessage(rawMsg, secretsToMask);
      this.logger.warn(`Không thể kết nối dịch vụ Skill Gap RAG: ${safeMsg}`);
      throw new Error(
        `Không thể kết nối dịch vụ tra cứu tài liệu RAG: ${safeMsg}`,
      );
    }

    if (!response.ok) {
      throw new Error(
        `Dịch vụ tra cứu tài liệu RAG trả về mã lỗi HTTP ${response.status}.`,
      );
    }

    const payload = (await response.json()) as
      | { items?: unknown[]; resources?: unknown[] }
      | unknown[];
    const rawItems = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : Array.isArray(payload?.resources)
          ? payload.resources
          : [];

    const validItems: LearningResourceItem[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const record = raw as Record<string, unknown>;
      const title =
        typeof record.title === 'string' ? record.title.trim() : '';
      const providerName =
        typeof record.providerName === 'string'
          ? record.providerName.trim()
          : typeof record.provider_name === 'string'
            ? record.provider_name.trim()
            : '';
      const url = typeof record.url === 'string' ? record.url.trim() : '';
      const relevanceNote =
        typeof record.relevanceNote === 'string'
          ? record.relevanceNote.trim()
          : typeof record.relevance_note === 'string'
            ? record.relevance_note.trim()
            : '';

      if (!title || !providerName || !VALID_HTTP_URL_REGEX.test(url)) {
        continue;
      }

      // Đọc các trường làm giàu tùy chọn (snake_case hoặc camelCase) để truyền cho LLM ở SkillGapService.
      const level =
        typeof record.level === 'string' && record.level.trim()
          ? record.level.trim()
          : null;
      const resourceType =
        typeof record.resourceType === 'string' && record.resourceType.trim()
          ? record.resourceType.trim()
          : typeof record.resource_type === 'string' &&
              record.resource_type.trim()
            ? record.resource_type.trim()
            : null;
      const language =
        typeof record.language === 'string' && record.language.trim()
          ? record.language.trim()
          : null;
      const rawSummary =
        typeof record.contentSummary === 'string'
          ? record.contentSummary.trim()
          : typeof record.content_summary === 'string'
            ? record.content_summary.trim()
            : '';

      validItems.push({
        title: title.slice(0, 300),
        providerName: providerName.slice(0, 150),
        url,
        relevanceNote:
          relevanceNote ||
          `Tài liệu tham khảo trực tiếp cho yêu cầu '${query.label}'.`,
        ...(level ? { level } : {}),
        ...(resourceType ? { resourceType } : {}),
        ...(language ? { language } : {}),
        ...(rawSummary ? { contentSummary: rawSummary.slice(0, 500) } : {}),
      });

      if (validItems.length >= limit) {
        break;
      }
    }

    return validItems;
  }

  // Tra cứu danh mục tài liệu chính thống cục bộ theo canonicalCode, tiền tố featureKey và fallback an toàn.
  private lookupFromVerifiedCatalog(
    query: LearningResourceQuery,
    limit: number,
  ): LearningResourceItem[] {
    const code = (query.canonicalCode ?? '').trim().toUpperCase();
    if (code && CANONICAL_RESOURCE_CATALOG[code]) {
      return CANONICAL_RESOURCE_CATALOG[code].slice(0, limit);
    }

    const featureKey = (query.featureKey ?? '').trim().toLowerCase();
    const matchedPrefix = FEATURE_PREFIX_CATALOG.find((entry) =>
      featureKey.startsWith(entry.prefix),
    );
    if (matchedPrefix) {
      return matchedPrefix.items.slice(0, limit);
    }

    return DEFAULT_FALLBACK_ITEMS.slice(0, limit);
  }
}
