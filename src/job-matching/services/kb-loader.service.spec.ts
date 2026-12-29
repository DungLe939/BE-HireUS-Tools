import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { KbManifest, RawKbGroupFile } from '../domain/types';
import { KbLoaderService, normalizeLookupText } from './kb-loader.service';

/**
 * Bộ kiểm thử đơn vị cho `KbLoaderService`.
 *
 * Mục tiêu:
 * - Xác minh nạp đủ 10 nhóm, 52 feature và 420 mục taxonomy từ thư mục KB thật.
 * - Kiểm tra quy tắc cô lập `resolveCanonicalId` theo từng `featureKey` (tránh rò rỉ chéo).
 * - Kiểm tra các hàm tra cứu `isValidFeatureKey`, `getScoringRole`, `isAllowedValue`,
 *   `validateCanonicalIdForFeature` và quan hệ chuyên môn `BR-JM-01` (`getSpecializationRelation`).
 */
describe('KbLoaderService', () => {
  let kbService: KbLoaderService;

  // Khởi tạo và nạp Knowledge Base thật một lần qua vòng đời `onModuleInit` trước khi chạy các ca kiểm thử.
  beforeAll(() => {
    kbService = new KbLoaderService();
    kbService.onModuleInit();
  });

  describe('Nạp dữ liệu Knowledge Base gốc', () => {
    // Kiểm tra tổng số nhóm (10), số feature (52) và tổng số mục taxonomy (420) khớp với manifest.
    it('nạp đủ 10 nhóm, 52 feature và 420 mục taxonomy', () => {
      expect(kbService.getGroupCount()).toBe(10);
      expect(kbService.getFeatureCount()).toBe(52);
      expect(kbService.getKbVersion()).toBe('0.3.0-draft');
      expect(kbService.getSchemaVersion()).toBe('1.0');
      expect(kbService.getCompactPromptText().trim().length).toBeGreaterThan(0);

      // Đọc manifest từ thư mục KB đang nạp để đối chiếu từng feature và đếm tổng taxonomy qua API công khai.
      const manifestPath = resolve(kbService.getKbRoot(), 'kb-manifest.json');
      expect(existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as KbManifest;

      let totalTaxonomyEntries = 0;
      const seenFeatureKeys = new Set<string>();

      for (const groupMeta of manifest.groups) {
        const groupFile = JSON.parse(
          readFileSync(resolve(kbService.getKbRoot(), groupMeta.file), 'utf-8'),
        ) as RawKbGroupFile;

        for (const rawFeature of groupFile.features) {
          seenFeatureKeys.add(rawFeature.key);
          expect(kbService.isValidFeatureKey(rawFeature.key)).toBe(true);
          totalTaxonomyEntries += kbService.getTaxonomyForFeature(rawFeature.key).size;
        }
      }

      expect(seenFeatureKeys.size).toBe(52);
      expect(totalTaxonomyEntries).toBe(420);
    });
  });

  describe('Cô lập phạm vi tra cứu resolveCanonicalId theo từng feature', () => {
    // Xác minh tên công cụ/liên kết không bị ánh xạ chéo giữa `skills.tools` và `evidence.links`.
    it('ánh xạ đúng trong phạm vi feature và không rò rỉ chéo giữa skills.tools và evidence.links', () => {
      expect(kbService.resolveCanonicalId('skills.tools', 'Git')).toBe('TOOL_GIT');
      expect(kbService.resolveCanonicalId('skills.tools', 'GitHub')).toBe('TOOL_GITHUB');
      expect(kbService.resolveCanonicalId('evidence.links', 'GitHub')).toBe('LINK_GITHUB');

      // 'Git' không thuộc taxonomy của `evidence.links`, không được tự suy ra TOOL_GIT hay LINK_GITHUB.
      expect(kbService.resolveCanonicalId('evidence.links', 'Git')).toBeNull();

      // Truyền candidateId thuộc feature khác (`LINK_GITHUB` vào `skills.tools`) phải bị bỏ qua, rơi về phân giải theo rawName.
      expect(
        kbService.resolveCanonicalId('skills.tools', 'GitHub', 'LINK_GITHUB'),
      ).toBe('TOOL_GITHUB');
      expect(
        kbService.resolveCanonicalId('skills.tools', null, 'LINK_GITHUB'),
      ).toBeNull();
    });

    // Kiểm tra chuẩn hóa khoảng trắng/hoa thường, khớp trực tiếp mã canonical_id và các trường hợp biên rỗng/không tồn tại.
    it('chuẩn hóa khoảng trắng/hoa thường và xử lý an toàn đầu vào rỗng hoặc feature không tồn tại', () => {
      expect(normalizeLookupText('  GitHub   Actions  ')).toBe('github actions');
      expect(kbService.resolveCanonicalId('skills.tools', '  github  ')).toBe('TOOL_GITHUB');
      expect(kbService.resolveCanonicalId('skills.tools', 'tool_git')).toBe('TOOL_GIT');
      expect(kbService.resolveCanonicalId('skills.tools', '   ')).toBeNull();
      expect(kbService.resolveCanonicalId('skills.tools', undefined)).toBeNull();
      expect(kbService.resolveCanonicalId('unknown.feature', 'Git')).toBeNull();
    });
  });

  describe('Các hàm kiểm tra thuộc tính và vai trò feature', () => {
    // Kiểm tra `isValidFeatureKey` với feature thuộc KB và feature giả mạo.
    it('isValidFeatureKey nhận diện đúng feature hợp lệ và không hợp lệ', () => {
      expect(kbService.isValidFeatureKey('job.title')).toBe(true);
      expect(kbService.isValidFeatureKey('skills.tools')).toBe(true);
      expect(kbService.isValidFeatureKey('conditions.age')).toBe(true);
      expect(kbService.isValidFeatureKey('skills.non_existent')).toBe(false);
    });

    // Kiểm tra `getScoringRole` phân biệt rõ bối cảnh JD, điều kiện nguồn, tiêu chí chấm điểm và unknown.
    it('getScoringRole trả về đúng vai trò chấm điểm cho từng nhóm', () => {
      expect(kbService.getScoringRole('job.specializations')).toBe('job_context_only');
      expect(kbService.getScoringRole('conditions.age')).toBe('source_record_only');
      // Nhóm điều kiện làm việc (`work.*`) chỉ ghi nhận nguồn, không đưa vào mẫu số tính điểm.
      expect(kbService.getScoringRole('work.employment_type')).toBe('source_record_only');
      expect(kbService.getScoringRole('work.commitment')).toBe('source_record_only');
      expect(kbService.getScoringRole('skills.tools')).toBe('requirement');
      expect(kbService.getScoringRole('education.gpa')).toBe('requirement');
      expect(kbService.getScoringRole('feature.khong.ton.tai')).toBe('unknown');
    });

    // Kiểm tra `isAllowedValue` cho cả feature có enum cố định (string và string[]) lẫn feature tự do.
    it.each([
      { featureKey: 'work.arrangement', value: 'remote', expected: true },
      { featureKey: 'work.arrangement', value: 'anywhere', expected: false },
      { featureKey: 'work.arrangement', value: 123, expected: false },
      { featureKey: 'languages.names', value: ['english', 'japanese'], expected: true },
      { featureKey: 'languages.names', value: ['english', 'klingon'], expected: false },
      { featureKey: 'skills.tools', value: 'Bất kỳ chuỗi nào', expected: true },
    ])(
      'isAllowedValue($featureKey, $value) -> $expected',
      ({ featureKey, value, expected }) => {
        expect(kbService.isAllowedValue(featureKey, value)).toBe(expected);
      },
    );

    // Kiểm tra `validateCanonicalIdForFeature` chấp nhận null/undefined hoặc mã thuộc đúng feature, từ chối mã chéo feature.
    it('validateCanonicalIdForFeature xác thực đúng phạm vi canonicalId', () => {
      expect(kbService.validateCanonicalIdForFeature('skills.tools', null)).toBe(true);
      expect(kbService.validateCanonicalIdForFeature('skills.tools', undefined)).toBe(true);
      expect(kbService.validateCanonicalIdForFeature('skills.tools', 'TOOL_GIT')).toBe(true);
      expect(kbService.validateCanonicalIdForFeature('skills.tools', 'LINK_GITHUB')).toBe(false);
      expect(kbService.validateCanonicalIdForFeature('evidence.links', 'LINK_GITHUB')).toBe(true);
      expect(kbService.validateCanonicalIdForFeature('unknown.feature', 'TOOL_GIT')).toBe(false);
    });
  });

  describe('Đánh giá tương thích chuyên môn getSpecializationRelation (BR-JM-01)', () => {
    // Kiểm tra đủ 4 trạng thái tương thích chuyên môn giữa JD và CV: same, overlap, different, unknown.
    it.each([
      { jd: 'SPEC_BACKEND', cv: 'SPEC_BACKEND', expected: 'same' },
      { jd: 'SPEC_BACKEND', cv: 'SPEC_FULLSTACK', expected: 'overlap' },
      { jd: 'SPEC_AI_ML', cv: 'SPEC_SOFTWARE_ENG', expected: 'overlap' },
      { jd: 'SPEC_BACKEND', cv: 'SPEC_QA_TEST', expected: 'different' },
      { jd: 'SPEC_AI_ML', cv: 'SPEC_GRAPHIC_MEDIA', expected: 'different' },
      { jd: 'SPEC_BACKEND', cv: 'SPEC_UNKNOWN_CUSTOM', expected: 'unknown' },
      { jd: 'SPEC_UNKNOWN_CUSTOM', cv: 'SPEC_BACKEND', expected: 'unknown' },
    ] as const)(
      'getSpecializationRelation($jd, $cv) -> $expected',
      ({ jd, cv, expected }) => {
        expect(kbService.getSpecializationRelation(jd, cv)).toBe(expected);
      },
    );
  });
});
