import type { MatchingRequirementDto } from '../../repositories/job-matching.repository';
import {
    buildAnalysisExport,
    renderJson,
    renderMarkdown,
    type ScoredAnalysisDetail,
} from '../report-exporter';

// Khởi tạo data giả
const exportedAt = new Date('2026-12-29T03:50:00.000Z');
const timestamp = exportedAt.toISOString();

function makeRequirement(label: string, fulfillment: 0 | 1): MatchingRequirementDto {
    return {
        id: label.toLowerCase(),
        category: 'technical_skill',
        displayLabel: label,
        logicOperator: 'SINGLE',
        importance: 'required',
        jdSection: null,
        jdQuote: null,
        jdSpanStart: null,
        jdSpanEnd: null,
        userEdited: false,
        fulfillment,
        assessmentExplanation: null,
        sortOrder: 0,
        conditions: [],
    };
}

// Tạo data phiên chấm giả
function makeDetail(): ScoredAnalysisDetail {
    return {
        id: 'analysis-1',
        status: 'matched',
        alignmentStatus: 'same',
        alignmentExplanation: null,
        extractionRevision: 1,
        confirmedRevision: null,
        confirmedAt: null,
        kbVersion: 'test-kb',
        cvSnapshot: {
            id: 'cv-1',
            sourceType: 'system_cv',
            uploadedCvId: null,
            title: 'CV Backend Intern',
            specialization: null,
            rawText: 'Toàn văn CV mẫu',
            createdAt: timestamp,
        },
        jobDescription: {
            id: 'jd-1',
            sourceType: 'text',
            title: 'Backend Developer',
            company: 'Công ty mẫu',
            specialization: null,
            rawText: 'Toàn văn JD mẫu',
            createdAt: timestamp,
        },
        result: {
            rawScore: 50,
            finalScore: 50,
            hasRequiredGap: true,
            classification: 'yellow',
            overallExplanation: 'Cần bổ sung Docker',
            scoringVersion: '2.0.0',
            scoredAt: timestamp,
        },
        requirements: [
            makeRequirement('TypeScript', 1),
            makeRequirement('Docker', 0),
        ],
        recommendations: [],
        createdAt: timestamp,
        updatedAt: timestamp,
    };
}

// Kiểm tra nội dung JSON và tùy chọn xuất toàn văn CV/JD.
it('Test renderJson', () => {
    const detail = makeDetail();

    // Đọc chuỗi JSON thành object
    const report = JSON.parse(renderJson(detail, exportedAt));

    // Kiểm tra điểm
    expect(report.result.finalScore).toBe(50);

    // Kiểm tra số lượng match và missing
    expect(report.summary).toEqual({
        totalRequirements: 2,
        metCount: 1,
        missingCount: 1,
        missingRequiredCount: 1,
    });

    // Kiểm tra còn rawText không
    expect(report.cv).not.toHaveProperty('rawText');
    expect(report.jobDescription).not.toHaveProperty('rawText');
    expect(report).not.toHaveProperty('exportVersion');
});

// Tuỳ chọn JSON đầy đủ giữ toàn văn trong bản chụp đã dùng để chấm.
it('đóng gói JSON UTF-8 và giữ toàn văn khi bật tùy chọn', () => {
    const detail = makeDetail();
    const file = buildAnalysisExport(detail, 'json', {
        exportedAt,
        includeRawText: true,
    });
    const report = JSON.parse(file.buffer.toString('utf8'));

    expect(file.contentType).toBe('application/json; charset=utf-8');
    expect(file.asciiFilename).toMatch(/\.json$/);
    expect(report.cv.rawText).toBe(detail.cvSnapshot.rawText);
    expect(report.jobDescription.rawText).toBe(detail.jobDescription.rawText);
});

// Test phiên thiếu gợi ý
it('xuất điểm và thông báo khi chưa có Skill Gap', () => {
    const report = renderMarkdown(makeDetail(), exportedAt);

    expect(report).toContain('**50%**');
    expect(report).toContain('| Docker | Bắt buộc | Chưa đạt |');
    expect(report).toContain('| TypeScript | Bắt buộc |');
    expect(report).toContain('Chưa tạo gợi ý Skill Gap cho phiên này.');
});

// Test với mỗi trạng thái trong recommendations.
it.each([
    ['pending', 'Đang chờ tạo gợi ý.'],
    ['failed', 'Tạm thời chưa tìm được gợi ý học.'],
    ['completed', '- Lộ trình học: Thử Docker Compose'],
] as const)('hiển thị mục Skill Gap ở trạng thái %s', (status, expected) => {
    const detail = makeDetail();
    detail.recommendations = [
        {
            id: 'goi-y-docker',
            requirementItemId: 'docker',
            capabilityStatus: 'skill_deficit',
            profileEvidenceSource: 'none',
            profileEvidenceNote: null,
            userConfirmedContext: null,
            cvPresentationAdvice: 'Mô tả cách triển khai dự án với Docker',
            learningPlanAdvice: 'Thử Docker Compose',
            generationStatus: status,
            errorMessage: status === 'failed' ? 'Tạm thời chưa tìm được gợi ý học.' : null,
            links: [],
        },
    ];

    const report = renderMarkdown(detail, exportedAt);

    expect(report).toContain('### Docker');
    expect(report).toContain(expected);
});

// Kiểm tra ký tự đặc biệt trong bảng Markdown và liên kết trong lộ trình.
it('giữ bảng Markdown khi yêu cầu có dấu phân cột và xuống dòng', () => {
    const detail = makeDetail();
    detail.requirements[1] = {
        ...detail.requirements[1],
        displayLabel: 'Docker | Compose\nTriển khai',
        jdQuote: 'Dùng Docker | Compose\nvới kiểm thử',
        fulfillment: 0.5,
    };

    const report = renderMarkdown(detail, exportedAt);

    expect(report).toContain(
        'Docker \\| Compose Triển khai | Bắt buộc | Đạt một phần (50%)',
    );
    expect(report).toContain('Dùng Docker \\| Compose với kiểm thử');
    expect(report).not.toContain('Toàn văn CV mẫu');
});

it('xuất checklist tài liệu đúng thứ tự và chỉ liên kết HTTP(S)', () => {
    const detail = makeDetail();
    detail.recommendations = [
        {
            id: 'goi-y-docker',
            requirementItemId: 'docker',
            capabilityStatus: 'skill_deficit',
            profileEvidenceSource: 'none',
            profileEvidenceNote: null,
            userConfirmedContext: null,
            cvPresentationAdvice: null,
            learningPlanAdvice: 'Thử Docker Compose',
            generationStatus: 'completed',
            errorMessage: null,
            links: [
                {
                    id: 'loi',
                    title: 'Tài liệu lỗi',
                    providerName: 'Nguồn mẫu',
                    url: 'javascript:alert(1)',
                    relevanceNote: null,
                    displayOrder: 2,
                },
                {
                    id: 'compose',
                    title: 'Compose [Docs]',
                    providerName: 'Docker',
                    url: 'https://docs.docker.com/compose/intro(v1)',
                    relevanceNote: 'Thực hành chạy nhiều dịch vụ',
                    displayOrder: 1,
                },
            ],
        },
    ];

    const markdown = renderMarkdown(detail, exportedAt);

    expect(markdown).toContain(
        '- [ ] [Compose \\[Docs\\]](<https://docs.docker.com/compose/intro(v1)>) — Docker: Thực hành chạy nhiều dịch vụ',
    );
    expect(markdown).toContain('- [ ] Tài liệu lỗi — Nguồn mẫu');
    expect(markdown).not.toContain('javascript:');
    expect(markdown.indexOf('Compose \\[Docs\\]')).toBeLessThan(
        markdown.indexOf('Tài liệu lỗi'),
    );
    expect(detail.recommendations[0].links[0].id).toBe('loi');
});

// Kiểm tra tên tệp tiếng Việt và tên dự phòng khi JD chỉ có ký tự cấm.
it('tạo tên Unicode và ASCII an toàn cho tệp Markdown', () => {
    const detail = makeDetail();
    detail.jobDescription.title = 'Định danh / Backend "Senior"\r\nVí dụ';
    const file = buildAnalysisExport(detail, 'md', { exportedAt });

    expect(file.contentType).toBe('text/markdown; charset=utf-8');
    expect(file.asciiFilename).toBe(
        'hireus-report-dinh-danh-backend-senior-vi-du-analysis.md',
    );
    expect(file.utf8Filename).toBe(
        'hireus-report-Định-danh-Backend-Senior-Ví-dụ-analysis.md',
    );
    expect(file.utf8Filename).not.toMatch(/[\r\n"/\\;]/);

    detail.jobDescription.title = '"/?!';
    const unnamed = buildAnalysisExport(detail, 'md', { exportedAt });
    expect(unnamed.asciiFilename).toBe('hireus-report-analysis-analysis.md');
    expect(unnamed.utf8Filename).toBe(unnamed.asciiFilename);
});
