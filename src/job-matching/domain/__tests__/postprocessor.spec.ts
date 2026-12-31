import { KbLoaderService } from '../../services/kb-loader.service';

import {
  buildRequirementUnits,
  findQuoteSpan,
  formatFactSummary,
  mapEvidenceTypeToDb,
  mapFeatureKeyToCategory,
  mapGroupOperatorToDb,
  parseLlmJsonPayload,
  postprocessCvExtraction,
  postprocessJdExtraction,
  stripMarkdownFences,
  verifyQuoteInSource,
} from '../postprocessor';

/**
 * Bộ kiểm thử đơn vị cho tầng hậu kiểm LLM và gom nhóm đơn vị yêu cầu (`postprocessor.ts`).
 *
 * Mục tiêu:
 * - Xác minh bóc vỏ Markdown fence và parse JSON an toàn (`stripMarkdownFences`, `parseLlmJsonPayload`).
 * - Xác minh đối chiếu trích dẫn nguyên văn (`findQuoteSpan`, `verifyQuoteInSource`), gồm gộp khoảng trắng,
 *   quy đổi dấu câu typographic 1-1 và fallback không phân biệt hoa/thường chỉ khi dài >= 20 ký tự.
 * - Xác minh `postprocessJdExtraction` chặn hallucination, chuẩn hóa alias, kiểm tra thực thể chặt,
 *   gắn cờ `unresolved` / `ambiguous`, làm sạch đồ thị nhóm (tách EQUIVALENCE_UNRESOLVED, cắt chu trình DFS)
 *   và ép `importance = 'unspecified'` cho nhóm không chấm điểm.
 * - Xác minh `buildRequirementUnits` theo BR-JM-02, `postprocessCvExtraction` và các hàm ánh xạ DB.
 */
describe('postprocessor (Hậu kiểm LLM & gom đơn vị yêu cầu)', () => {
  let kbService: KbLoaderService;

  // Nạp Knowledge Base thật 1 lần dùng chung cho toàn bộ ca hậu kiểm.
  beforeAll(() => {
    kbService = new KbLoaderService();
    kbService.onModuleInit();
  });

  describe('Bóc vỏ Markdown fence và parse JSON (stripMarkdownFences / parseLlmJsonPayload)', () => {
    // Kiểm tra bóc tách vỏ ```json ... ``` và cắt đối tượng JSON khi LLM thêm lời dẫn xung quanh.
    it('bóc vỏ ```json và trích xuất object JSON kể cả khi có chữ thừa bao quanh', () => {
      const fenced = '```json\n{"facts": [], "groups": []}\n```';
      expect(stripMarkdownFences(fenced)).toBe('{"facts": [], "groups": []}');
      expect(parseLlmJsonPayload(fenced)).toEqual({ facts: [], groups: [] });

      const withProse = 'Kết quả bóc tách như sau:\n{"status":"ok","count":2}\nXin cảm ơn.';
      expect(parseLlmJsonPayload(withProse)).toEqual({ status: 'ok', count: 2 });
    });

    // Từ chối chuỗi rỗng, JSON mảng hoặc giá trị nguyên thủy không phải object.
    it.each(['', '   \n  ', '[]', '"text"', '123', 'null'])(
      'ném lỗi khi đầu vào rỗng hoặc JSON gốc không phải object: %p',
      (badInput) => {
        expect(() => parseLlmJsonPayload(badInput)).toThrow();
      },
    );
  });

  describe('Đối chiếu trích dẫn nguyên văn (findQuoteSpan / verifyQuoteInSource)', () => {
    // Kiểm tra khớp chính xác, gộp khoảng trắng liên tiếp và quy đổi dấu câu typographic 1-1 trên chuỗi gốc.
    it('tìm đúng [start, end] trên haystack gốc khi gộp khoảng trắng và dấu câu typographic', () => {
      const haystack = 'Yêu cầu:\n  Thành thạo   Node.js — “TypeScript” & ‘NestJS’.';
      const quote = 'Thành thạo Node.js - "TypeScript" & \'NestJS\'.';

      const span = findQuoteSpan(haystack, quote);
      expect(span).not.toBeNull();
      expect(haystack.slice(span![0], span![1])).toBe(
        'Thành thạo   Node.js — “TypeScript” & ‘NestJS’.',
      );

      const verified = verifyQuoteInSource(haystack, `  ${quote}  `);
      expect(verified).toEqual({
        quote: 'Thành thạo   Node.js — “TypeScript” & ‘NestJS’.',
        spanStart: span![0],
        spanEnd: span![1],
      });
    });

    // Bảo đảm fallback không phân biệt hoa/thường CHỈ kích hoạt với đoạn trích dài >= 20 ký tự.
    it('chỉ bật fallback không phân biệt hoa/thường khi quote chuẩn hóa dài >= 20 ký tự', () => {
      const shortHaystack = 'Cần biết ReactJS.';
      // "biết reactjs." dài 13 ký tự (< 20) khác chữ hoa -> phải trả null.
      expect(findQuoteSpan(shortHaystack, 'biết reactjs.')).toBeNull();

      const longHaystack = 'Kinh nghiệm phát triển Hệ Thống Backend Phân Tán với NodeJS.';
      const longLowerQuote = 'kinh nghiệm phát triển hệ thống backend phân tán với nodejs.';
      expect(longLowerQuote.length).toBeGreaterThanOrEqual(20);

      const span = findQuoteSpan(longHaystack, longLowerQuote);
      expect(span).toEqual([0, longHaystack.length]);
    });

    // Khớp trích dẫn khi PDF ngắt dòng cạnh dấu câu nhưng vẫn từ chối tuyệt đối trích dẫn bị chèn từ lạ (BR-JM-04).
    it('khớp được trích dẫn ngắt dòng cạnh dấu câu nhưng vẫn chặn quote bị chèn chữ sai', () => {
      const pdfWrapped =
        'Kinh nghiệm VXLAN\n, and Spanning Tree; deploy qua Fastlane\n/ GitHub Actions. Tiếng Anh (Giao\ntiếp & đọc hiểu kỹ thuật).';

      const commaSpan = findQuoteSpan(pdfWrapped, 'VXLAN, and Spanning Tree');
      expect(commaSpan).not.toBeNull();
      expect(pdfWrapped.slice(commaSpan![0], commaSpan![1])).toBe(
        'VXLAN\n, and Spanning Tree',
      );

      const slashSpan = findQuoteSpan(pdfWrapped, 'Fastlane/ GitHub Actions');
      expect(slashSpan).not.toBeNull();
      expect(pdfWrapped.slice(slashSpan![0], slashSpan![1])).toBe(
        'Fastlane\n/ GitHub Actions',
      );

      // Chèn thêm từ "comm" không có trong văn bản gốc -> bắt buộc trả về null.
      expect(
        findQuoteSpan(pdfWrapped, 'Giao\ncomm tiếp & đọc hiểu kỹ thuật'),
      ).toBeNull();
    });
  });

  describe('Hậu kiểm JD (postprocessJdExtraction)', () => {
    // Trường hợp JSON lỗi hoặc thiếu mảng facts/groups phải trả về status = 'extraction_failed'.
    it('trả về extraction_failed khi JSON hỏng hoặc thiếu schema facts/groups', () => {
      const badJson = postprocessJdExtraction('{không phải json', 'JD mẫu', kbService);
      expect(badJson.status).toBe('extraction_failed');
      expect(badJson.errorCode).toBe('invalid_json');

      const badSchema = postprocessJdExtraction('{"groups": []}', 'JD mẫu', kbService);
      expect(badSchema.status).toBe('extraction_failed');
      expect(badSchema.errorCode).toBe('invalid_payload_schema');
    });

    // Kiểm tra chặn hallucination: trích dẫn bịa, feature_key không tồn tại và giá trị ngoài allowedValues.
    it('loại bỏ fact bịa trích dẫn, sai feature_key hoặc sai enum vào rejectedHallucinations', () => {
      const jdText = 'Yêu cầu làm việc full-time và thành thạo TypeScript.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_ok',
            feature_key: 'skills.programming_languages',
            value: 'TypeScript',
            importance: 'required',
            source: { section: 'requirements', quote: 'TypeScript' },
          },
          {
            id: 'f_hallucinated_quote',
            feature_key: 'skills.tools',
            value: 'Kubernetes',
            importance: 'required',
            source: { section: 'requirements', quote: 'Kubernetes 5 năm' },
          },
          {
            id: 'f_unknown_feat',
            feature_key: 'skills.magic_wand',
            value: 'Magic',
            importance: 'required',
            source: { section: 'requirements', quote: 'TypeScript' },
          },
          {
            id: 'f_bad_enum',
            feature_key: 'work.arrangement',
            value: 'on_the_moon',
            importance: 'preferred',
            source: { section: 'requirements', quote: 'full-time' },
          },
        ],
        groups: [],
      });

      const result = postprocessJdExtraction(llmJson, jdText, kbService);
      expect(result.status).toBe('ok');
      expect(result.facts.map((f) => f.id)).toEqual(['f_ok']);
      expect(result.rejectedHallucinations.map((r) => [r.factId, r.reason])).toEqual([
        ['f_hallucinated_quote', 'quote_not_found_in_source'],
        ['f_unknown_feat', 'unknown_feature_key'],
        ['f_bad_enum', 'invalid_enum_value'],
      ]);
    });

    // Kiểm tra quy đổi alias lệch tên, kiểm tra thực thể chặt và ép importance = 'unspecified' cho nhóm không chấm điểm.
    it('chuẩn hóa alias lệch tên, kiểm tra thực thể chặt và ép importance của nhóm bối cảnh/not_required về unspecified', () => {
      const jdText =
        'Tuyển Backend Engineer tại Hà Nội. Có tư duy phát triển (growth mindset), đã làm 2 dự án thực tế, dùng Maya và InternalCustomTool, không yêu cầu kinh nghiệm, không giới hạn tuổi 22-30.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_growth',
            feature_key: 'soft_skills.growth_mindset',
            value: 'growth mindset',
            importance: 'preferred',
            source: { section: 'requirements', quote: 'growth mindset' },
          },
          {
            id: 'f_proj',
            feature_key: 'experience.projects',
            value: { kind_raw: 'dự án thực tế', quantity: 2 },
            importance: 'required',
            source: { section: 'requirements', quote: '2 dự án thực tế' },
          },
          {
            id: 'f_strict_reresolve',
            feature_key: 'skills.tools',
            canonical_id: 'TOOL_ADOBE', // Gán nhầm hãng Adobe cho Maya -> bị hủy rồi tra cứu lại đúng TOOL_3D_CAD.
            value: 'Maya',
            importance: 'required',
            source: { section: 'requirements', quote: 'Maya' },
          },
          {
            id: 'f_strict_null',
            feature_key: 'skills.tools',
            canonical_id: 'TOOL_ADOBE', // Công cụ nội bộ không có trong KB -> hủy TOOL_ADOBE và đặt về null.
            value: 'InternalCustomTool',
            importance: 'required',
            source: { section: 'requirements', quote: 'InternalCustomTool' },
          },
          {
            id: 'f_ctx',
            feature_key: 'job.specializations',
            value: 'Backend Engineer',
            importance: 'required',
            source: { section: 'header', quote: 'Backend Engineer' },
          },
          {
            id: 'f_src',
            feature_key: 'conditions.age',
            value: { min: 22, max: 30, unit: 'year' },
            importance: 'required',
            source: { section: 'other', quote: 'tuổi 22-30' },
          },
          {
            id: 'f_exp_not_req',
            feature_key: 'experience.duration',
            value: { amount: 0, unit: 'year', requirement_mode: 'not_required' },
            importance: 'required',
            source: { section: 'requirements', quote: 'không yêu cầu kinh nghiệm' },
          },
        ],
        groups: [],
      });

      const result = postprocessJdExtraction(llmJson, jdText, kbService);
      const byId = new Map(result.facts.map((f) => [f.id, f]));

      expect(byId.get('f_growth')?.featureKey).toBe('soft_skills.core');
      expect(byId.get('f_growth')?.canonicalId).toBe('SOFT_GROWTH_MINDSET');
      expect(byId.get('f_proj')?.featureKey).toBe('evidence.projects');
      expect(byId.get('f_strict_reresolve')?.canonicalId).toBe('TOOL_3D_CAD');
      expect(byId.get('f_strict_null')?.canonicalId).toBeNull();
      expect(byId.get('f_ctx')?.importance).toBe('unspecified');
      expect(byId.get('f_src')?.importance).toBe('unspecified');
      expect(byId.get('f_exp_not_req')?.importance).toBe('unspecified');
    });

    // Kiểm tra gắn cờ unresolved cho trường top / tương đương và ambiguous cho trường đa cơ sở thiếu địa danh.
    it('gắn cờ unresolved cho trường top / or equivalent và ambiguous cho trường đa cơ sở thiếu cơ sở', () => {
      const jdText =
        'Ưu tiên tốt nghiệp từ leading universities hoặc Đại học Bách khoa (không bắt buộc nếu có bằng Đại học Bách khoa Hà Nội), chứng chỉ IELTS 6.5 hoặc tương đương.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_top',
            feature_key: 'education.institution_group',
            value: 'leading universities',
            importance: 'preferred',
            source: { section: 'edu', quote: 'leading universities' },
          },
          {
            id: 'f_bk_ambig',
            feature_key: 'education.institutions',
            value: 'Đại học Bách khoa',
            importance: 'preferred',
            source: { section: 'edu', quote: 'Đại học Bách khoa' },
          },
          {
            id: 'f_cn_ambig',
            feature_key: 'education.institutions',
            value: 'Đại học Công nghiệp',
            importance: 'preferred',
            source: { section: 'edu', quote: 'Đại học Bách khoa' }, // dùng quote có thật để test regex trên value
          },
          {
            id: 'f_gt_ambig',
            feature_key: 'education.institutions',
            value: 'Đại học Giao thông Vận tải',
            importance: 'preferred',
            source: { section: 'edu', quote: 'Đại học Bách khoa' },
          },
          {
            id: 'f_bk_hanoi',
            feature_key: 'education.institutions',
            value: 'Đại học Bách khoa Hà Nội',
            importance: 'preferred',
            source: { section: 'edu', quote: 'Đại học Bách khoa Hà Nội' },
          },
          {
            id: 'f_equiv',
            feature_key: 'languages.certificates',
            value: 'hoặc tương đương',
            importance: 'required',
            source: { section: 'lang', quote: 'hoặc tương đương' },
          },
        ],
        groups: [],
      });

      const result = postprocessJdExtraction(llmJson, jdText, kbService);
      const byId = new Map(result.facts.map((f) => [f.id, f]));

      expect(byId.get('f_top')?.state).toBe('unresolved');
      expect(byId.get('f_top')?.canonicalId).toBe('INST_GRP_PRESTIGE');
      expect(byId.get('f_bk_ambig')?.state).toBe('ambiguous');
      expect(byId.get('f_cn_ambig')?.state).toBe('ambiguous');
      expect(byId.get('f_gt_ambig')?.state).toBe('ambiguous');
      expect(byId.get('f_bk_hanoi')?.state).toBe('extracted');
      expect(byId.get('f_equiv')?.state).toBe('unresolved');
    });

    // Kiểm tra làm sạch đồ thị nhóm: tách EQUIVALENCE_UNRESOLVED hỗn hợp, cắt chu trình DFS và xóa nhóm gãy/rỗng.
    it('tách nhóm EQUIVALENCE_UNRESOLVED hỗn hợp, cắt chu trình nhóm bằng DFS và loại bỏ nhóm rỗng', () => {
      const jdText = 'Yêu cầu có IELTS 6.5 hoặc tương đương; biết Docker và Kubernetes.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_ielts',
            feature_key: 'languages.certificates',
            value: { name: 'IELTS', score: 6.5 },
            importance: 'required',
            source: { section: 'lang', quote: 'IELTS 6.5' },
          },
          {
            id: 'f_equiv',
            feature_key: 'languages.certificates',
            value: 'hoặc tương đương',
            importance: 'required',
            source: { section: 'lang', quote: 'hoặc tương đương' },
          },
          {
            id: 'f_docker',
            feature_key: 'skills.tools',
            value: 'Docker',
            importance: 'required',
            source: { section: 'tech', quote: 'Docker' },
          },
          {
            id: 'f_k8s',
            feature_key: 'skills.tools',
            value: 'Kubernetes',
            importance: 'required',
            source: { section: 'tech', quote: 'Kubernetes' },
          },
        ],
        groups: [
          {
            id: 'g_mixed_equiv',
            operator: 'EQUIVALENCE_UNRESOLVED',
            member_ids: ['f_ielts', 'f_equiv'],
          },
          {
            id: 'g_cycle_a',
            operator: 'AND',
            member_ids: ['f_docker', 'g_cycle_b'],
          },
          {
            id: 'g_cycle_b',
            operator: 'AND',
            member_ids: ['f_k8s', 'g_cycle_a'], // Chu trình g_cycle_a -> g_cycle_b -> g_cycle_a
          },
          {
            id: 'g_broken_empty',
            operator: 'OR',
            member_ids: ['f_da_bi_loai'],
          },
        ],
      });

      const result = postprocessJdExtraction(llmJson, jdText, kbService);
      const groupsById = new Map(result.groups.map((g) => [g.id, g]));

      // Nhóm hỗn hợp được tách thành cha OR + nhóm con EQUIVALENCE_UNRESOLVED.
      expect(groupsById.get('g_mixed_equiv')?.operator).toBe('OR');
      expect(groupsById.get('g_mixed_equiv')?.memberIds).toEqual([
        'f_ielts',
        'g_mixed_equiv_equiv',
      ]);
      expect(groupsById.get('g_mixed_equiv_equiv')?.operator).toBe(
        'EQUIVALENCE_UNRESOLVED',
      );
      expect(groupsById.get('g_mixed_equiv_equiv')?.parentGroupId).toBe(
        'g_mixed_equiv',
      );

      // Chu trình được cắt tại cạnh quay ngược g_cycle_b -> g_cycle_a.
      expect(groupsById.get('g_cycle_b')?.memberIds).toEqual(['f_k8s']);
      expect(groupsById.get('g_cycle_a')?.memberIds).toEqual(['f_docker', 'g_cycle_b']);

      // Nhóm chỉ chứa fact không tồn tại bị loại bỏ hoàn toàn.
      expect(groupsById.has('g_broken_empty')).toBe(false);
    });

    // Xác minh state='unresolved' được kiểm tra trước enum và các biến thể enum phổ biến được chuẩn hóa sạch.
    it('giữ lại fact unresolved/tương đương và chuẩn hóa biến thể enum hợp lệ thay vì bác bỏ', () => {
      const jdText =
        'Tốt nghiệp Bachelor’s degree hoặc equivalent practical experience; chấp nhận Cao đẳng/Đại học và projects with a completed product.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_equiv',
            feature_key: 'education.qualification_level',
            value: 'equivalent practical experience',
            state: 'unresolved',
            importance: 'required',
            source: { quote: 'equivalent practical experience', section: 'requirements' },
          },
          {
            id: 'f_bachelor',
            feature_key: 'education.qualification_level',
            value: 'Bachelor’s degree',
            state: 'extracted',
            importance: 'required',
            source: { quote: 'Bachelor’s degree', section: 'requirements' },
          },
          {
            id: 'f_col_uni',
            feature_key: 'education.qualification_level',
            value: 'Cao đẳng/Đại học',
            state: 'extracted',
            importance: 'required',
            source: { quote: 'Cao đẳng/Đại học', section: 'requirements' },
          },
          {
            id: 'f_ctx',
            feature_key: 'experience.accepted_contexts',
            value: ['projects with a completed product'],
            state: 'extracted',
            importance: 'preferred',
            source: { quote: 'projects with a completed product', section: 'requirements' },
          },
        ],
        groups: [],
      });

      const res = postprocessJdExtraction(llmJson, jdText, kbService);
      expect(res.rejectedHallucinations).toEqual([]);
      const byId = new Map(res.facts.map((f) => [f.id, f]));
      expect(byId.get('f_equiv')?.state).toBe('unresolved');
      expect(byId.get('f_bachelor')?.value).toBe('university');
      expect(byId.get('f_bachelor')?.canonicalId).toBe('QUAL_UNIVERSITY');
      expect(byId.get('f_col_uni')?.value).toBe('college');
      expect(byId.get('f_col_uni')?.canonicalId).toBe('QUAL_COLLEGE');
      expect(byId.get('f_ctx')?.value).toEqual(['personal_project']);
    });

    // Định dạng displayLabel dễ đọc cho languages.usage, work.on_call_shift, evidence.portfolio và duration thiếu amount.
    it('định dạng displayLabel thân thiện thay vì chuỗi JSON thô', () => {
      expect(
        formatFactSummary(
          { language: 'English', skills: ['reading', 'writing'], level_raw: 'Fluent' },
          'languages.usage',
        ),
      ).toBe('Tiếng Anh (reading, writing - Fluent)');
      expect(
        formatFactSummary(
          { required: true, shift_type_raw: 'on-call rotation', frequency_raw: null },
          'work.on_call_shift',
        ),
      ).toBe('on-call rotation');
      expect(
        formatFactSummary(
          { kind: 'portfolio', quantity: null, format_raw: 'portfolio of shipped mobile products' },
          'evidence.portfolio',
        ),
      ).toBe('portfolio of shipped mobile products');
      expect(
        formatFactSummary(
          { amount: null, unit: null, requirement_mode: 'not_required', scope_raw: 'professional experience is not required' },
          'experience.duration',
        ),
      ).toBe('professional experience is not required');
    });
  });

  describe('Gom nhóm đơn vị yêu cầu buildRequirementUnits (BR-JM-02)', () => {
    // Kiểm tra gom OR/EXAMPLE thành 1 unit, giữ riêng SINGLE/AND và đẩy job_context_only/unresolved sang excluded.
    it('gom OR/EXAMPLE thành 1 RequirementUnit (OR), tách SINGLE/AND và loại fact không chấm điểm', () => {
      const jdText =
        'Tuyển Backend tại HCM. Yêu cầu PostgreSQL hoặc MySQL; biết Git và Docker; sử dụng Redis; tốt nghiệp trường top.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_spec',
            feature_key: 'job.specializations',
            value: 'Backend',
            importance: 'required',
            source: { section: 'header', quote: 'Backend' },
          },
          {
            id: 'f_pg',
            feature_key: 'skills.databases',
            value: 'PostgreSQL',
            importance: 'preferred',
            source: { section: 'tech', quote: 'PostgreSQL' },
          },
          {
            id: 'f_mysql',
            feature_key: 'skills.databases',
            value: 'MySQL',
            importance: 'required',
            source: { section: 'tech', quote: 'MySQL' },
          },
          {
            id: 'f_git',
            feature_key: 'skills.tools',
            value: 'Git',
            importance: 'required',
            source: { section: 'tech', quote: 'Git' },
          },
          {
            id: 'f_docker',
            feature_key: 'skills.tools',
            value: 'Docker',
            importance: 'required',
            source: { section: 'tech', quote: 'Docker' },
          },
          {
            id: 'f_redis',
            feature_key: 'skills.databases',
            value: 'Redis',
            importance: 'unspecified',
            source: { section: 'tech', quote: 'Redis' },
          },
          {
            id: 'f_top_uni',
            feature_key: 'education.institution_group',
            value: 'trường top',
            importance: 'preferred',
            source: { section: 'edu', quote: 'trường top' },
          },
        ],
        groups: [
          {
            id: 'g_db_or',
            operator: 'OR',
            member_ids: ['f_pg', 'f_mysql'],
          },
          {
            id: 'g_tools_and',
            operator: 'AND',
            member_ids: ['f_git', 'f_docker'],
          },
        ],
      });

      const jdResult = postprocessJdExtraction(llmJson, jdText, kbService);
      const { units, excluded } = buildRequirementUnits(jdResult, kbService);

      // job.specializations (job_context_only) và trường top (unresolved) phải vào excluded.
      expect(excluded.map((e) => e.fact.id)).toEqual(['f_spec', 'f_top_uni']);

      // Có đúng 4 đơn vị yêu cầu: 1 nhóm OR (g_db_or) + 2 thành viên AND (f_git, f_docker) + 1 đơn vị lẻ (f_redis).
      expect(units).toHaveLength(4);
      const orUnit = units.find((u) => u.unitId === 'g_db_or');
      expect(orUnit?.unitType).toBe('group');
      expect(orUnit?.dbLogicOperator).toBe('OR');
      expect(orUnit?.importance).toBe('required'); // Giữ mức cao nhất của nhánh thành viên.
      expect(orUnit?.members.map((m) => m.id)).toEqual(['f_pg', 'f_mysql']);

      const gitUnit = units.find((u) => u.unitId === 'f_git');
      expect(gitUnit?.dbLogicOperator).toBe('AND');
      const redisUnit = units.find((u) => u.unitId === 'f_redis');
      expect(redisUnit?.dbLogicOperator).toBe('SINGLE');
    });

    // Kiểm tra loại work.*, SOFT_GROWTH_MINDSET, khẩu hiệu clean code sang excluded và hạ SOFT_COMMUNICATION về preferred.
    it('loại điều kiện làm việc, 5 thái độ chung, clean code và hạ trần kỹ năng mềm quan trọng về preferred', () => {
      const jdText =
        'Làm việc full-time, yêu cầu Clean Architecture, clean code, growth mindset và giao tiếp tốt.';
      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_ft',
            feature_key: 'work.employment_type',
            value: 'full_time',
            importance: 'required',
            source: { section: 'requirements', quote: 'full-time' },
          },
          {
            id: 'f_growth',
            feature_key: 'soft_skills.core',
            canonical_id: 'SOFT_GROWTH_MINDSET',
            value: 'growth mindset',
            importance: 'required',
            source: { section: 'requirements', quote: 'growth mindset' },
          },
          {
            id: 'f_clean',
            feature_key: 'skills.foundations',
            canonical_id: 'FOUND_CLEAN_CODE',
            value: { name: 'clean code' },
            importance: 'required',
            source: { section: 'requirements', quote: 'clean code' },
          },
          {
            id: 'f_arch',
            feature_key: 'skills.foundations',
            canonical_id: 'FOUND_CLEAN_CODE',
            value: { name: 'Clean Architecture' },
            importance: 'required',
            source: { section: 'requirements', quote: 'Clean Architecture' },
          },
          {
            id: 'f_comm',
            feature_key: 'soft_skills.core',
            canonical_id: 'SOFT_COMMUNICATION',
            value: 'giao tiếp tốt',
            importance: 'required',
            source: { section: 'requirements', quote: 'giao tiếp tốt' },
          },
        ],
        groups: [],
      });

      const jdResult = postprocessJdExtraction(llmJson, jdText, kbService);
      const { units, excluded } = buildRequirementUnits(jdResult, kbService);

      // Xác minh 3 trường hợp: `work.*`, `SOFT_GROWTH_MINDSET`, khẩu hiệu `"clean code"` bị đẩy vào `excluded`;
      // `Clean Architecture` giữ mức `required`; còn `SOFT_COMMUNICATION` bị hạ trần xuống `preferred`.
      expect(excluded.map((e) => e.fact.id)).toEqual([
        'f_ft',
        'f_growth',
        'f_clean',
      ]);
      expect(units.map((u) => u.unitId)).toEqual(['f_arch', 'f_comm']);
      expect(units[0].importance).toBe('required');
      expect(units[1].importance).toBe('preferred');
    });

    // Kiểm tra rút gọn tiêu đề ngắn + tách/dịch mô tả tiếng Việt và loại experience.duration not_required.
    it('rút gọn displayLabel ngắn gọn, giữ requirementDescription tiếng Việt và loại kinh nghiệm not_required', () => {
      const jdText = [
        '8+ years of relevant frontend development work experience.',
        'We assess seniority through analytical judgment, ownership, and results rather than a fixed number of years.',
        'Clear written and verbal communication with technical and non-technical audiences.',
        'Demonstrated ability to design resilient distributed event-driven payment workflows.',
      ].join('\n');

      const llmJson = JSON.stringify({
        facts: [
          {
            id: 'f_exp_8y',
            feature_key: 'experience.duration',
            value: { amount: 8, unit: 'year', requirement_mode: 'required', scope_raw: 'relevant frontend development work experience' },
            importance: 'required',
            source: { section: 'requirements', quote: '8+ years of relevant frontend development work experience.' },
          },
          {
            id: 'f_exp_not_req',
            feature_key: 'experience.duration',
            value: { amount: null, unit: null, requirement_mode: 'not_required', scope_raw: 'We assess seniority through analytical judgment, ownership, and results rather than a fixed number of years.' },
            importance: 'unspecified',
            source: { section: 'requirements', quote: 'We assess seniority through analytical judgment, ownership, and results rather than a fixed number of years.' },
          },
          {
            id: 'f_comm_long',
            feature_key: 'soft_skills.core',
            canonical_id: 'SOFT_COMMUNICATION',
            value: 'Clear written and verbal communication with technical and non-technical audiences.',
            importance: 'required',
            source: { section: 'requirements', quote: 'Clear written and verbal communication with technical and non-technical audiences.' },
          },
          {
            id: 'f_arch_llm_vi',
            feature_key: 'skills.foundations',
            value: { name: 'Demonstrated ability to design resilient distributed event-driven payment workflows.' },
            title_vi: 'Kiến trúc thanh toán phân tán',
            desc_vi: 'Có kinh nghiệm thiết kế luồng thanh toán phân tán hướng sự kiện chịu lỗi cao.',
            importance: 'required',
            source: { section: 'requirements', quote: 'Demonstrated ability to design resilient distributed event-driven payment workflows.' },
          },
        ],
        groups: [],
      });

      const jdResult = postprocessJdExtraction(llmJson, jdText, kbService);
      const { units, excluded } = buildRequirementUnits(jdResult, kbService);

      // Kiểm chứng 4 kỳ vọng: (1) loại `not_required`; (2) rút gọn số năm kinh nghiệm;
      // (3) đổi `SOFT_COMMUNICATION` sang tiêu đề ngắn tiếng Việt; (4) ưu tiên `title_vi`/`desc_vi` do LLM sinh.
      expect(excluded.map((e) => e.fact.id)).toEqual(['f_exp_not_req']);
      expect(units.map((u) => u.unitId)).toEqual(['f_exp_8y', 'f_comm_long', 'f_arch_llm_vi']);

      const byId = new Map(units.map((u) => [u.unitId, u]));
      expect(byId.get('f_exp_8y')?.displayLabel).toBe('Kinh nghiệm Frontend 8+ năm');
      expect(byId.get('f_exp_8y')?.requirementDescription).toContain('8');

      expect(byId.get('f_comm_long')?.displayLabel).toBe('Giao tiếp & Trình bày');
      expect(byId.get('f_comm_long')?.requirementDescription).toBe(
        'Clear written and verbal communication with technical and non-technical audiences.',
      );

      expect(byId.get('f_arch_llm_vi')?.displayLabel).toBe('Kiến trúc thanh toán phân tán');
      expect(byId.get('f_arch_llm_vi')?.requirementDescription).toBe(
        'Có kinh nghiệm thiết kế luồng thanh toán phân tán hướng sự kiện chịu lỗi cao.',
      );
    });
  });

  describe('Hậu kiểm hồ sơ CV (postprocessCvExtraction)', () => {
    // Kiểm tra xác thực quote trên CV thật, loại quote bịa, chuẩn hóa evidenceType và gom URL GitHub.
    it('xác minh trích dẫn CV bằng findQuoteSpan, loại bỏ mục bịa và chuẩn hóa evidenceType', () => {
      const cvText =
        'Nguyễn Văn A — Backend Developer\nGitHub: https://github.com/nguyenvana\nHọc vấn: Đại học Bách khoa Hà Nội, GPA: 3.45/4.0\nDự án: Xây dựng API với NestJS và PostgreSQL\nKỹ năng: Docker\nChứng chỉ: IELTS 7.0';
      const llmCvJson = JSON.stringify({
        specializations: [
          {
            canonical_id: 'SPEC_BACKEND',
            quote: 'Backend Developer',
            section: 'header',
          },
          {
            canonical_id: 'SPEC_AI_ML',
            quote: 'Chuyên gia AI bịa đặt', // Không có trong CV -> phải bị lọc bỏ.
          },
        ],
        education: {
          institutions: [
            {
              label_vi: 'Đại học Bách khoa Hà Nội',
              quote: 'Đại học Bách khoa Hà Nội',
            },
          ],
          gpa: { score: 3.45, scale: 4.0, quote: 'GPA: 3.45/4.0' },
        },
        language_certs: [
          { name: 'IELTS', score: 7.0, quote: 'IELTS 7.0' },
        ],
        skills: [
          {
            feature_key: 'skills.frameworks',
            name: 'NestJS',
            evidence_type: 'practical_evidence',
            quote: 'Xây dựng API với NestJS và PostgreSQL',
          },
          {
            feature_key: 'skills.tools',
            name: 'Docker',
            evidence_type: 'skills_list_only',
            quote: 'Docker',
          },
        ],
        achievements_and_certs: ['IELTS 7.0', 'Giải thưởng không có thật'],
      });

      const profile = postprocessCvExtraction(llmCvJson, cvText, kbService);

      expect(profile.specializations).toHaveLength(1);
      expect(profile.specializations[0].canonicalId).toBe('SPEC_BACKEND');
      expect(profile.specializations[0].spanStart).toBe(cvText.indexOf('Backend Developer'));
      expect(profile.gpa?.score).toBe(3.45);
      expect(profile.languageCerts).toHaveLength(1);
      expect(profile.englishSignal).toBe(true);
      expect(profile.githubUrls).toEqual(['https://github.com/nguyenvana']);
      expect(profile.achievementsAndCerts).toEqual(['IELTS 7.0']);

      // Kỹ năng có bằng chứng thực hành phải chuẩn hóa sang practical_contribution và xếp trước keyword_only.
      expect(profile.skills.map((s) => [s.labelEn, s.evidenceType])).toEqual([
        ['NestJS', 'practical_contribution'],
        ['Docker', 'keyword_only'],
      ]);
    });

    // Tự phân giải mã trường đa cơ sở INST_AMBIG_BACH_KHOA về INST_HCMUT khi quote có ĐHQG TP.HCM.
    it('phân giải INST_AMBIG_BACH_KHOA về INST_HCMUT khi tên trường nêu rõ ĐHQG TP.HCM', () => {
      const cvText = 'Trường ĐH Bách khoa - ĐHQG TP.HCM (2020 - 2024)';
      const cvJson = JSON.stringify({
        specializations: [],
        education: {
          institutions: [
            {
              canonical_id: 'INST_AMBIG_BACH_KHOA',
              label_vi: 'Trường ĐH Bách khoa - ĐHQG TP.HCM',
              quote: 'Trường ĐH Bách khoa - ĐHQG TP.HCM',
            },
          ],
          majors: [],
          degree_types: [],
          study_statuses: [],
          gpa: null,
        },
        languages: { certs: [] },
        skills: [],
        soft_skills: [],
        experience_months_estimate: 0,
        achievement_and_cert_list: [],
      });

      const profile = postprocessCvExtraction(cvJson, cvText, kbService);
      expect(profile).not.toBeNull();
      expect(profile!.institutions).toHaveLength(1);
      expect(profile!.institutions[0].canonicalId).toBe('INST_HCMUT');
    });
  });

  describe('Các hàm ánh xạ enum sang PostgreSQL schema', () => {
    // Kiểm tra ánh xạ category, logic_operator và evidence_type khớp CHECK constraint của migration 002.
    it('ánh xạ đúng category, logic_operator và evidence_type', () => {
      expect(mapFeatureKeyToCategory('skills.languages')).toBe('technical_skill');
      expect(mapFeatureKeyToCategory('certifications.professional')).toBe('technical_skill');
      expect(mapFeatureKeyToCategory('soft_skills.core')).toBe('soft_skill');
      expect(mapFeatureKeyToCategory('experience.duration')).toBe('experience');
      expect(mapFeatureKeyToCategory('evidence.projects')).toBe('project');
      expect(mapFeatureKeyToCategory('education.majors')).toBe('education');
      expect(mapFeatureKeyToCategory('languages.names')).toBe('foreign_language');
      expect(mapFeatureKeyToCategory('evidence.links')).toBe('evidence_link');
      expect(mapFeatureKeyToCategory('work.arrangement')).toBe('other');

      expect(mapGroupOperatorToDb('AND')).toBe('AND');
      expect(mapGroupOperatorToDb('OR')).toBe('OR');
      expect(mapGroupOperatorToDb('EXAMPLE')).toBe('OR');
      expect(mapGroupOperatorToDb('EQUIVALENCE_UNRESOLVED')).toBe('SINGLE');
      expect(mapGroupOperatorToDb(null)).toBe('SINGLE');

      expect(mapEvidenceTypeToDb('practical_evidence')).toBe('practical_contribution');
      expect(mapEvidenceTypeToDb('practical_contribution')).toBe('practical_contribution');
      expect(mapEvidenceTypeToDb('formal_credential')).toBe('formal_credential');
      expect(mapEvidenceTypeToDb('skills_list_only')).toBe('keyword_only');
      expect(mapEvidenceTypeToDb(undefined)).toBe('keyword_only');
    });
  });
});
