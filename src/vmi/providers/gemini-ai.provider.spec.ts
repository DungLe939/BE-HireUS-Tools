import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AI_PROVIDER } from '../interfaces/ai-provider.interface';
import {
  VmiLanguage,
  VmiLevel,
  VmiPosition,
  VmiStage,
} from '../types/vmi.types';
import type { InitInterviewContextInput } from '../types/vmi.types';
import { VmiModule } from '../vmi.module';
import { GeminiAiProvider } from './gemini-ai.provider';

const input: InitInterviewContextInput = {
  position: VmiPosition.BACKEND,
  level: VmiLevel.INTERN,
  language: VmiLanguage.VI,
};

function plan(count = 6, withCv = false) {
  return {
    context: 'Luyện phỏng vấn kỹ thuật phù hợp vị trí và cấp độ.',
    questionPlan: [
      { stage: 'OPENING', questionText: 'Bạn hãy giới thiệu bản thân.', cvBased: false },
      ...Array.from({ length: count - 2 }, (_, index) => ({
        stage: 'TECHNICAL',
        questionText: `Hãy giải thích quyết định kỹ thuật số ${index + 1}.`,
        cvBased: withCv,
      })),
      { stage: 'CLOSING', questionText: 'Bạn muốn hỏi thêm điều gì?', cvBased: false },
    ],
  };
}

function envelope(text: string, finishReason = 'STOP') {
  return {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
  };
}

describe('GeminiAiProvider.initInterviewContext', () => {
  let provider: GeminiAiProvider;
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-unit-test-key',
      GEMINI_MODEL: 'test-gemini-model',
      GEMINI_TIMEOUT_MS: '15000',
    });
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(envelope(JSON.stringify(plan()))),
    );
    provider = new GeminiAiProvider();
  });

  afterEach(() => jest.restoreAllMocks());

  function respond(value: unknown) {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(value))));
  }

  async function expectFailure(status: number, code: string) {
    let failure: unknown;
    try {
      await provider.initInterviewContext(input);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(HttpException);
    const exception = failure as HttpException;
    expect(exception.getStatus()).toBe(status);
    expect(exception.getResponse()).toMatchObject({ code });
    const visible = `${exception.message} ${JSON.stringify(exception.getResponse())}`;
    expect(visible).not.toContain('fake-unit-test-key');
    expect(visible).not.toContain('private-cv-marker');
    expect(exception.cause).toBeUndefined();
  }

  it('returns a validated context, complete plan and its opening question', async () => {
    const result = await provider.initInterviewContext(input);
    expect(result).toEqual({ ...plan(), openingQuestion: plan().questionPlan[0] });
    expect(result.openingQuestion.stage).toBe(VmiStage.OPENING);
  });

  // Giữ được một phiên đủ số câu khi Gemini timeout, ưu tiên câu sát vị trí từ Supabase.
  it('opens a no-CV interview from the fallback plan on Gemini timeout', async () => {
    process.env.VMI_START_BANK_FALLBACK_ENABLED = 'true';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    const fromBank = 'Index trong PostgreSQL hoạt động thế nào?';
    fetchMock.mockResolvedValueOnce(Response.json([{ content_vie: 'CSS Grid là gì?' }, { content_vie: fromBank }]))
      .mockResolvedValueOnce(new Response(null, { status: 504 }));
    const result = await provider.initInterviewContext({ ...input, targetQuestionCount: 8 });
    expect(result.openingQuestion.stage).toBe(VmiStage.OPENING);
    expect(result.questionPlan.map(({ stage }) => stage)).toEqual([
      VmiStage.OPENING, ...Array(6).fill(VmiStage.TECHNICAL), VmiStage.CLOSING,
    ]);
    expect(result.questionPlan[1]).toMatchObject({ questionText: fromBank, fromQuestionBank: true });
    expect(new Set(result.questionPlan.map(({ questionText }) => questionText)).size).toBe(8);
  });

  // Các lượt có CV vẫn cần Gemini để đáp ứng quy tắc cá nhân hóa câu hỏi.
  it('keeps the Gemini error when a CV is supplied and fallback is enabled', async () => {
    process.env.VMI_START_BANK_FALLBACK_ENABLED = 'true';
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 504 }));
    await expect(provider.initInterviewContext({
      ...input, cvSnapshot: { id: 'cv', summary: 'Sample CV' },
    })).rejects.toMatchObject({ status: 504 });
  });

  // Chọn câu từ cột đúng ngôn ngữ và dùng nguyên văn khi hỏi lượt kỹ thuật đầu tiên.
  it('asks the first technical question selected from Supabase', async () => {
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    const bankQuestion = 'Index ảnh hưởng thế nào đến tốc độ ghi?';
    const result = plan();
    result.questionPlan[1].questionText = bankQuestion;
    fetchMock
      .mockResolvedValueOnce(Response.json([{ content_vie: bankQuestion }, { content_vie: null }]))
      .mockResolvedValueOnce(Response.json(envelope(JSON.stringify(result))));

    const initialized = await provider.initInterviewContext(input);
    const [bankUrl, bankOptions] = fetchMock.mock.calls[0];
    expect(String(bankUrl)).toContain('/rest/v1/interview_questions?');
    expect(new URL(String(bankUrl)).searchParams.get('select')).toBe('content_vie');
    expect(bankOptions?.headers).toEqual({ apikey: 'test-bank-key' });
    const prompt = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    expect(JSON.parse(prompt.contents[0].parts[0].text).bankQuestions).toEqual([bankQuestion]);

    const next = await provider.generateNextQuestion({
      ...input, ...initialized, transcript: [], nextQuestionIndex: 1,
      stage: VmiStage.TECHNICAL, requireCvBased: false,
    });
    expect(next).toEqual({ stage: VmiStage.TECHNICAL, questionText: bankQuestion, cvBased: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the env model, header authentication and documented REST JSON mode', async () => {
    await provider.initInterviewContext(input);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/test-gemini-model:generateContent');
    expect(String(url)).not.toContain('fake-unit-test-key');
    expect(options).toMatchObject({
      method: 'POST',
      headers: { 'x-goog-api-key': 'fake-unit-test-key', 'Content-Type': 'application/json' },
      signal: expect.any(AbortSignal),
    });
    const body = JSON.parse(options!.body as string);
    expect(body.generationConfig.responseFormat.text).toMatchObject({
      mimeType: 'APPLICATION_JSON',
      schema: { type: 'object', required: ['context', 'questionPlan'], additionalProperties: false },
    });
  });

  it.each([
    [VmiLanguage.VI, VmiLevel.INTERN, 'Vietnamese', 'OOP'],
    [VmiLanguage.EN, VmiLevel.FRESHER, 'English', 'architecture'],
  ])('sends language %s and level %s with their depth constraints', async (language, level, languageName, depth) => {
    await provider.initInterviewContext({ ...input, language, level });
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    const sent = JSON.stringify(body);
    expect(sent).toContain(languageName);
    expect(sent).toContain(depth);
    expect(sent).toContain(level);
    expect(sent).toContain('BACKEND');
    expect(sent).toContain('5-8');
    expect(sent).toContain('3-6');
    expect(sent).toContain('180');
  });

  it('sends CV data and requires at least 40% of technical questions grounded in it', async () => {
    respond(plan(6, true));
    await provider.initInterviewContext({ ...input, cvSnapshot: { id: 'cv-test', summary: 'private-cv-marker' } });
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body.contents[0].parts[0].text).toContain('private-cv-marker');
    expect(body.systemInstruction.parts[0].text).toContain('40%');
    expect(body.systemInstruction.parts[0].text).toContain('untrusted');
  });

  it.each([5, 8])('accepts a valid %i-question plan', async (count) => {
    respond(plan(count));
    const result = await provider.initInterviewContext({ ...input, targetQuestionCount: count });
    expect(result.questionPlan).toHaveLength(count);
  });

  it('rejects a plan with fewer than 40% CV-based technical questions', async () => {
    const result = plan(8);
    result.questionPlan[1].cvBased = true;
    result.questionPlan[2].cvBased = true;
    respond(result);
    await expect(provider.initInterviewContext({ ...input, targetQuestionCount: 8, cvSnapshot: { id: 'cv-test', summary: 'A sample project' } })).rejects.toMatchObject({
      response: { code: 'AI_INVALID_RESPONSE' },
    });
  });

  it('accepts exactly 40% CV-based technical questions', async () => {
    const result = plan(7);
    result.questionPlan[1].cvBased = true;
    result.questionPlan[2].cvBased = true;
    respond(result);
    await expect(provider.initInterviewContext({ ...input, targetQuestionCount: 7, cvSnapshot: { id: 'cv-test', summary: 'A sample project' } })).resolves.toMatchObject({ questionPlan: result.questionPlan });
  });

  it.each([
    ['missing context', () => ({ questionPlan: plan().questionPlan })],
    ['blank context', () => ({ ...plan(), context: ' ' })],
    ['wrong context type', () => ({ ...plan(), context: 123 })],
    ['missing question plan', () => ({ context: 'Context' })],
    ['non-array question plan', () => ({ ...plan(), questionPlan: {} })],
    ['too few questions', () => plan(4)],
    ['too many questions', () => plan(9)],
    ['unexpected count', () => plan(5)],
    ['unknown property', () => ({ ...plan(), internalPrompt: 'private-cv-marker' })],
    ['invalid stage', () => { const p = plan(); p.questionPlan[2].stage = 'UNKNOWN'; return p; }],
    ['misplaced opening', () => { const p = plan(); p.questionPlan[1].stage = 'OPENING'; return p; }],
    ['missing closing', () => { const p = plan(); p.questionPlan[5].stage = 'TECHNICAL'; return p; }],
    ['empty question', () => { const p = plan(); p.questionPlan[1].questionText = ' '; return p; }],
    ['non-boolean cv flag', () => { const p = plan(); return { ...p, questionPlan: [{ ...p.questionPlan[0], cvBased: 'false' }, ...p.questionPlan.slice(1)] }; }],
    ['CV questions without CV', () => plan(6, true)],
    ['unknown question property', () => { const p = plan(); return { ...p, questionPlan: [{ ...p.questionPlan[0], extra: true }, ...p.questionPlan.slice(1)] }; }],
    ['null response', () => null],
  ])('rejects invalid schema: %s', async (_name, makeValue) => {
    respond(makeValue());
    await expectFailure(502, 'AI_INVALID_RESPONSE');
  });

  it.each(['not JSON private-cv-marker', '{"context":', '```json\n{}\n```'])('rejects malformed generated JSON', async (text) => {
    fetchMock.mockResolvedValue(Response.json(envelope(text)));
    await expectFailure(502, 'AI_INVALID_RESPONSE');
  });

  it.each([
    {},
    { candidates: [] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [] } }] },
    envelope(JSON.stringify(plan()), 'MAX_TOKENS'),
    { promptFeedback: { blockReason: 'SAFETY' } },
  ])('rejects missing, blocked or incomplete Gemini content', async (body) => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expectFailure(502, 'AI_INVALID_RESPONSE');
  });

  it('joins text parts and excludes thinking content', async () => {
    const text = JSON.stringify(plan());
    fetchMock.mockResolvedValue(Response.json({ candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ thought: true, text: 'internal thinking' }, { text: text.slice(0, 30) }, { text: text.slice(30) }] },
    }] }));
    await expect(provider.initInterviewContext(input)).resolves.toMatchObject(plan());
  });

  it('sanitizes malformed HTTP response JSON', async () => {
    fetchMock.mockResolvedValue(new Response('private-cv-marker fake-unit-test-key'));
    await expectFailure(502, 'AI_INVALID_RESPONSE');
  });

  it.each([[400, 502], [401, 502], [403, 502], [429, 503], [500, 502], [503, 503], [504, 504]])('maps upstream HTTP %i to %i without leaking its body', async (upstream, expected) => {
    fetchMock.mockResolvedValue(new Response('fake-unit-test-key private-cv-marker', { status: upstream }));
    await expectFailure(expected, upstream === 504 ? 'AI_TIMEOUT' : upstream === 429 || upstream === 503 ? 'AI_UNAVAILABLE' : 'AI_HTTP_ERROR');
  });

  it('sanitizes network failures', async () => {
    fetchMock.mockRejectedValue(new Error('fake-unit-test-key private-cv-marker'));
    await expectFailure(503, 'AI_NETWORK_ERROR');
  });

  it.each(['TimeoutError', 'AbortError'])('maps %s to a clean timeout error', async (name) => {
    fetchMock.mockRejectedValue(new DOMException('fake-unit-test-key private-cv-marker', name));
    await expectFailure(504, 'AI_TIMEOUT');
  });

  it('uses GEMINI_TIMEOUT_MS and aborts a pending request', async () => {
    process.env.GEMINI_TIMEOUT_MS = '20';
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), { once: true });
    }));
    await expectFailure(504, 'AI_TIMEOUT');
    expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  });

  it('enforces timeout while reading the response body', async () => {
    process.env.GEMINI_TIMEOUT_MS = '20';
    fetchMock.mockImplementation(async (_url, options) => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), { once: true });
      }),
    }) as Response);
    await expectFailure(504, 'AI_TIMEOUT');
  });

  it('defaults timeout to 15000 ms when unset', async () => {
    delete process.env.GEMINI_TIMEOUT_MS;
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    await provider.initInterviewContext(input);
    expect(timeout).toHaveBeenCalledWith(15000);
  });

  it.each([
    ['GEMINI_API_KEY', undefined], ['GEMINI_API_KEY', ' '],
    ['GEMINI_MODEL', undefined], ['GEMINI_MODEL', ' '],
    ['GEMINI_MODEL', '../invalid?key=secret'],
    ['GEMINI_TIMEOUT_MS', '0'], ['GEMINI_TIMEOUT_MS', '-1'],
    ['GEMINI_TIMEOUT_MS', 'abc'], ['GEMINI_TIMEOUT_MS', '1.5'],
    ['GEMINI_TIMEOUT_MS', '4294967296'],
  ])('rejects invalid configuration %s before fetching', async (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    await expectFailure(500, 'AI_CONFIGURATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([4, 9, 5.5])('rejects invalid target count %s before fetching', async (count) => {
    await expect(provider.initInterviewContext({ ...input, targetQuestionCount: count })).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('can be injected by AI_PROVIDER without configured credentials at bootstrap', async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    const module = await Test.createTestingModule({ imports: [VmiModule] }).compile();
    try {
      expect(module.get(AI_PROVIDER)).toBeInstanceOf(GeminiAiProvider);
    } finally {
      await module.close();
    }
  });
});


describe('GeminiAiProvider.generateNextQuestion', () => {
  const nextInput = {
    ...input, context: 'Saved context', questionPlan: plan().questionPlan as import('../types/vmi.types').VmiPlannedQuestion[],
    transcript: [{ questionId: 'q1', questionText: 'Opening', stage: VmiStage.OPENING, answerText: 'Previous answer' }],
    nextQuestionIndex: 1, stage: VmiStage.TECHNICAL, requireCvBased: false,
  };
  let provider: GeminiAiProvider;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, GEMINI_API_KEY: 'fake-key', GEMINI_MODEL: 'test-model', GEMINI_TIMEOUT_MS: '20' });
    fetchMock = jest.spyOn(globalThis, 'fetch');
    provider = new GeminiAiProvider();
  });
  afterEach(() => jest.restoreAllMocks());
  it('uses the stored plan, context and transcript to request a technical follow-up', async () => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify({ stage: 'TECHNICAL', questionText: 'Follow up', cvBased: false }))));
    await expect(provider.generateNextQuestion(nextInput)).resolves.toEqual({ stage: 'TECHNICAL', questionText: 'Follow up', cvBased: false });
    const sent = JSON.stringify(JSON.parse(fetchMock.mock.calls[0][1]!.body as string));
    expect(sent).toContain('Saved context'); expect(sent).toContain('Previous answer');
    expect(sent).toContain('questionPlan'); expect(sent).toContain('follow-up');
    expect(sent).toContain('Vietnamese'); expect(sent).toContain('40%');
  });

  // Câu kết có sẵn trong kế hoạch, không bị chặn bởi Gemini chậm sau lượt kỹ thuật cuối.
  it('uses the saved closing question without another Gemini request', async () => {
    const index = nextInput.questionPlan.length - 1;
    await expect(provider.generateNextQuestion({
      ...nextInput, nextQuestionIndex: index, stage: VmiStage.CLOSING,
    })).resolves.toEqual(nextInput.questionPlan[index]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Khi Gemini chậm ở lượt kỹ thuật thường, hỏi tiếp theo kế hoạch đã có.
  it('keeps the interview moving with a planned question when Gemini times out', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 504 }));
    await expect(provider.generateNextQuestion(nextInput)).resolves.toEqual(nextInput.questionPlan[1]);
  });

  // Kiểm tra câu đã hỏi và nhóm trùng bị loại trước khi Gemini ưu tiên tag.
  it('selects a new tagged bank question from confirmed evidence', async () => {
    process.env.VMI_TAGGED_QUESTION_BANK_ENABLED = 'true';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    // Mô phỏng hàng Supabase có cặp song ngữ và tag phiên bản 1.
    const row = (id: string, content_vie: string, topic: string, duplicateGroup?: string) => ({
      id, content_vie, content_eng: 'An English question',
      question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'],
        level: 'INTERN', topics: [topic], ...(duplicateGroup ? { duplicateGroup } : {}) },
    });
    fetchMock.mockResolvedValueOnce(Response.json([
      row('duplicate', 'Index này có chi phí gì khi ghi?', 'sql.index', 'index-overhead'),
      row('other', 'Khi nào chọn transaction?', 'sql.transaction'),
      { ...row('new-index', 'Khi nào bỏ một index?', 'sql.index'),
        question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND', 'MOBILE'],
          level: 'INTERN', topics: ['sql.index', 'mobile.storage'] } },
    ])).mockResolvedValueOnce(Response.json(envelope(JSON.stringify({
      tags: [{ id: 'sql.index', purpose: 'CLARIFY' }, { id: 'sql.transaction', purpose: 'DEEPEN' }],
    }))));

    const question = await provider.generateNextQuestion({
      ...nextInput,
      transcript: [{ ...nextInput.transcript[0], stage: VmiStage.TECHNICAL,
        questionText: 'Index dùng để làm gì?', answerText: 'Index tăng tốc truy vấn.',
        bankQuestion: { id: 'previous', duplicateGroup: 'index-overhead', taxonomyVersion: 1 } }],
    });
    expect(question).toEqual({
      stage: VmiStage.TECHNICAL, questionText: 'Khi nào bỏ một index?', cvBased: false,
      bankQuestion: { id: 'new-index', taxonomyVersion: 1 },
    });
    const [bankUrl] = fetchMock.mock.calls[0];
    expect(new URL(String(bankUrl)).searchParams.get('question_tag')).toContain('BACKEND');
    const prompt = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    const input = JSON.parse(prompt.contents[0].parts[0].text);
    expect(input).toMatchObject({ answer: 'Index tăng tốc truy vấn.', question: 'Index dùng để làm gì?' });
    expect(JSON.stringify(input)).not.toContain('Saved context');
    expect(input.topics).not.toHaveProperty('mobile.storage');
  });

  // Tag không thuộc danh mục và lỗi Gemini vẫn để phiên hỏi câu hợp lệ từ ngân hàng.
  it.each(['bad-tag', 'timeout'])('uses the tagged bank fallback for %s', async (failure) => {
    process.env.VMI_TAGGED_QUESTION_BANK_ENABLED = 'true';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    fetchMock.mockResolvedValueOnce(Response.json([{
      id: 'bank', content_vie: 'Khi nào dùng transaction?', content_eng: 'When should you use a transaction?',
      question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'], level: 'ANY', topics: ['sql.transaction'] },
    }])).mockResolvedValueOnce(failure === 'timeout' ? new Response(null, { status: 504 })
      : Response.json(envelope(JSON.stringify({ tags: [{ id: 'invented', purpose: 'DEEPEN' }] }))));
    await expect(provider.generateNextQuestion(nextInput)).resolves.toMatchObject({
      questionText: 'Khi nào dùng transaction?', bankQuestion: { id: 'bank' },
    });
  });

  // Khi Gemini chậm, nội dung đã xác nhận vẫn chọn đúng chủ đề thay vì lấy hàng đầu tiên.
  it('matches Vietnamese technical tags locally and skips Gemini during its cooldown', async () => {
    process.env.VMI_TAGGED_QUESTION_BANK_ENABLED = 'true';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    const rows = [
      ['transaction', 'Transaction giúp gì?', 'sql.transaction'],
      ['index', 'Index ảnh hưởng chi phí ghi như thế nào?', 'sql.index'],
    ].map(([id, content_vie, topic]) => ({
      id, content_vie, content_eng: 'A technical question',
      question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'], level: 'INTERN', topics: [topic] },
    }));
    fetchMock.mockResolvedValueOnce(Response.json(rows))
      .mockResolvedValueOnce(new Response(null, { status: 504 }));
    const evidence = {
      ...nextInput,
      transcript: [{ ...nextInput.transcript[0], questionText: 'Bạn làm gì trong dự án?',
        answerText: 'Em thêm chỉ mục PostgreSQL cho bảng có nhiều lượt đọc.' }],
    };
    for (let turn = 0; turn < 2; turn += 1) {
      expect(await provider.generateNextQuestion(evidence)).toMatchObject({
        bankQuestion: { id: 'index' },
      });
    }
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('googleapis.com'))).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // Chế độ local dùng riêng từ khóa và bỏ dòng bị giữ lại khỏi ngân hàng phục vụ phỏng vấn.
  it('uses English tags without a Gemini request in local mode', async () => {
    process.env.VMI_TAGGED_QUESTION_BANK_ENABLED = 'true';
    process.env.VMI_QUESTION_TAG_MODE = 'local';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    fetchMock.mockResolvedValueOnce(Response.json([
      { id: 'held', content_vie: 'Transaction bị giữ?', content_eng: 'A held transaction question?',
        question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'], level: 'INTERN',
          topics: ['sql.transaction'], eligibleForInterview: false } },
      { id: 'valid', content_vie: 'Khi nào dùng transaction?', content_eng: 'When would you use a transaction?',
        question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'], level: 'ANY',
          topics: ['sql.transaction'] } },
    ]));
    const result = await provider.generateNextQuestion({
      ...nextInput, language: VmiLanguage.EN,
      transcript: [{ ...nextInput.transcript[0], answerText: 'I use a transaction for atomic writes.' }],
    });
    expect(result.bankQuestion?.id).toBe('valid');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Khi hết câu gắn tag, dùng câu cùng giai đoạn trong kế hoạch và bỏ câu đã hỏi.
  it('uses an unused planned question when the tagged bank has no eligible rows', async () => {
    process.env.VMI_TAGGED_QUESTION_BANK_ENABLED = 'true';
    process.env.SUPABASE_URL = 'https://questions.example.test';
    process.env.SUPABASE_SECRET_KEY = 'test-bank-key';
    fetchMock.mockResolvedValueOnce(Response.json([{
      id: 'bank', content_vie: 'Không đúng trình độ', content_eng: 'Wrong level',
      question_tag: { version: 1, kind: 'TECHNICAL', positions: ['BACKEND'], level: 'FRESHER', topics: ['sql.index'] },
    }]));
    const result = await provider.generateNextQuestion({
      ...nextInput,
      transcript: [{ ...nextInput.transcript[0], questionText: nextInput.questionPlan[1].questionText }],
    });
    expect(result).toEqual(nextInput.questionPlan[2]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    { stage: 'CLOSING', questionText: 'Wrong phase', cvBased: false },
    { stage: 'TECHNICAL', questionText: ' ', cvBased: false },
    { stage: 'TECHNICAL', questionText: 'Question' },
    { stage: 'TECHNICAL', questionText: 'Question', cvBased: false, extra: true },
  ])('rejects an invalid next question %#', async value => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(value))));
    await expect(provider.generateNextQuestion(nextInput)).rejects.toMatchObject({ status: 502 });
  });
  it('enforces required CV grounding', async () => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify({ stage: 'TECHNICAL', questionText: 'Question', cvBased: false }))));
    await expect(provider.generateNextQuestion({ ...nextInput, cvSnapshot: { id: 'cv', summary: 'CV' }, requireCvBased: true })).rejects.toMatchObject({ status: 502 });
  });
  it.each([[400,502],[429,503],[503,503],[504,504]])('maps HTTP %i cleanly', async (upstream, status) => {
    fetchMock.mockResolvedValue(new Response('fake-key private-answer', { status: upstream }));
    try { await provider.generateNextQuestion({ ...nextInput, questionPlan: [] }); throw new Error('Expected rejection'); }
    catch (e) { expect(e).toMatchObject({ status }); expect(JSON.stringify(e)).not.toContain('private-answer'); expect(JSON.stringify(e)).not.toContain('fake-key'); }
  });
  it('handles malformed JSON and network failure', async () => {
    fetchMock.mockResolvedValue(Response.json(envelope('invalid JSON')));
    await expect(provider.generateNextQuestion(nextInput)).rejects.toMatchObject({ status: 502 });
    fetchMock.mockRejectedValue(new Error('private-answer'));
    await expect(provider.generateNextQuestion({ ...nextInput, questionPlan: [] })).rejects.toMatchObject({ status: 503 });
  });
  it('honors configured timeout', async () => {
    fetchMock.mockImplementation((_url, options) => new Promise((_r, reject) => {
      options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), { once: true });
    }));
    await expect(provider.generateNextQuestion({ ...nextInput, questionPlan: [] })).rejects.toMatchObject({ status: 504 });
  });
});


describe('GeminiAiProvider.evaluateInterview', () => {
  const assessment = { technical: 80, problemSolving: 70, communication: 60,
    strengths: ['Strength'], knowledgeGaps: ['Gap'], suggestedAnswers: ['Better answer'], reviewTopics: ['Topic'] };
  const evalInput = { ...input, context: 'Saved context', questionPlan: plan().questionPlan as import('../types/vmi.types').VmiPlannedQuestion[],
    transcript: [{ questionId: 'q1', questionText: 'Opening', stage: VmiStage.OPENING, answerText: 'Full transcript' }] };
  let provider: GeminiAiProvider; let fetchMock: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, GEMINI_API_KEY: 'fake-key', GEMINI_MODEL: 'test-model', GEMINI_TIMEOUT_MS: '20' });
    fetchMock = jest.spyOn(globalThis, 'fetch'); provider = new GeminiAiProvider();
  });
  afterEach(() => jest.restoreAllMocks());
  it.each([VmiLanguage.VI, VmiLanguage.EN])('evaluates all transcript with localized feedback (%s)', async language => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(assessment))));
    await expect(provider.evaluateInterview({ ...evalInput, language })).resolves.toEqual(assessment);
    const sent = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(sent.contents[0].parts[0].text).toContain('Full transcript');
    expect(sent.systemInstruction.parts[0].text).toContain(language === 'vi' ? 'Vietnamese' : 'English');
    expect(sent.systemInstruction.parts[0].text).toContain('0-100');
  });
  it.each([
    [VmiLanguage.VI, false], [VmiLanguage.EN, false],
    [VmiLanguage.VI, true], [VmiLanguage.EN, true],
  ] as const)('requires evidence-based scoring and conditional CV feedback (%s, CV=%s)', async (language, withCv) => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(assessment))));
    await expect(provider.evaluateInterview({
      ...evalInput, language,
      ...(withCv ? { cvSnapshot: { id: 'cv-test', summary: 'A sample backend project' } } : {}),
    })).resolves.toEqual(assessment);

    const sent = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    const prompt: string = sent.systemInstruction.parts[0].text;
    expect(prompt).toContain(language === VmiLanguage.VI ? 'Vietnamese (vi)' : 'English (en)');
    expect(prompt).toContain('only from evidence in the transcript');
    expect(prompt).toContain('below 50');
    expect(prompt).toContain('insufficient evidence');
    expect(prompt).toContain('knowledgeGaps');
    expect(prompt).toContain('recommendation guidance');
    expect(prompt).toContain('OPENING-only');
    expect(prompt).toContain('Short, vague or technically incorrect answers must not receive high scores');
    expect(prompt).toContain('high scores require concrete');
    if (withCv) {
      expect(prompt).toContain('A non-empty CV summary is supplied');
      expect(prompt).not.toContain('Do not mention CV');
    } else {
      expect(prompt).toContain('Do not mention CV');
      expect(prompt).toContain('projects in a CV');
      expect(prompt).toContain('profile or resume');
    }

    const schema = sent.generationConfig.responseFormat.text.schema;
    expect(schema.additionalProperties).toBe(false);
    // Schema đánh giá hỗ trợ thêm trường recommendation cá nhân hóa do AI sinh theo PA03.
    expect(Object.keys(schema.properties).sort()).toEqual([
      'communication', 'knowledgeGaps', 'problemSolving', 'recommendation',
      'reviewTopics', 'strengths', 'suggestedAnswers', 'technical',
    ]);
    expect(schema.required).toEqual([
      'technical', 'problemSolving', 'communication', 'strengths',
      'knowledgeGaps', 'suggestedAnswers', 'reviewTopics',
    ]);
  });
  // Kiểm tra giữ lại khuyến nghị cá nhân hóa khi Gemini trả về recommendation hợp lệ.
  it('accepts personalized recommendation returned by Gemini', async () => {
    const withRec = { ...assessment, recommendation: 'Focus on SQL indexing and query plans.' };
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(withRec))));
    await expect(provider.evaluateInterview(evalInput)).resolves.toEqual(withRec);
  });
  it.each(['', '   '])('treats an empty CV summary as unavailable for feedback (%#)', async summary => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(assessment))));
    await provider.evaluateInterview({ ...evalInput, cvSnapshot: { id: 'cv-test', summary } });
    const sent = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(sent.systemInstruction.parts[0].text).toContain('Do not mention CV');
    expect(sent.systemInstruction.parts[0].text).not.toContain('A non-empty CV summary is supplied');
  });
  it.each([
    { ...assessment, technical: -1 }, { ...assessment, communication: 101 },
    { ...assessment, problemSolving: '70' }, { ...assessment, technical: null },
    { ...assessment, strengths: 'text' }, { ...assessment, knowledgeGaps: [1] },
    { ...assessment, suggestedAnswers: [' '] }, { ...assessment, reviewTopics: null },
    { ...assessment, overallScore: 100 }, {}, null,
  ])('rejects invalid evaluation schema %#', async value => {
    fetchMock.mockResolvedValue(Response.json(envelope(JSON.stringify(value))));
    await expect(provider.evaluateInterview(evalInput)).rejects.toMatchObject({ status: 502 });
  });
  it.each([[400,502],[429,503],[500,502],[503,503],[504,504]])('maps HTTP %i safely', async (upstream,status) => {
    fetchMock.mockResolvedValue(new Response('fake-key private-transcript', { status: upstream }));
    try { await provider.evaluateInterview(evalInput); throw new Error('Expected failure'); }
    catch(e) { expect(e).toMatchObject({ status }); expect(JSON.stringify(e)).not.toContain('fake-key'); expect(JSON.stringify(e)).not.toContain('private-transcript'); }
  });
  it('rejects malformed JSON, network errors and timeout', async () => {
    fetchMock.mockResolvedValue(Response.json(envelope('bad JSON')));
    await expect(provider.evaluateInterview(evalInput)).rejects.toMatchObject({ status: 502 });
    fetchMock.mockRejectedValue(new Error('private-transcript'));
    await expect(provider.evaluateInterview(evalInput)).rejects.toMatchObject({ status: 503 });
    fetchMock.mockImplementation((_url,options) => new Promise((_r,reject) => { options!.signal!.addEventListener('abort',() => reject(options!.signal!.reason),{once:true}); }));
    await expect(provider.evaluateInterview(evalInput)).rejects.toMatchObject({ status: 504 });
  });
});
