import { Buffer } from 'node:buffer';

import type { ExportFormat } from '../dto/export-analysis-query.dto';
import type {
    AnalysisDetailDto,
    MatchingRequirementDto,
    MatchingResultDto,
    RecommendedLinkDto,
} from '../repositories/job-matching.repository';

// Chỉ lấy kết quả phân tích khi matched và phải có result
export type ScoredAnalysisDetail = AnalysisDetailDto & {
    status: 'matched';
    result: MatchingResultDto;
};

// Nội dung file và metadata khi tải xuống.
export interface ExportedAnalysisFile {
    buffer: Buffer;
    contentType: string;
    asciiFilename: string;
    utf8Filename: string;
}

// Tuỳ chọn cho phép có rawText khi xuất
interface ExportAnalysisOptions {
    exportedAt: Date;
    includeRawText?: boolean;
}

// Khai báo order để sort
const IMPORTANCE = {
    required: { order: 0, label: 'Bắt buộc' },
    preferred: { order: 1, label: 'Ưu tiên' },
    unspecified: { order: 2, label: 'Không nêu' },
} as const;

// Khai báo label 
const ALIGNMENT_LABEL = {
    unknown: 'Chưa xác định',
    same: 'Cùng chuyên môn',
    overlap: 'Giao nhau',
    different: 'Khác chuyên môn',
} as const;

// Khai báo mức điểm theo màu
const CLASSIFICATION_LABEL = {
    green: 'Mức Xanh — Phù hợp cao',
    yellow: 'Mức Vàng — Đáng cân nhắc',
    red: 'Mức Đỏ — Chưa phù hợp',
} as const;

// Khai báo kiểu loại missing
const CAPABILITY_LABEL = {
    cv_presentation_gap: 'Thiếu cách trình bày trên CV',
    skill_deficit: 'Thiếu hụt kỹ năng',
    undetermined: 'Chưa xác định',
} as const;

// Hàm đưa ra kết quả tóm tắt phân tích
function summarize(requirements: readonly MatchingRequirementDto[]) {

    // Chỉ lấy ra các mục mà vẫn chưa match với jd
    const missing = requirements.filter((item) => item.fulfillment !== 1);

    return {

        // Tổng số yêu cầu JD dùng để đối chiếu với CV.
        totalRequirements: requirements.length,

        // Số yêu cầu đã match
        metCount: requirements.length - missing.length,

        // Số yêu cầu chưa match
        missingCount: missing.length,

        // Đếm các yêu cầu bắt buộc
        missingRequiredCount: missing.filter(
            (item) => item.importance === 'required',
        ).length,
    };
}

// Xuất dữ liệu đã chấm thành JSON
export function renderJson(
    detail: ScoredAnalysisDetail,
    exportedAt: Date,
    includeRawText = false,
): string {

    // Lấy bản snapshot của cv và jd
    const cv = detail.cvSnapshot;
    const jd = detail.jobDescription;

    // Lấy từng trường cv và jd đưa vào payload để đưa vô json
    const payload = {

        // Date
        exportedAt: exportedAt.toISOString(),

        // Thông tin analysis
        analysis: {
            id: detail.id,
            status: detail.status,
            alignmentStatus: detail.alignmentStatus,
            alignmentExplanation: detail.alignmentExplanation,
            kbVersion: detail.kbVersion,
            createdAt: detail.createdAt,
            updatedAt: detail.updatedAt,
        },

        // Thông tin cv
        cv: {
            title: cv.title,
            specialization: cv.specialization,
            // Thêm rawText khi flag = True
            ...(includeRawText ? { rawText: cv.rawText } : {}),
        },

        // Thông tin jd
        jobDescription: {
            title: jd.title,
            company: jd.company,
            specialization: jd.specialization,
            ...(includeRawText ? { rawText: jd.rawText } : {}),
        },

        // Thông tin các phần tóm tắt
        result: detail.result,
        summary: summarize(detail.requirements),
        requirements: detail.requirements,
        recommendations: detail.recommendations,
    };

    // Đầu ra đưa ra dạng json
    return `${JSON.stringify(payload, null, 2)}\n`;
}

// Format md
function escapeMarkdownCell(
    value: string | null | undefined,
    maxLength?: number,
): string {

    // Loại bỏ các dấu để phù hợp với md
    const text = value?.replace(/\s+/g, ' ').trim() || '—';

    // Cắt trích dẫn để tránh cắt giữa dấu \ và ký tự theo sau.
    const characters = Array.from(text);
    const shortened = maxLength && characters.length > maxLength
        ? characters.slice(0, maxLength - 1).join('') + '…'
        : text;

    // Thêm dấu \ để in ký tự đặc biệt.
    return shortened.replace(/[\\`*_{}\[\]()<>#!|~&+-]/gu, (char) => `\\${char}`);
}

// Hàm render link trong kho tài liệu
function renderResourceLink(link: RecommendedLinkDto): string {

    // Lấy metadata
    const label = escapeMarkdownCell(link.title);
    const provider = escapeMarkdownCell(link.providerName);
    const note = link.relevanceNote?.trim()
        ? `: ${escapeMarkdownCell(link.relevanceNote)}`
        : '';
    const rawUrl = link.url.trim();
    let reference = label;

    // Chỉ chấp nhận URL sử dụng HTTP hoặc HTTPS
    if (/^https?:\/\//iu.test(rawUrl) && !/[\u0000-\u001f\u007f]/u.test(rawUrl)) {
        try {

            // Phân tích và chuẩn hóa URL theo chuẩn URL.
            const url = new URL(rawUrl);

            // Mã hóa các ký tự đặc biệt
            const target = url.href.replace(/[<>\s\\]/gu, (char) =>
                encodeURIComponent(char),
            );

            // Tạo liên kết Markdown từ nhãn hiển thị và URL đã chuẩn hóa.
            reference = `[${label}](<${target}>)`;

        } catch {
            // Do something
        }
    }

    // Đưa ra chuỗi md dạng check list
    return `- [ ] ${reference} — ${provider}${note}`;
}

// Hàm render ra các lộ trình
function renderSkillGap(
    detail: ScoredAnalysisDetail,
    requirements: readonly MatchingRequirementDto[],
): string[] {

    // Heading md
    const lines = ['## Lộ trình Skill Gap', ''];

    // Vẫn cho xuất khi người dùng chưa tạo gợi ý.
    if (detail.recommendations.length === 0) {
        return [...lines, 'Chưa tạo gợi ý Skill Gap cho phiên này.'];
    }

    // Tra nhãn và thứ tự theo ID để yêu cầu bắt buộc hiện trước mục ưu tiên.
    const requirementsById = new Map(
        requirements.map((item, position) => [item.id, { item, position }]),
    );

    // Sắp xếp gợi ý theo thứ tự yêu cầu JD.
    const recommendations = [...detail.recommendations].sort(
        (left, right) =>
            (requirementsById.get(left.requirementItemId)?.position ?? requirements.length) -
            (requirementsById.get(right.requirementItemId)?.position ?? requirements.length),
    );

    for (const recommendation of recommendations) {

        // Tìm yêu cầu tương ứng với đề xuất thông qua requirementItemId.
        const requirement = requirementsById.get(recommendation.requirementItemId)?.item;

        // Sử dụng tên mặc định nếu không tìm thấy hoặc tên yêu cầu bị rỗng.
        const label = escapeMarkdownCell(
            requirement?.displayLabel || 'Yêu cầu chưa xác định',
        );

        // Lấy nhãn mức độ quan trọng của yêu cầu.
        const importance = requirement
            ? IMPORTANCE[requirement.importance].label
            : IMPORTANCE.unspecified.label;

        // Thêm tiêu đề, dòng trống và trạng thái năng lực vào báo cáo Markdown.
        lines.push(
            `### ${label} (${importance})`,
            '',
            `- Tình trạng: ${CAPABILITY_LABEL[recommendation.capabilityStatus]}`,
        );

        // Hiện trạng thái báo cáo
        if (recommendation.generationStatus === 'pending') {
            lines.push('Đang chờ tạo gợi ý.', '');
            continue;
        }

        // Một lỗi tạo gợi ý chỉ ảnh hưởng đến mục hiện tại.
        if (recommendation.generationStatus === 'failed') {
            const message = recommendation.errorMessage || 'Chưa tạo được gợi ý.';
            lines.push(escapeMarkdownCell(message), '');
            continue;
        }

        // In lời khuyên có nội dung và giữ các ký tự đặc biệt ở dạng văn bản.
        if (recommendation.cvPresentationAdvice?.trim()) {
            const advice = escapeMarkdownCell(recommendation.cvPresentationAdvice);
            lines.push(`- Sửa CV: ${advice}`);
        }

        // Thêm lộ trình học vào md
        if (recommendation.learningPlanAdvice?.trim()) {
            const advice = escapeMarkdownCell(recommendation.learningPlanAdvice);
            lines.push(`- Lộ trình học: ${advice}`);
        }

        // Dùng bản sao để sắp tài liệu theo thứ tự hiển thị đã lưu.
        const links = [...recommendation.links].sort(
            (left, right) => left.displayOrder - right.displayOrder,
        );
        for (const link of links) {
            lines.push(renderResourceLink(link));
        }
        lines.push('');
    }

    return lines;
}

// Tạo tên file xuất báo cáo dưới hai dạng ASCII và UTF-8
function buildFilenames(
    detail: ScoredAnalysisDetail,
    format: ExportFormat,
): Pick<ExportedAnalysisFile, 'asciiFilename' | 'utf8Filename'> {

    // Lấy tiêu đề JD và chuẩn hóa Unicode về dạng NFC.
    const title = detail.jobDescription.title?.normalize('NFC') || 'analysis';

    // Thay các nhóm ký tự còn lại bằng dấu gạch nối.
    const safeTitle = title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-');

    // Loại bỏ dấu gạch nối ở đầu và cuối tên.
    const utf8Slug = Array.from(safeTitle).slice(0, 50).join('')
        .replace(/^-+|-+$/g, '') || 'analysis';

    // Chuyển tiêu đề Unicode thành ASCII
    const asciiSlug = utf8Slug.toLowerCase().normalize('NFD')
        .replace(/\p{M}+/gu, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'analysis';

    // Lấy tối đa 8 ký tự để hạn chế trùng tên giữa các báo cáo.
    const shortId = detail.id.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'analysis';

    // Trả về tên file ASCII và UTF-8.
    return {
        asciiFilename: `hireus-report-${asciiSlug}-${shortId}.${format}`,
        utf8Filename: `hireus-report-${utf8Slug}-${shortId}.${format}`,
    };
}

// Tạo báo cáo phân tích CV–JD dưới định dạng Markdown,
export function renderMarkdown(
    detail: ScoredAnalysisDetail,
    exportedAt: Date,
): string {

    // Thống kê số lượng yêu cầu đã đạt và chưa đạt.
    const summary = summarize(detail.requirements);

    // Trích xuất thông tin CV, JD và kết quả phân tích.
    const { cvSnapshot, jobDescription, result } = detail;

    // Sao chép và sắp xếp danh sách
    const requirements = [...detail.requirements].sort(
        (left, right) =>
            IMPORTANCE[left.importance].order - IMPORTANCE[right.importance].order ||
            left.sortOrder - right.sortOrder,
    );

    // Tạo các hàng Markdown cho nhóm yêu cầu chưa đạt
    const missingRows = requirements.filter((item) => item.fulfillment !== 1).map((item, index) => {

        // Mặc định mức độ đáp ứng là 0 nếu chưa có dữ liệu.
        const level = item.fulfillment ?? 0;

        // Chuyển mức độ đáp ứng thành trạng thái dễ đọc.
        const status = level === 0 ? 'Chưa đạt' : `Đạt một phần (${level * 100}%)`;

        // Chuẩn bị dữ liệu cho từng cột trong bảng Markdown.
        const cells = [
            index + 1,
            escapeMarkdownCell(item.displayLabel),
            IMPORTANCE[item.importance].label,
            status,
            escapeMarkdownCell(item.assessmentExplanation, 220),
            escapeMarkdownCell(item.jdQuote, 220),
        ];

        // Ghép các ô dữ liệu thành một hàng Markdown.
        return `| ${cells.join(' | ')} |`;
    });

    // Tạo các hàng Markdown cho nhóm yêu cầu đã đáp ứng hoàn toàn.
    const metRows = requirements.filter((item) => item.fulfillment === 1).map((item, index) => {

        // Thu thập tất cả trích dẫn bằng chứng từ CV
        const quotes = item.conditions.flatMap((condition) =>
            condition.evidences.map((evidence) => evidence.cvQuote),
        );

        // Chuẩn bị dữ liệu cho từng cột.
        const cells = [
            index + 1,
            escapeMarkdownCell(item.displayLabel),
            IMPORTANCE[item.importance].label,
            escapeMarkdownCell(quotes.filter(Boolean).join('; '), 240),
        ];

        // Ghép các ô dữ liệu thành một hàng Markdown.
        return `| ${cells.join(' | ')} |`;
    });

    // Chỉ hiển thị điểm gốc khi khác với điểm cuối cùng.
    const rawScore = result.rawScore === result.finalScore
        ? ''
        : ` (gốc ${result.rawScore}%)`;

    // Chuẩn hóa tiêu đề JD để đưa vào báo cáo Markdown.
    const title = escapeMarkdownCell(
        jobDescription.title || 'Tin tuyển dụng chưa đặt tiêu đề',
    );

    // Xây dựng nội dung báo cáo theo từng dòng.
    const lines = [
        `# Báo cáo đối chiếu CV–JD: ${title}`,
        '',
        `- Mã phiên: ${detail.id}`,
        `- CV: ${escapeMarkdownCell(cvSnapshot.title)}`,

        // Chỉ hiển thị tên công ty nếu có dữ liệu.
        ...(jobDescription.company?.trim()
            ? [`- Công ty: ${escapeMarkdownCell(jobDescription.company)}`]
            : []),

        `- Chuyên môn CV/JD: ${escapeMarkdownCell(cvSnapshot.specialization)} / ${escapeMarkdownCell(jobDescription.specialization)}`,
        `- Đối chiếu chuyên môn: ${ALIGNMENT_LABEL[detail.alignmentStatus]}`,
        `- Ngày chấm: ${result.scoredAt}`,
        `- Ngày xuất: ${exportedAt.toISOString()}`,
        '',

        // Phần tổng quan kết quả chấm điểm.
        '## Tóm tắt kết quả',
        '',
        `- Điểm phù hợp: **${result.finalScore}%**${rawScore}`,
        `- Xếp loại: ${CLASSIFICATION_LABEL[result.classification]}`,
        `- Thiếu yêu cầu bắt buộc: ${result.hasRequiredGap ? 'Có' : 'Không'}`,
        `- Yêu cầu đã đạt: ${summary.metCount}/${summary.totalRequirements}`,
        `- Cần bổ sung: ${summary.missingCount} yêu cầu (${summary.missingRequiredCount} bắt buộc)`,
        `- Nhận xét: ${escapeMarkdownCell(result.overallExplanation)}`,
        '',

        // Phần chi tiết các yêu cầu của JD.
        '## Chi tiết yêu cầu JD',
        '',
        '### Cần bổ sung',
        '',

        // Hiển thị bảng yêu cầu cần bổ sung nếu có dữ liệu.
        ...(missingRows.length > 0 ? [
            '| # | Yêu cầu | Mức độ | Trạng thái | Giải thích | Trích dẫn JD |',
            '| --- | --- | --- | --- | --- | --- |',
            ...missingRows,
        ] : ['Chưa có yêu cầu cần bổ sung.']),
        '',

        '### Đã đạt',
        '',

        // Hiển thị bảng yêu cầu đã đạt nếu có dữ liệu.
        ...(metRows.length > 0 ? [
            '| # | Yêu cầu | Mức độ | Bằng chứng trên CV |',
            '| --- | --- | --- | --- |',
            ...metRows,
        ] : ['Chưa có yêu cầu nào đạt.']),
        '',

        // Bổ sung phần phân tích khoảng cách kỹ năng
        ...renderSkillGap(detail, requirements),
        '',

        // Thông tin phiên bản phục vụ truy vết kết quả phân tích.
        '---',
        `- Phiên bản công thức: ${escapeMarkdownCell(result.scoringVersion)}`,
        `- Phiên bản Knowledge Base: ${escapeMarkdownCell(detail.kbVersion)}`,
    ];

    // Ghép các dòng thành một chuỗi Markdown hoàn chỉnh.
    return lines.join('\n') + '\n';
}

// Chọn format và mã hóa báo cáo thành byte để NestJS truyền file.
export function buildAnalysisExport(
    detail: ScoredAnalysisDetail,
    format: ExportFormat,
    options: ExportAnalysisOptions,
): ExportedAnalysisFile {

    const isJson = format === 'json';

    // JSON nhận cờ toàn văn
    // Markdown dùng trích dẫn và thông tin tóm tắt.
    const content = isJson
        ? renderJson(detail, options.exportedAt, options.includeRawText)
        : renderMarkdown(detail, options.exportedAt);

    return {
        // Tính Content-Length từ byte UTF-8 thay vì số ký tự JavaScript.
        buffer: Buffer.from(content, 'utf8'),
        contentType: isJson ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8',
        ...buildFilenames(detail, format),
    };
}
