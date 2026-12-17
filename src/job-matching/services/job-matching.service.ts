import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type {
  ConfirmAnalysisDto,
  CreateAnalysisDto,
  ListAnalysesQueryDto,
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
  JobMatchingRepository,
} from '../repositories/job-matching.repository';
import { CvMatcherService } from './cv-matcher.service';
import { KbLoaderService } from './kb-loader.service';
import { PdfReaderService, type PdfExtractionOutput } from './pdf-reader.service';

// Độ dài đoạn xem trước văn bản CV trích xuất trả về cho client khi upload PDF thành công.
const CV_TEXT_PREVIEW_MAX_CHARS = 500;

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

/**
 * Dịch vụ nghiệp vụ điều phối vòng đời CV PDF và phiên phân tích CV–JD:
 * - Tải lên và liệt kê tệp CV PDF (`uploadCv`, `listUploadedCvs`).
 * - Khởi tạo phiên đối chiếu + bóc tách song song (`createAnalysis`), tuyệt đối CHƯA tính điểm (`UC-JM-02`).
 * - Cổng xác nhận bắt buộc và chấm điểm chính thức (`confirmAndScoreAnalysis`).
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
   * Khởi tạo phiên phân tích mới, lưu bản chụp bất biến (`FR-JM-26`) và chạy bóc tách song song JD–CV.
   *
   * Quy tắc UC-JM-02: hàm này TUYỆT ĐỐI không chấm điểm và không ghi `matching_results`.
   * Nếu AI lỗi hoặc không bóc tách được tiêu chí nào, chuyển trạng thái sang `extraction_failed` (`FR-JM-30`)
   * và vẫn trả bản ghi phiên để người dùng gọi `/retry`.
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

    // 2. Tải các tệp PDF hợp lệ lên Storage và ghi DB kèm cơ chế dọn dẹp mọi đối tượng Storage đã tạo nếu có lỗi phát sinh.
    const uploadedStorageObjects: Array<{
      bucket: StorageBucket;
      storagePath: string;
    }> = [];
    let resolvedUploadedCvId: string;
    let resolvedUploadedJdId: string | null = null;
    let created: Awaited<
      ReturnType<JobMatchingRepository['createAnalysisWithInputs']>
    >;

    try {
      let cvStoragePath: string | null = null;
      if (cvFile && extractedDirectCv) {
        const uploadedCvObj = await this.storageProvider.uploadPdf(
          'cv-uploads',
          userId,
          cvFile.buffer,
        );
        uploadedStorageObjects.push({
          bucket: 'cv-uploads',
          storagePath: uploadedCvObj.storagePath,
        });
        cvStoragePath = uploadedCvObj.storagePath;
      }

      let jdStoragePath: string | null = null;
      if (jdFile && extractedDirectJd) {
        const uploadedJdObj = await this.storageProvider.uploadPdf(
          'jd-uploads',
          userId,
          jdFile.buffer,
        );
        uploadedStorageObjects.push({
          bucket: 'jd-uploads',
          storagePath: uploadedJdObj.storagePath,
        });
        jdStoragePath = uploadedJdObj.storagePath;
      }

      if (existingCvId) {
        resolvedUploadedCvId = existingCvId;
      } else {
        const insertedCv = await this.repository.insertUploadedCv({
          userId,
          filename: extractedDirectCv!.filename,
          storagePath: cvStoragePath!,
          fileSizeBytes: extractedDirectCv!.fileSizeBytes,
          fileSha256: extractedDirectCv!.fileSha256,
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

    // 4. Chạy bóc tách song song JD & CV; không chấm điểm ở bước này (UC-JM-02).
    const jobMeta: Record<string, unknown> = {};
    if (dto.title) {
      jobMeta.title = dto.title;
    }
    if (dto.company) {
      jobMeta.company = dto.company;
    }

    try {
      const extraction = await this.cvMatcher.extractInputsInParallel(
        cvRawText,
        jdRawText,
        Object.keys(jobMeta).length > 0 ? jobMeta : undefined,
      );

      if (!extraction.ok || extraction.requirements.length === 0) {
        await this.repository.saveExtractionOutput({
          analysisId: created.analysisId,
          userId,
          cvSpecialization: extraction.cvSpecialization,
          cvRawText,
          cvProfile: extraction.cvProfile,
          jdTitle: dto.title ?? extraction.jdTitle,
          jdCompany: dto.company ?? extraction.jdCompany,
          jdSpecialization: extraction.jdSpecialization,
          alignmentStatus: extraction.alignment.alignmentStatus,
          alignmentExplanation:
            extraction.errorMessage ?? extraction.alignment.alignmentExplanation,
          status: 'extraction_failed',
          requirements: [],
        });
      } else {
        const nextStatus =
          extraction.alignment.alignmentStatus === 'different'
            ? 'incompatible_domain'
            : 'awaiting_confirmation';

        await this.repository.saveExtractionOutput({
          analysisId: created.analysisId,
          userId,
          cvSpecialization: extraction.cvSpecialization,
          cvRawText,
          cvProfile: extraction.cvProfile,
          jdTitle: dto.title ?? extraction.jdTitle,
          jdCompany: dto.company ?? extraction.jdCompany,
          jdSpecialization: extraction.jdSpecialization,
          alignmentStatus: extraction.alignment.alignmentStatus,
          alignmentExplanation: extraction.alignment.alignmentExplanation,
          status: nextStatus,
          requirements: extraction.requirements,
        });
      }
    } catch (error) {
      const safeErr = sanitizeLlmErrorMessage(
        error instanceof Error ? error.message : String(error),
      );
      this.logger.warn(
        `Bóc tách thất bại cho phiên ${created.analysisId}: ${safeErr}`,
      );
      await this.repository.markAnalysisStatus(
        created.analysisId,
        userId,
        'extraction_failed',
      );
    }

    const detail = await this.repository.getAnalysisDetailByUser(
      created.analysisId,
      userId,
    );
    if (!detail) {
      throw new NotFoundException('Không tìm thấy phiên phân tích vừa khởi tạo.');
    }
    return detail.detail;
  }

  /**
   * Cổng xác nhận bắt buộc (`UC-JM-02`) và thực thi đối chiếu + chấm điểm chính thức (`PATCH /job-matching/analyses/:id/confirm`).
   *
   * Luồng bảo toàn giao dịch:
   * - Ghi nhận `confirmed_revision`, `confirmed_at`, chỉnh sửa yêu cầu và `status = 'matching'` TRƯỚC khi gọi AI.
   * - Nếu bước gọi AI chấm điểm thất bại, đánh dấu `matching_failed` (giữ nguyên dấu xác nhận) và trả 502.
   */
  async confirmAndScoreAnalysis(
    userId: string,
    analysisId: string,
    dto: ConfirmAnalysisDto,
  ): Promise<AnalysisDetailDto> {
    if (dto.confirmed !== true) {
      throw new BadRequestException(
        'Bắt buộc confirmed=true để xác nhận dữ liệu trước khi chấm điểm (UC-JM-02).',
      );
    }

    this.validateOptionalSpecialization(dto.cvSpecialization, 'cvSpecialization');
    this.validateOptionalSpecialization(dto.jdSpecialization, 'jdSpecialization');

    const confirmedState = await this.repository.beginConfirmationAndMatching({
      analysisId,
      userId,
      cvSpecialization: dto.cvSpecialization,
      jdSpecialization: dto.jdSpecialization,
      requirementEdits: dto.requirementEdits,
      evaluateAlignment: (cvSpec, jdSpec) =>
        this.cvMatcher.evaluateSpecializationAlignment(cvSpec, jdSpec),
    });

    return this.executeMatchingStep(
      userId,
      analysisId,
      confirmedState.detail.requirements,
      confirmedState.cvProfile,
      confirmedState.rawCvText,
      confirmedState.confirmedRevision ??
        confirmedState.detail.extractionRevision,
    );
  }

  /**
   * Thử lại bước đang lỗi (`extraction_failed` hoặc `matching_failed`) theo `FR-JM-30` (`POST /job-matching/analyses/:id/retry`).
   */
  async retryAnalysis(
    userId: string,
    analysisId: string,
  ): Promise<AnalysisDetailDto> {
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

      try {
        const extraction = await this.cvMatcher.extractInputsInParallel(
          existing.rawCvText,
          existing.detail.jobDescription.rawText,
          Object.keys(jobMeta).length > 0 ? jobMeta : undefined,
        );

        if (!extraction.ok || extraction.requirements.length === 0) {
          await this.repository.markAnalysisStatus(
            analysisId,
            userId,
            'extraction_failed',
          );
          throw new BadGatewayException(
            extraction.errorMessage ||
              'Thử lại bóc tách thất bại do dịch vụ AI không trả về yêu cầu hợp lệ.',
          );
        }

        const nextStatus =
          extraction.alignment.alignmentStatus === 'different'
            ? 'incompatible_domain'
            : 'awaiting_confirmation';

        await this.repository.saveExtractionOutput({
          analysisId,
          userId,
          cvSpecialization: extraction.cvSpecialization,
          cvRawText: existing.rawCvText,
          cvProfile: extraction.cvProfile,
          jdTitle: existing.detail.jobDescription.title ?? extraction.jdTitle,
          jdCompany:
            existing.detail.jobDescription.company ?? extraction.jdCompany,
          jdSpecialization: extraction.jdSpecialization,
          alignmentStatus: extraction.alignment.alignmentStatus,
          alignmentExplanation: extraction.alignment.alignmentExplanation,
          status: nextStatus,
          requirements: extraction.requirements,
        });

        const updated = await this.repository.getAnalysisDetailByUser(
          analysisId,
          userId,
        );
        if (!updated) {
          throw new NotFoundException(
            'Không tìm thấy phiên phân tích sau khi thử lại bóc tách.',
          );
        }
        return updated.detail;
      } catch (error) {
        if (error instanceof BadGatewayException) {
          throw error;
        }
        const safeErr = sanitizeLlmErrorMessage(
          error instanceof Error ? error.message : String(error),
        );
        this.logger.warn(
          `Thử lại bóc tách thất bại cho phiên ${analysisId}: ${safeErr}`,
        );
        await this.repository.markAnalysisStatus(
          analysisId,
          userId,
          'extraction_failed',
        );
        throw new BadGatewayException(
          `Không thể thử lại bóc tách do lỗi dịch vụ AI: ${safeErr}`,
        );
      }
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
    return this.repository.listAnalysesByUser(
      userId,
      query.limit,
      query.offset,
    );
  }

  /**
   * Lấy chi tiết đầy đủ một phiên phân tích thuộc tài khoản hiện tại (`GET /job-matching/analyses/:id`).
   */
  async getAnalysisDetail(
    userId: string,
    analysisId: string,
  ): Promise<AnalysisDetailDto> {
    const internal = await this.repository.getAnalysisDetailByUser(
      analysisId,
      userId,
    );
    if (!internal) {
      throw new NotFoundException(
        'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
      );
    }
    return internal.detail;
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

  // Xác minh mã chuyên môn (nếu người dùng truyền giá trị khác null) tồn tại trong taxonomy `job.specializations`.
  private validateOptionalSpecialization(
    specCode: string | null | undefined,
    fieldName: string,
  ): void {
    if (specCode === undefined || specCode === null) {
      return;
    }
    const trimmed = specCode.trim();
    if (!trimmed) {
      return;
    }
    const isValid =
      this.kbLoader.validateCanonicalIdForFeature('job.specializations', trimmed) &&
      this.kbLoader.getTaxonomyForFeature('job.specializations').has(trimmed);

    if (!isValid) {
      throw new BadRequestException(
        `Mã chuyên môn ${fieldName}='${trimmed}' không tồn tại trong Knowledge Base.`,
      );
    }
  }
}
