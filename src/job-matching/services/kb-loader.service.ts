import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  FeatureDefinition,
  KbManifest,
  RawKbGroupFile,
  ScoringRole,
  TaxonomyEntry,
} from '../domain/types';

// Thứ tự ưu tiên vai trò chấm điểm mặc định khi file JSON của nhóm chưa khai báo `scoring_role`.
// Nhóm `work_condition` (toàn thời gian/bán thời gian, onsite/remote...) chỉ lưu đối chiếu nguồn, không chấm điểm.
export const DEFAULT_SCORING_ROLES_BY_GROUP: Record<string, ScoringRole> = {
  job_context: 'job_context_only',
  work_condition: 'source_record_only',
  source_condition: 'source_record_only',
};

// Chuẩn hóa khoảng trắng và chữ thường để tra cứu alias không nhạy dấu cách hoặc hoa/thường.
export function normalizeLookupText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Trình nạp Knowledge Base (10 nhóm, 52 feature) phục vụ hậu kiểm LLM, ánh xạ canonical_id và kiểm tra BR-JM-01.
@Injectable()
export class KbLoaderService implements OnModuleInit {
  private readonly logger = new Logger(KbLoaderService.name);

  private loaded = false;
  private kbRoot = '';
  private kbVersion = 'unknown';
  private schemaVersion = '1.0';
  private compactPromptText = '';

  private groupScoringRoles = new Map<string, ScoringRole>();
  private featuresByKey = new Map<string, FeatureDefinition>();
  private taxonomyById = new Map<string, TaxonomyEntry>();
  private taxonomyByFeature = new Map<string, Map<string, TaxonomyEntry>>();
  private aliasByFeature = new Map<string, Map<string, string[]>>();

  // Tự động nạp Knowledge Base 1 lần ngay khi NestJS khởi động module JobMatching.
  onModuleInit(): void {
    this.load();
  }

  // Nạp (hoặc nạp lại với đường dẫn tùy chọn khi viết unit test) toàn bộ manifest, 10 file nhóm và prompt rút gọn.
  load(customRoot?: string): void {
    const root = this.resolveKbRoot(customRoot);
    const manifest = this.readJsonFile<KbManifest>(
      resolve(root, 'kb-manifest.json'),
    );

    const nextGroupRoles = new Map<string, ScoringRole>();
    const nextFeaturesByKey = new Map<string, FeatureDefinition>();
    const nextTaxonomyById = new Map<string, TaxonomyEntry>();
    const nextTaxonomyByFeature = new Map<string, Map<string, TaxonomyEntry>>();
    const nextAliasByFeature = new Map<string, Map<string, string[]>>();

    for (const groupMeta of manifest.groups ?? []) {
      const groupDoc = this.readJsonFile<RawKbGroupFile>(
        resolve(root, groupMeta.file),
      );
      const groupKey = groupDoc.group_key;
      const scoringRole: ScoringRole =
        groupDoc.scoring_role ??
        DEFAULT_SCORING_ROLES_BY_GROUP[groupKey] ??
        'requirement';
      nextGroupRoles.set(groupKey, scoringRole);

      for (const rawFeat of groupDoc.features ?? []) {
        const featureKey = rawFeat.key;
        const taxMap = new Map<string, TaxonomyEntry>();
        const aliasMap = new Map<string, string[]>();
        const taxList: TaxonomyEntry[] = [];

        for (const rawItem of rawFeat.taxonomy ?? []) {
          const cid = rawItem.canonical_id;
          const aliases = (rawItem.aliases ?? []).map((a) => String(a));
          const entry: TaxonomyEntry = {
            canonicalId: cid,
            featureKey,
            groupKey,
            category: String(rawItem.category ?? ''),
            labelVi: String(rawItem.label_vi ?? cid),
            labelEn: String(rawItem.label_en ?? cid),
            aliases,
            relatedIds: (rawItem.related_ids ?? []).map((x) => String(x)),
            overlapWith: (rawItem.overlap_with ?? []).map((x) => String(x)),
          };

          taxList.push(entry);
          taxMap.set(cid, entry);
          nextTaxonomyById.set(cid, entry);

          // Đưa cả aliases, label_vi và label_en vào bảng tra cứu của riêng featureKey này (tránh rò rỉ sang feature khác).
          const candidateNames = [...aliases, entry.labelVi, entry.labelEn];
          const seenForEntry = new Set<string>();
          for (const rawAlias of candidateNames) {
            const norm = normalizeLookupText(rawAlias);
            if (!norm || seenForEntry.has(norm)) {
              continue;
            }
            seenForEntry.add(norm);
            const bucket = aliasMap.get(norm);
            if (bucket) {
              bucket.push(cid);
            } else {
              aliasMap.set(norm, [cid]);
            }
          }
        }

        const featureDef: FeatureDefinition = {
          key: featureKey,
          groupKey,
          scoringRole,
          labelVi: String(rawFeat.label_vi ?? featureKey),
          labelEn: String(rawFeat.label_en ?? featureKey),
          valueType: String(rawFeat.value_type ?? 'string'),
          allowedValues: rawFeat.allowed_values
            ? rawFeat.allowed_values.map((v) => String(v))
            : null,
          valueFields: rawFeat.value_fields ?? null,
          definitionVi: String(rawFeat.definition_vi ?? ''),
          taxonomy: taxList,
        };

        nextFeaturesByKey.set(featureKey, featureDef);
        nextTaxonomyByFeature.set(featureKey, taxMap);
        nextAliasByFeature.set(featureKey, aliasMap);
      }
    }

    const compactFile = manifest.compact_prompt_file || 'rendered/PROMPT_KB_COMPACT.md';
    const compactPath = resolve(root, compactFile);
    if (!existsSync(compactPath)) {
      throw new Error(
        `Không tìm thấy tài liệu prompt KB rút gọn tại ${compactPath}.`,
      );
    }

    this.kbRoot = root;
    this.kbVersion = String(manifest.kb_version ?? 'unknown');
    this.schemaVersion = String(manifest.schema_version ?? '1.0');
    this.compactPromptText = readFileSync(compactPath, 'utf-8');
    this.groupScoringRoles = nextGroupRoles;
    this.featuresByKey = nextFeaturesByKey;
    this.taxonomyById = nextTaxonomyById;
    this.taxonomyByFeature = nextTaxonomyByFeature;
    this.aliasByFeature = nextAliasByFeature;
    this.loaded = true;

    this.logger.log(
      `Đã nạp Knowledge Base v${this.kbVersion}: ${this.groupScoringRoles.size} nhóm, ` +
        `${this.featuresByKey.size} feature, ${this.taxonomyById.size} mục taxonomy.`,
    );
  }

  // Bảo đảm KB đã được nạp (hỗ trợ cả trường hợp gọi trực tiếp ngoài vòng đời NestJS như unit test).
  private ensureLoaded(): void {
    if (!this.loaded) {
      this.load();
    }
  }

  // Tìm thư mục KB hợp lệ cho cả lúc chạy mã nguồn TS (src/...) lẫn bản build JS (dist/...).
  private resolveKbRoot(customRoot?: string): string {
    if (customRoot) {
      return resolve(customRoot);
    }
    const candidateFromModule = resolve(__dirname, '..', 'data', 'kb');
    if (existsSync(resolve(candidateFromModule, 'kb-manifest.json'))) {
      return candidateFromModule;
    }
    const candidateFromCwd = resolve(
      process.cwd(),
      'src',
      'job-matching',
      'data',
      'kb',
    );
    if (existsSync(resolve(candidateFromCwd, 'kb-manifest.json'))) {
      return candidateFromCwd;
    }
    throw new Error(
      `Không tìm thấy kb-manifest.json tại ${candidateFromModule} hoặc ${candidateFromCwd}.`,
    );
  }

  // Đọc và parse một tệp JSON UTF-8, báo rõ đường dẫn nếu lỗi.
  private readJsonFile<T>(filePath: string): T {
    if (!existsSync(filePath)) {
      throw new Error(`Thiếu tệp Knowledge Base: ${filePath}`);
    }
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T;
  }

  // Trả về phiên bản Knowledge Base hiện tại (ví dụ: '0.3.0-draft').
  getKbVersion(): string {
    this.ensureLoaded();
    return this.kbVersion;
  }

  // Trả về phiên bản schema của KB.
  getSchemaVersion(): string {
    this.ensureLoaded();
    return this.schemaVersion;
  }

  // Trả về đường dẫn thư mục KB đang nạp.
  getKbRoot(): string {
    this.ensureLoaded();
    return this.kbRoot;
  }

  // Trả về tổng số nhóm đã nạp trong KB.
  getGroupCount(): number {
    this.ensureLoaded();
    return this.groupScoringRoles.size;
  }

  // Trả về tổng số feature đã nạp trong KB.
  getFeatureCount(): number {
    this.ensureLoaded();
    return this.featuresByKey.size;
  }

  // Lấy định nghĩa của một feature theo key (trả undefined nếu không tồn tại).
  getFeature(featureKey: string): FeatureDefinition | undefined {
    this.ensureLoaded();
    return this.featuresByKey.get(featureKey);
  }

  // Lấy danh sách taxonomy map thuộc về riêng một featureKey.
  getTaxonomyForFeature(
    featureKey: string,
  ): ReadonlyMap<string, TaxonomyEntry> {
    this.ensureLoaded();
    return this.taxonomyByFeature.get(featureKey) ?? new Map();
  }

  // Tra cứu thông tin chuẩn của một canonical_id bất kỳ trong toàn bộ KB.
  getTaxonomyEntry(canonicalId: string): TaxonomyEntry | undefined {
    this.ensureLoaded();
    return this.taxonomyById.get(canonicalId);
  }

  // Kiểm tra featureKey có nằm trong danh mục feature chuẩn của KB hay không.
  isValidFeatureKey(featureKey: string): boolean {
    this.ensureLoaded();
    return this.featuresByKey.has(featureKey);
  }

  // Lấy vai trò chấm điểm của featureKey ('job_context_only' | 'source_record_only' | 'requirement' | 'unknown').
  getScoringRole(featureKey: string): ScoringRole {
    this.ensureLoaded();
    return this.featuresByKey.get(featureKey)?.scoringRole ?? 'unknown';
  }

  // Kiểm tra giá trị có hợp lệ đối với những feature có danh sách allowedValues cố định.
  isAllowedValue(featureKey: string, value: unknown): boolean {
    this.ensureLoaded();
    const feat = this.featuresByKey.get(featureKey);
    if (!feat || !feat.allowedValues) {
      return true;
    }
    const allowed = new Set(feat.allowedValues);
    if (Array.isArray(value)) {
      return value.every((v) => typeof v === 'string' && allowed.has(v));
    }
    return typeof value === 'string' && allowed.has(value);
  }

  // Xác minh canonicalId thực sự thuộc đúng taxonomy của featureKey được khai báo.
  validateCanonicalIdForFeature(
    featureKey: string,
    canonicalId: string | null | undefined,
  ): boolean {
    this.ensureLoaded();
    if (!canonicalId) {
      return true;
    }
    return this.taxonomyByFeature.get(featureKey)?.has(canonicalId) ?? false;
  }

  // Ánh xạ tên thô sang canonicalId trong phạm vi đúng featureKey; không tra chéo sang feature khác.
  // Trả về null nếu không tìm thấy hoặc trùng lặp nhiều hơn 1 mã gây mơ hồ.
  resolveCanonicalId(
    featureKey: string,
    rawName: string | null | undefined,
    candidateId?: string | null,
  ): string | null {
    this.ensureLoaded();
    const featureEntries = this.taxonomyByFeature.get(featureKey);
    if (!featureEntries || featureEntries.size === 0) {
      return null;
    }

    // Ưu tiên giữ candidateId nếu LLM đã gán đúng mã nằm trong taxonomy của featureKey này.
    if (candidateId && featureEntries.has(candidateId)) {
      return candidateId;
    }

    if (!rawName) {
      return null;
    }

    const norm = normalizeLookupText(rawName);
    if (!norm) {
      return null;
    }

    // Khớp trực tiếp nếu đầu vào ghi thẳng mã canonical_id ở dạng văn bản.
    for (const cid of featureEntries.keys()) {
      if (cid.toLowerCase() === norm) {
        return cid;
      }
    }

    const matchedIds = this.aliasByFeature.get(featureKey)?.get(norm) ?? [];
    return matchedIds.length === 1 ? matchedIds[0] : null;
  }

  // Đánh giá tương thích giữa chuyên môn JD và chuyên môn CV theo overlap_with (BR-JM-01).
  getSpecializationRelation(
    jdSpecId: string,
    candidateSpecId: string,
  ): 'same' | 'overlap' | 'different' | 'unknown' {
    this.ensureLoaded();
    const specMap = this.taxonomyByFeature.get('job.specializations');
    if (!specMap) {
      return 'unknown';
    }
    const jdEntry = specMap.get(jdSpecId);
    const candEntry = specMap.get(candidateSpecId);
    if (!jdEntry || !candEntry) {
      return 'unknown';
    }
    if (jdSpecId === candidateSpecId) {
      return 'same';
    }
    if (
      jdEntry.overlapWith.includes(candidateSpecId) ||
      candEntry.overlapWith.includes(jdSpecId)
    ) {
      return 'overlap';
    }
    return 'different';
  }

  // Lấy toàn bộ nội dung tài liệu PROMPT_KB_COMPACT.md đã nạp sẵn để nhúng vào system prompt.
  getCompactPromptText(): string {
    this.ensureLoaded();
    return this.compactPromptText;
  }
}
