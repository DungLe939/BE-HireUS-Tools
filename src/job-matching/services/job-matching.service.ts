import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { buildAnalysisExport, type ExportedAnalysisFile } from '../domain/report-exporter';
import type {
  CreateAnalysisDto,
  ExportAnalysisQueryDto,
  ListAnalysesQueryDto,
  PersistenceMode,
} from '../dto';
import { sanitizeLlmErrorMessage } from '../providers/llm.provider';
import {
  STORAGE_PROVIDER,
  type StorageBucket,
  type StorageProvider,
} from '../providers/storage.provider';
import {
  type AnalysisDetailDto,
  type AnalysisSummaryDto,
  type ExtractionRequirementInput,
  JobMatchingRepository,
  type MatchingRequirementDto,
} from '../repositories/job-matching.repository';
import { CvMatcherService } from './cv-matcher.service';
import { KbLoaderService } from './kb-loader.service';
import { PdfReaderService, type PdfExtractionOutput } from './pdf-reader.service';

// Độ dài đoạn xem trước văn bản CV trích xuất trả về cho client khi upload PDF thành công.
const CV_TEXT_PREVIEW_MAX_CHARS = 500;
// Ngưỡng tối đa cho phép một phiên giữ trạng thái 'extracting' / 'matching' trước khi tự khôi phục sang lỗi (3 phút).
const STALE_PROCESSING_TIMEOUT_MS = 3 * 60 * 1000;

// Kiểu dữ liệu tối thiểu của tệp tải lên qua Multer (tương thích Express.Multer.File và tsconfig types giới hạn).
export interface UploadedMulterFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size?: number;
}

// Kiểu phản hồi cho POST /job-matching/cvs khớp schema UploadedCvResponse trong OpenAPI.
export interface UploadedCvResponseDto {
  id: string;
  filename: string;
  fileSizeBytes: number;
  fileSha256: string;
  createdAt: string;
  pageCount: number;
  charCount: number;
  extractedTextPreview: string;
}

// Kiểu phản hồi cho GET /job-matching/cvs.
export interface UploadedCvItemDto {
  id: string;
  filename: string;
  fileSizeBytes: number;
  fileSha256: string;
  createdAt: string;
}

// Dữ liệu tệp CV PDF gốc trả về để trình duyệt xem trước trước khi gửi phân tích.
export interface UploadedCvFileDto {
  buffer: Buffer;
  filename: string;
  fileSizeBytes: number;
}

/**
 * Dịch vụ nghiệp vụ điều phối vòng đời CV PDF và phiên phân tích CV–JD:
 * - Tải lên và liệt kê tệp CV PDF (`uploadCv`, `listUploadedCvs`).
 * - Khởi tạo phiên đối chiếu, bóc tách song song, kiểm tra lệch chuyên môn (`BR-JM-01`)
 *   và chạy thẳng đối chiếu + chấm điểm `BigInt` (`createAnalysis`).
 * - Thử lại bước lỗi (`retryAnalysis` cho `extraction_failed` hoặc `matching_failed`, `FR-JM-30`).
 * - Tra cứu danh sách và chi tiết phiên phân tích theo đúng chủ sở hữu (`UC-JM-04`).
 */
@Injectable()
export class JobMatchingService {
  private readonly logger = new Logger(JobMatchingService.name);

  constructor(
    private readonly repository: JobMatchingRepository,
    private readonly pdfReader: PdfReaderService,
    private readonly kbLoader: KbLoaderService,
    private readonly cvMatcher: CvMatcherService,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
  ) {}

  /**
   * Kiểm tra, trích xuất văn bản PDF và lưu tệp CV lên kho lưu trữ riêng tư `cv-uploads` (`POST /job-matching/cvs`).
   */
  async uploadCv(
    userId: string,
    file?: UploadedMulterFile,
  ): Promise<UploadedCvResponseDto> {
    if (!file) {
      throw new BadRequestException('Vui lòng đính kèm tệp CV định dạng PDF.');
    }
    this.assertPdfMimeOrExtension(file);

    const extracted = await this.pdfReader.extractFromBuffer(
      file.buffer,
      file.originalname || 'cv.pdf',
    );

    const uploadedObj = await this.storageProvider.uploadPdf(
      'cv-uploads',
      userId,
      file.buffer,
    );

    try {
      const record = await this.repository.insertUploadedCv({
        userId,
        filename: extracted.filename,
        storagePath: uploadedObj.storagePath,
        fileSizeBytes: extracted.fileSizeBytes,
        fileSha256: extracted.fileSha256,
      });

      return {
        id: record.id,
        filename: record.filename,
        fileSizeBytes: record.fileSizeBytes,
        fileSha256: record.fileSha256,
        createdAt: record.createdAt,
        pageCount: extracted.pageCount,
        charCount: extracted.charCount,
        extractedTextPreview: extracted.text.slice(0, CV_TEXT_PREVIEW_MAX_CHARS),
      };
    } catch (error) {
      // Dọn dẹp tệp vừa đẩy lên Storage nếu ghi metadata xuống PostgreSQL thất bại.
      await this.storageProvider
        .deleteFile('cv-uploads', uploadedObj.storagePath)
        .catch(() => undefined);
      throw error;
    }
  }

  /**
   * Liệt kê danh sách CV PDF đã tải lên của tài khoản hiện tại (`GET /job-matching/cvs`).
   */
  async listUploadedCvs(
    userId: string,
  ): Promise<{ items: UploadedCvItemDto[] }> {
    const rows = await this.repository.listUploadedCvsByUser(userId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        filename: row.filename,
        fileSizeBytes: row.fileSizeBytes,
        fileSha256: row.fileSha256,
        createdAt: row.createdAt,
      })),
    };
  }

  /**
   * Tải tệp CV PDF gốc từ kho lưu trữ riêng tư để trình duyệt hiển thị xem trước (`GET /job-matching/cvs/:id/file`).
   */
  async getUploadedCvFile(
    userId: string,
    cvId: string,
  ): Promise<UploadedCvFileDto> {
    const record = await this.repository.findUploadedCvByIdAndUser(
      cvId,
      userId,
    );
    if (!record) {
      throw new NotFoundException(
        'Không tìm thấy tệp CV PDF trong tài khoản của bạn.',
      );
    }

    const buffer = await this.storageProvider.downloadFile(
      'cv-uploads',
      record.storagePath,
    );
    return {
      buffer,
      filename: record.filename,
      fileSizeBytes: buffer.byteLength,
    };
  }

  /**
   * Khởi tạo phiên phân tích mới, lưu bản chụp bất biến (`FR-JM-26`), chạy bóc tách song song JD–CV,
   * kiểm tra hướng chuyên môn (`BR-JM-01`) và chấm điểm thẳng nếu chuyên môn tương thích.
   *
   * - Nếu lệch hẳn chuyên môn (`different`): dừng ở `incompatible_domain` (không chấm điểm) để nhắc chọn lại CV/JD.
   * - Nếu AI lỗi ở bước bóc tách hoặc chấm điểm: cô lập về `extraction_failed` / `matching_failed` (`FR-JM-30`)
   *   và vẫn trả bản ghi phiên để người dùng bấm thử lại qua `/retry`.
   */
  async createAnalysis(
    userId: string,
    dto: CreateAnalysisDto,
    files?: {
      cvFile?: UploadedMulterFile[];
      jdFile?: UploadedMulterFile[];
    },
  ): Promise<AnalysisDetailDto> {
    const cvFile = files?.cvFile?.[0];
    const jdFile = files?.jdFile?.[0];

    // Kiểm tra quy tắc XOR: bắt buộc chọn đúng 1 nguồn CV (uploadedCvId hoặc cvFile).
    const hasUploadedCvId = Boolean(dto.uploadedCvId);
    const hasCvFile = Boolean(cvFile);
    if (hasUploadedCvId === hasCvFile) {
      throw new BadRequestException(
        'Phải cung cấp đúng một nguồn CV: hoặc uploadedCvId hoặc tệp cvFile (không gửi cả hai hoặc bỏ trống).',
      );
    }

    // Kiểm tra quy tắc XOR: bắt buộc chọn đúng 1 nguồn JD (jdText hoặc jdFile).
    const hasJdText = Boolean(dto.jdText && dto.jdText.trim());
    const hasJdFile = Boolean(jdFile);
    if (hasJdText === hasJdFile) {
      throw new BadRequestException(
        'Phải cung cấp đúng một nguồn JD: hoặc jdText hoặc tệp jdFile (không gửi cả hai hoặc bỏ trống).',
      );
    }

    // 1. Kiểm tra và trích xuất trước CẢ CV lẫn JD trong bộ nhớ trước khi tải tệp lên Storage hay ghi DB,
    // tránh để lại tệp mồ côi nếu một trong hai đầu vào (như jdFile) không hợp lệ.
    let existingCvId: string | null = null;
    let cvTitle: string;
    let cvRawText: string;
    let extractedDirectCv: PdfExtractionOutput | null = null;

    if (dto.uploadedCvId) {
      const existingCv = await this.repository.findUploadedCvByIdAndUser(
        dto.uploadedCvId,
        userId,
      );
      if (!existingCv) {
        throw new NotFoundException(
          'Không tìm thấy tệp CV PDF đã tải lên thuộc tài khoản hiện tại.',
        );
      }
      const pdfBuffer = await this.storageProvider.downloadFile(
        'cv-uploads',
        existingCv.storagePath,
      );
      const extractedCv = await this.pdfReader.extractFromBuffer(
        pdfBuffer,
        existingCv.filename,
      );
      existingCvId = existingCv.id;
      cvTitle = existingCv.filename;
      cvRawText = extractedCv.text;
    } else {
      const directCvFile = cvFile!;
      this.assertPdfMimeOrExtension(directCvFile);
      extractedDirectCv = await this.pdfReader.extractFromBuffer(
        directCvFile.buffer,
        directCvFile.originalname || 'cv.pdf',
      );
      cvTitle = extractedDirectCv.filename;
      cvRawText = extractedDirectCv.text;
    }

    let jdSourceType: 'text' | 'pdf' = 'text';
    let jdRawText: string;
    let extractedDirectJd: PdfExtractionOutput | null = null;

    if (jdFile) {
      this.assertPdfMimeOrExtension(jdFile);
      extractedDirectJd = await this.pdfReader.extractFromBuffer(
        jdFile.buffer,
        jdFile.originalname || 'jd.pdf',
      );
      jdSourceType = 'pdf';
      jdRawText = extractedDirectJd.text;
    } else {
      jdRawText = dto.jdText!.trim();
    }

    const jdTextSha256 = createHash('sha256')
      .update(jdRawText, 'utf-8')
      .digest('hex');

    const persistenceMode: PersistenceMode = dto.persistenceMode ?? 'full';
    const jobMeta: Record<string, unknown> = {};
    if (dto.title) {
      jobMeta.title = dto.title;
    }
    if (dto.company) {
      jobMeta.company = dto.company;
    }
    const normalizedJobMeta =
      Object.keys(jobMeta).length > 0 ? jobMeta : undefined;

    // Chế độ riêng tư hoàn toàn ('none'): chạy trong RAM và trả kết quả ngay, không upload Storage hay ghi DB.
    if (persistenceMode === 'none') {
      return this.runEphemeralAnalysis({
        cvTitle,
        cvRawText,
        uploadedCvId: dto.uploadedCvId ?? null,
        jdSourceType,
        jdRawText,
        fallbackJdTitle: dto.title ?? null,
        fallbackJdCompany: dto.company ?? null,
        jobMeta: normalizedJobMeta,
      });
    }

    // 2. Chỉ tải PDF lên Storage khi ở chế độ 'full'; chế độ 'result_only' bỏ qua bước upload chậm để lưu thẳng vào DB.
    const uploadedStorageObjects: Array<{
      bucket: StorageBucket;
      storagePath: string;
    }> = [];
    let resolvedUploadedCvId: string | null = existingCvId;
    let resolvedUploadedJdId: string | null = null;
    let created: Awaited<
      ReturnType<JobMatchingRepository['createAnalysisWithInputs']>
    >;

    try {
      let cvStoragePath: string | null = null;
      let jdStoragePath: string | null = null;

      if (persistenceMode === 'full') {
        const uploadJobs: Array<{
          kind: 'cv' | 'jd';
          bucket: StorageBucket;
          promise: Promise<{ storagePath: string }>;
        }> = [];
        if (cvFile && extractedDirectCv) {
          uploadJobs.push({
            kind: 'cv',
            bucket: 'cv-uploads',
            promise: this.storageProvider.uploadPdf(
              'cv-uploads',
              userId,
              cvFile.buffer,
            ),
          });
        }
        if (jdFile && extractedDirectJd) {
          uploadJobs.push({
            kind: 'jd',
            bucket: 'jd-uploads',
            promise: this.storageProvider.uploadPdf(
              'jd-uploads',
              userId,
              jdFile.buffer,
            ),
          });
        }

        if (uploadJobs.length > 0) {
          const settled = await Promise.allSettled(
            uploadJobs.map((job) => job.promise),
          );
          let firstFailure: unknown = null;
          for (let i = 0; i < settled.length; i++) {
            const outcome = settled[i];
            const job = uploadJobs[i];
            if (outcome.status === 'fulfilled') {
              uploadedStorageObjects.push({
                bucket: job.bucket,
                storagePath: outcome.value.storagePath,
              });
              if (job.kind === 'cv') {
                cvStoragePath = outcome.value.storagePath;
              } else {
                jdStoragePath = outcome.value.storagePath;
              }
            } else if (firstFailure === null) {
              firstFailure = outcome.reason;
            }
          }
          if (firstFailure !== null) {
            throw firstFailure;
          }
        }

        if (!existingCvId && cvFile && extractedDirectCv && cvStoragePath) {
          const insertedCv = await this.repository.insertUploadedCv({
            userId,
            filename: extractedDirectCv.filename,
            storagePath: cvStoragePath,
            fileSizeBytes: extractedDirectCv.fileSizeBytes,
            fileSha256: extractedDirectCv.fileSha256,
          });
          resolvedUploadedCvId = insertedCv.id;
          cvTitle = insertedCv.filename;
        }

        if (jdFile && extractedDirectJd && jdStoragePath) {
          const insertedJd = await this.repository.insertUploadedJd({
            userId,
            fileType: 'pdf',
            mimeType: jdFile.mimetype || 'application/pdf',
            filename: extractedDirectJd.filename,
            storagePath: jdStoragePath,
            fileSizeBytes: extractedDirectJd.fileSizeBytes,
            fileSha256: extractedDirectJd.fileSha256,
          });
          resolvedUploadedJdId = insertedJd.id;
        }
      }

      // 3. Tạo bản chụp bất biến và bản ghi matching_analyses ở trạng thái ban đầu 'extracting'.
      created = await this.repository.createAnalysisWithInputs({
        userId,
        cvSourceType: 'uploaded_pdf',
        uploadedCvId: resolvedUploadedCvId,
        cvTitle,
        cvRawText,
        jdSourceType,
        uploadedJdId: resolvedUploadedJdId,
        jdTitle: dto.title ?? null,
        jdCompany: dto.company ?? null,
        jdRawText,
        jdTextSha256,
        kbVersion: this.kbLoader.getKbVersion(),
      });
    } catch (error) {
      // Xóa mọi tệp vừa đẩy lên Storage trong lượt này nếu upload kế tiếp hoặc lưu DB thất bại.
      await Promise.allSettled(
        uploadedStorageObjects.map((obj) =>
          this.storageProvider.deleteFile(obj.bucket, obj.storagePath),
        ),
      );
      throw error;
    }

    // 4. Chạy bóc tách song song JD & CV; kiểm tra BR-JM-01 và chấm điểm thẳng nếu tương thích.
    return this.runExtractionAndScore({
      userId,
      analysisId: created.analysisId,
      cvRawText,
      jdRawText,
      fallbackJdTitle: dto.title ?? null,
      fallbackJdCompany: dto.company ?? null,
      jobMeta: normalizedJobMeta,
      mode: 'create',
    });
  }

  /**
   * Thực thi luồng liền mạch: bóc tách song song JD–CV -> kiểm tra lệch chuyên môn (`BR-JM-01`)
   * -> lưu kết quả bóc tách -> đối chiếu & chấm điểm `BigInt` nếu chuyên môn tương thích.
   *
   * Dùng chung cho cả bước tạo mới (`mode: 'create'`, trả về bản ghi lỗi để lưu lịch sử khi AI lỗi)
   * và bước thử lại bóc tách (`mode: 'retry'`, ném `BadGatewayException` khi dịch vụ AI vẫn lỗi).
   */
  private async runExtractionAndScore(params: {
    userId: string;
    analysisId: string;
    cvRawText: string;
    jdRawText: string;
    fallbackJdTitle: string | null;
    fallbackJdCompany: string | null;
    jobMeta?: Record<string, unknown>;
    mode: 'create' | 'retry';
  }): Promise<AnalysisDetailDto> {
    const {
      userId,
      analysisId,
      cvRawText,
      jdRawText,
      fallbackJdTitle,
      fallbackJdCompany,
      jobMeta,
      mode,
    } = params;

    let extraction: Awaited<
      ReturnType<CvMatcherService['extractInputsInParallel']>
    >;

    try {
      extraction = await this.cvMatcher.extractInputsInParallel(
        cvRawText,
        jdRawText,
        jobMeta,
      );
    } catch (error) {
      const safeErr = sanitizeLlmErrorMessage(
        error instanceof Error ? error.message : String(error),
      );
      this.logger.warn(
        `Bóc tách thất bại cho phiên ${analysisId}: ${safeErr}`,
      );
      await this.repository.markAnalysisStatus(
        analysisId,
        userId,
        'extraction_failed',
      );
      if (mode === 'retry') {
        throw new BadGatewayException(
          `Không thể thử lại bóc tách do lỗi dịch vụ AI: ${safeErr}`,
        );
      }
      return this.getAnalysisDetail(userId, analysisId);
    }

    // Nhánh 1: Bóc tách lỗi hoặc không thu được tiêu chí chấm điểm hợp lệ -> cô lập về `extraction_failed`.
    if (!extraction.ok || extraction.requirements.length === 0) {
      const savedFailed = await this.repository.saveExtractionOutput({
        analysisId,
        userId,
        cvSpecialization: extraction.cvSpecialization,
        cvRawText,
        cvProfile: extraction.cvProfile,
        jdTitle: fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation:
          extraction.errorMessage ?? extraction.alignment.alignmentExplanation,
        status: 'extraction_failed',
        requirements: [],
      });

      if (mode === 'retry') {
        throw new BadGatewayException(
          extraction.errorMessage ||
            'Thử lại bóc tách thất bại do dịch vụ AI không trả về yêu cầu hợp lệ.',
        );
      }
      return savedFailed.detail;
    }

    // Nhánh 2: Giữ quy tắc BR-JM-01 — lệch hẳn chuyên môn ('different') thì dừng cảnh báo, không chấm điểm.
    if (extraction.alignment.alignmentStatus === 'different') {
      const savedIncompat = await this.repository.saveExtractionOutput({
        analysisId,
        userId,
        cvSpecialization: extraction.cvSpecialization,
        cvRawText,
        cvProfile: extraction.cvProfile,
        jdTitle: fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation: extraction.alignment.alignmentExplanation,
        status: 'incompatible_domain',
        requirements: extraction.requirements,
      });
      return savedIncompat.detail;
    }

    // Nhánh 3: Chuyên môn tương thích ('same' | 'overlap' | 'unknown') -> chuyển thẳng 'matching' và chấm điểm.
    const savedForMatching = await this.repository.saveExtractionOutput({
      analysisId,
      userId,
      cvSpecialization: extraction.cvSpecialization,
      cvRawText,
      cvProfile: extraction.cvProfile,
      jdTitle: fallbackJdTitle ?? extraction.jdTitle,
      jdCompany: fallbackJdCompany ?? extraction.jdCompany,
      jdSpecialization: extraction.jdSpecialization,
      alignmentStatus: extraction.alignment.alignmentStatus,
      alignmentExplanation: extraction.alignment.alignmentExplanation,
      status: 'matching',
      requirements: extraction.requirements,
    });

    const revision =
      savedForMatching.confirmedRevision ??
      savedForMatching.detail.extractionRevision;

    try {
      return await this.executeMatchingStep(
        userId,
        analysisId,
        savedForMatching.detail.requirements,
        savedForMatching.cvProfile,
        savedForMatching.rawCvText,
        revision,
      );
    } catch (error) {
      // Nếu lỗi xảy ra ngay khi tạo mới và executeMatchingStep đã ghi trạng thái 'matching_failed',
      // trả về chi tiết phiên (201) để client lưu analysisId và cho người dùng bấm Thử lại riêng bước chấm điểm.
      if (mode === 'create' && error instanceof BadGatewayException) {
        return this.getAnalysisDetail(userId, analysisId);
      }
      throw error;
    }
  }

  /**
   * Thử lại bước đang lỗi (`extraction_failed` hoặc `matching_failed`) theo `FR-JM-30` (`POST /job-matching/analyses/:id/retry`).
   */
  async retryAnalysis(
    userId: string,
    analysisId: string,
  ): Promise<AnalysisDetailDto> {
    await this.recoverStaleForUser(userId);
    const existing = await this.repository.getAnalysisDetailByUser(
      analysisId,
      userId,
    );
    if (!existing) {
      throw new NotFoundException(
        'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
      );
    }

    if (existing.detail.status === 'extraction_failed') {
      await this.repository.markAnalysisStatus(
        analysisId,
        userId,
        'extracting',
      );

      const jobMeta: Record<string, unknown> = {};
      if (existing.detail.jobDescription.title) {
        jobMeta.title = existing.detail.jobDescription.title;
      }
      if (existing.detail.jobDescription.company) {
        jobMeta.company = existing.detail.jobDescription.company;
      }

      return this.runExtractionAndScore({
        userId,
        analysisId,
        cvRawText: existing.rawCvText,
        jdRawText: existing.detail.jobDescription.rawText,
        fallbackJdTitle: existing.detail.jobDescription.title,
        fallbackJdCompany: existing.detail.jobDescription.company,
        jobMeta: Object.keys(jobMeta).length > 0 ? jobMeta : undefined,
        mode: 'retry',
      });
    }

    if (existing.detail.status === 'matching_failed') {
      const retryState = await this.repository.beginRetryMatching(
        analysisId,
        userId,
      );
      return this.executeMatchingStep(
        userId,
        analysisId,
        retryState.detail.requirements,
        retryState.cvProfile,
        retryState.rawCvText,
        retryState.confirmedRevision ?? retryState.detail.extractionRevision,
      );
    }

    throw new ConflictException(
      `Chỉ có thể thử lại khi phiên ở trạng thái 'extraction_failed' hoặc 'matching_failed' (hiện tại: '${existing.detail.status}').`,
    );
  }

  /**
   * Liệt kê lịch sử các phiên phân tích của người dùng hiện tại có phân trang (`GET /job-matching/analyses`).
   */
  async listAnalyses(
    userId: string,
    query: ListAnalysesQueryDto,
  ): Promise<{
    items: AnalysisSummaryDto[];
    total: number;
    limit: number;
    offset: number;
  }> {
    await this.recoverStaleForUser(userId);
    return this.repository.listAnalysesByUser(
      userId,
      query.limit,
      query.offset,
    );
  }

  /**
   * Lấy chi tiết đầy đủ một phiên phân tích thuộc tài khoản hiện tại (`GET /job-matching/analyses/:id`).
   * Tối ưu round-trip DB: đọc trực tiếp trước; chỉ chạy phục hồi phiên treo khi bản ghi đang `extracting`/`matching`.
   */
  async getAnalysisDetail(
    userId: string,
    analysisId: string,
  ): Promise<AnalysisDetailDto> {
    let internal = await this.repository.getAnalysisDetailByUser(
      analysisId,
      userId,
    );
    if (!internal) {
      throw new NotFoundException(
        'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
      );
    }

    // Chỉ chạy quét khôi phục phiên treo khi bản ghi hiện tại đang ở trạng thái dở dang (`extracting`/`matching`),
    // tránh phát sinh thêm query UPDATE/SELECT thừa ở mọi lượt xem phiên đã hoàn tất (`matched`, `incompatible_domain`...).
    if (
      internal.detail.status === 'extracting' ||
      internal.detail.status === 'matching'
    ) {
      await this.recoverStaleForUser(userId);
      // Đọc lại bản ghi sau khi phục hồi để trả ngay trạng thái lỗi mới nhất (nếu vừa bị đánh dấu treo).
      const refreshed = await this.repository.getAnalysisDetailByUser(
        analysisId,
        userId,
      );
      if (refreshed) {
        internal = refreshed;
      }
    }

    return internal.detail;
  }

  /** Tạo file từ phiên đã chấm điểm thuộc tài khoản hiện tại. */
  async exportAnalysis(
    userId: string,
    analysisId: string,
    query: ExportAnalysisQueryDto,
  ): Promise<ExportedAnalysisFile> {
    // Dùng cùng luồng đọc chi tiết để ẩn phiên của tài khoản khác bằng 404.
    const detail = await this.getAnalysisDetail(userId, analysisId);
    const { status, result } = detail;

    // Kiểm tra điểm trước khi dựng file. Danh sách Skill Gap có thể rỗng.
    if (status !== 'matched' || result === null) {
      throw new ConflictException(
        'Chỉ có thể xuất báo cáo cho phiên phân tích đã hoàn tất chấm điểm.',
      );
    }

    // Truyền phiên đã thu hẹp kiểu, định dạng và thời điểm xuất hiện tại.
    return buildAnalysisExport({ ...detail, status, result }, query.format, {
      exportedAt: new Date(),
      includeRawText: query.includeRawText,
    });
  }

  // Thực thi bước đối chiếu + chấm điểm trên phiên đã ở trạng thái 'matching'; cô lập lỗi về 'matching_failed' (502).
  private async executeMatchingStep(
    userId: string,
    analysisId: string,
    requirements: AnalysisDetailDto['requirements'],
    cvProfile: Awaited<
      ReturnType<JobMatchingRepository['getAnalysisDetailByUser']>
    > extends infer T
      ? T extends { cvProfile: infer P }
        ? P
        : never
      : never,
    rawCvText: string,
    confirmedRevision: number,
  ): Promise<AnalysisDetailDto> {
    try {
      const matchOutcome = await this.cvMatcher.matchAndScore(
        requirements,
        cvProfile,
        rawCvText,
        analysisId,
        confirmedRevision,
      );

      await this.repository.saveConfirmedMatchResult({
        analysisId,
        userId,
        confirmedInputHash: matchOutcome.confirmedInputHash,
        rawScore: matchOutcome.scoreResult.rawScorePercent,
        finalScore: matchOutcome.scoreResult.finalScorePercent,
        hasRequiredGap: matchOutcome.scoreResult.hasRequiredGap,
        classification: matchOutcome.scoreResult.classification,
        overallExplanation: matchOutcome.overallExplanation,
        scoringVersion: matchOutcome.scoringVersion,
        requirementOutcomes: matchOutcome.requirementOutcomes,
      });

      const updated = await this.repository.getAnalysisDetailByUser(
        analysisId,
        userId,
      );
      if (!updated) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích sau khi lưu kết quả chấm điểm.',
        );
      }
      return updated.detail;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const safeErr = sanitizeLlmErrorMessage(
        error instanceof Error ? error.message : String(error),
      );
      this.logger.warn(
        `Đối chiếu chấm điểm thất bại cho phiên ${analysisId}: ${safeErr}`,
      );
      await this.repository.markAnalysisStatus(
        analysisId,
        userId,
        'matching_failed',
      );
      throw new BadGatewayException(
        `Lỗi dịch vụ AI khi đối chiếu CV-JD: ${safeErr}`,
      );
    }
  }

  // Giải phóng các phiên xử lý bị treo quá ngưỡng timeout trên máy chủ trước khi đọc hoặc thử lại.
  private async recoverStaleForUser(userId: string): Promise<void> {
    const cutoffIso = new Date(
      Date.now() - STALE_PROCESSING_TIMEOUT_MS,
    ).toISOString();
    await this.repository.recoverStaleProcessingAnalyses(cutoffIso, userId);
  }

  // Thực thi trọn luồng bóc tách & chấm điểm hoàn toàn trong bộ nhớ (persistenceMode='none'), không lưu Storage hay DB.
  private async runEphemeralAnalysis(params: {
    cvTitle: string;
    cvRawText: string;
    uploadedCvId: string | null;
    jdSourceType: 'text' | 'pdf' | 'image';
    jdRawText: string;
    fallbackJdTitle: string | null;
    fallbackJdCompany: string | null;
    jobMeta?: Record<string, unknown>;
  }): Promise<AnalysisDetailDto> {
    const analysisId = randomUUID();
    const nowIso = new Date().toISOString();
    const kbVersion = this.kbLoader.getKbVersion();

    const buildBaseDto = (overrides: {
      status: AnalysisDetailDto['status'];
      alignmentStatus: AnalysisDetailDto['alignmentStatus'];
      alignmentExplanation: string | null;
      cvSpecialization?: string | null;
      jdTitle?: string | null;
      jdCompany?: string | null;
      jdSpecialization?: string | null;
      confirmedRevision?: number | null;
      confirmedAt?: string | null;
      requirements?: MatchingRequirementDto[];
      result?: AnalysisDetailDto['result'];
    }): AnalysisDetailDto => ({
      id: analysisId,
      persisted: false,
      status: overrides.status,
      alignmentStatus: overrides.alignmentStatus,
      alignmentExplanation: overrides.alignmentExplanation,
      extractionRevision: 1,
      confirmedRevision: overrides.confirmedRevision ?? null,
      confirmedAt: overrides.confirmedAt ?? null,
      kbVersion,
      cvSnapshot: {
        id: randomUUID(),
        sourceType: 'uploaded_pdf',
        uploadedCvId: params.uploadedCvId,
        title: params.cvTitle,
        specialization: overrides.cvSpecialization ?? null,
        rawText: params.cvRawText,
        createdAt: nowIso,
      },
      jobDescription: {
        id: randomUUID(),
        sourceType: params.jdSourceType,
        title: overrides.jdTitle ?? params.fallbackJdTitle,
        company: overrides.jdCompany ?? params.fallbackJdCompany,
        specialization: overrides.jdSpecialization ?? null,
        rawText: params.jdRawText,
        createdAt: nowIso,
      },
      result: overrides.result ?? null,
      requirements: overrides.requirements ?? [],
      recommendations: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    let extraction: Awaited<
      ReturnType<CvMatcherService['extractInputsInParallel']>
    >;
    try {
      extraction = await this.cvMatcher.extractInputsInParallel(
        params.cvRawText,
        params.jdRawText,
        params.jobMeta,
      );
    } catch (error) {
      const safeErr = sanitizeLlmErrorMessage(
        error instanceof Error ? error.message : String(error),
      );
      this.logger.warn(`Bóc tách chế độ riêng tư thất bại: ${safeErr}`);
      return buildBaseDto({
        status: 'extraction_failed',
        alignmentStatus: 'unknown',
        alignmentExplanation: `Bóc tách thất bại do lỗi dịch vụ AI: ${safeErr}`,
      });
    }

    if (!extraction.ok || extraction.requirements.length === 0) {
      return buildBaseDto({
        status: 'extraction_failed',
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation:
          extraction.errorMessage ?? extraction.alignment.alignmentExplanation,
        cvSpecialization: extraction.cvSpecialization,
        jdTitle: params.fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: params.fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
      });
    }

    const initialReqs = this.buildEphemeralRequirements(extraction.requirements);

    if (extraction.alignment.alignmentStatus === 'different') {
      return buildBaseDto({
        status: 'incompatible_domain',
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation: extraction.alignment.alignmentExplanation,
        cvSpecialization: extraction.cvSpecialization,
        jdTitle: params.fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: params.fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
        requirements: initialReqs,
      });
    }

    try {
      const matchOutcome = await this.cvMatcher.matchAndScore(
        initialReqs,
        extraction.cvProfile,
        params.cvRawText,
        analysisId,
        1,
      );

      const outcomeById = new Map(
        matchOutcome.requirementOutcomes.map((item) => [
          item.requirementId,
          item,
        ]),
      );
      const scoredReqs: MatchingRequirementDto[] = initialReqs.map((req) => {
        const outcome = outcomeById.get(req.id);
        if (!outcome) return req;
        const condOutcomeById = new Map(
          outcome.conditionOutcomes.map((co) => [co.conditionId, co]),
        );
        return {
          ...req,
          fulfillment: outcome.fulfillment,
          assessmentExplanation: outcome.assessmentExplanation,
          conditions: req.conditions.map((cond) => {
            const condOut = condOutcomeById.get(cond.id);
            if (!condOut) return cond;
            return {
              ...cond,
              fulfillment: condOut.fulfillment,
              evidences: condOut.evidences.map((ev) => ({
                id: randomUUID(),
                cvSection: ev.cvSection,
                evidenceType: ev.evidenceType,
                cvQuote: ev.cvQuote,
                spanStart: ev.spanStart,
                spanEnd: ev.spanEnd,
              })),
            };
          }),
        };
      });

      return buildBaseDto({
        status: 'matched',
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation: extraction.alignment.alignmentExplanation,
        cvSpecialization: extraction.cvSpecialization,
        jdTitle: params.fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: params.fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
        confirmedRevision: 1,
        confirmedAt: nowIso,
        requirements: scoredReqs,
        result: {
          rawScore: matchOutcome.scoreResult.rawScorePercent,
          finalScore: matchOutcome.scoreResult.finalScorePercent,
          hasRequiredGap: matchOutcome.scoreResult.hasRequiredGap,
          classification: matchOutcome.scoreResult.classification,
          overallExplanation: matchOutcome.overallExplanation,
          scoringVersion: matchOutcome.scoringVersion,
          scoredAt: nowIso,
        },
      });
    } catch (error) {
      const safeErr = sanitizeLlmErrorMessage(
        error instanceof Error ? error.message : String(error),
      );
      this.logger.warn(`Chấm điểm chế độ riêng tư thất bại: ${safeErr}`);
      return buildBaseDto({
        status: 'matching_failed',
        alignmentStatus: extraction.alignment.alignmentStatus,
        alignmentExplanation: `Lỗi dịch vụ AI khi đối chiếu CV-JD: ${safeErr}`,
        cvSpecialization: extraction.cvSpecialization,
        jdTitle: params.fallbackJdTitle ?? extraction.jdTitle,
        jdCompany: params.fallbackJdCompany ?? extraction.jdCompany,
        jdSpecialization: extraction.jdSpecialization,
        confirmedRevision: 1,
        confirmedAt: nowIso,
        requirements: initialReqs,
      });
    }
  }

  // Chuyển danh sách ExtractionRequirementInput sang MatchingRequirementDto gắn UUID tạm để chạy matchAndScore trong bộ nhớ.
  private buildEphemeralRequirements(
    items: readonly ExtractionRequirementInput[],
  ): MatchingRequirementDto[] {
    return items.map((req) => ({
      id: randomUUID(),
      category: req.category,
      displayLabel: req.displayLabel,
      requirementDescription: req.requirementDescription ?? null,
      logicOperator: req.logicOperator,
      importance: req.importance,
      jdSection: req.jdSection,
      jdQuote: req.jdQuote,
      jdSpanStart: req.jdSpanStart,
      jdSpanEnd: req.jdSpanEnd,
      userEdited: Boolean(req.userEdited),
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: req.sortOrder,
      conditions: req.conditions.map((cond) => ({
        id: randomUUID(),
        featureKey: cond.featureKey,
        canonicalCode: cond.canonicalCode,
        conditionLabel: cond.conditionLabel,
        targetValueText: cond.targetValueText,
        fulfillment: null,
        sortOrder: cond.sortOrder,
        evidences: [],
      })),
    }));
  }

  // Kiểm tra sơ bộ MIME type hoặc đuôi .pdf trước khi đưa vào PdfReaderService kiểm tra chữ ký %PDF-.
  private assertPdfMimeOrExtension(file: UploadedMulterFile): void {
    const mime = (file.mimetype || '').toLowerCase();
    const name = (file.originalname || '').toLowerCase();
    const isPdfMime =
      mime === 'application/pdf' ||
      mime === 'application/x-pdf' ||
      mime === 'application/octet-stream' ||
      mime === '';
    const isPdfExt = !name || name.endsWith('.pdf');

    if (!isPdfMime && !isPdfExt) {
      throw new BadRequestException(
        'Chỉ hỗ trợ tệp định dạng PDF (application/pdf).',
      );
    }
  }
}
