import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTransitionBridge, listAllTransitionBridges, VMI_TRANSITION_BRIDGES } from './transition-bridges';
import type { BridgeAudioStore } from '../interfaces/bridge-audio-store.interface';
import { EmptyCvProvider } from '../providers/empty-cv.provider';
import { GeminiAiProvider } from '../providers/gemini-ai.provider';
import { InMemoryVmiSessionRepository } from '../repositories/in-memory-vmi-session.repository';
import { VmiService } from '../vmi.service';
import type { AiProvider } from '../interfaces/ai-provider.interface';
import type { TtsProvider } from '../interfaces/tts-provider.interface';
import { VmiLanguage, VmiLevel, VmiPosition, VmiStage } from '../types/vmi.types';

// Kiểm thử danh mục câu đệm chuyển tiếp Giai đoạn 1 và cơ chế cache WAV + câu nối ngữ cảnh Giai đoạn 2.
describe('VMI transition bridges (Phase 1) & contextual lead-in (Phase 2)', () => {
  const originalBridgeDir = process.env.VMI_BRIDGE_CACHE_DIR;
  let bridgeCacheDir: string;

  beforeEach(async () => {
    bridgeCacheDir = await mkdtemp(join(tmpdir(), 'vmi-bridge-cache-'));
    process.env.VMI_BRIDGE_CACHE_DIR = bridgeCacheDir;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (originalBridgeDir === undefined) delete process.env.VMI_BRIDGE_CACHE_DIR;
    else process.env.VMI_BRIDGE_CACHE_DIR = originalBridgeDir;
    await rm(bridgeCacheDir, { recursive: true, force: true });
  });

  it('cung cấp đủ 8 nhóm (80 câu đệm chuyển tiếp) cho cả tiếng Việt và tiếng Anh từ mở đầu tới kết thúc', () => {
    expect(listAllTransitionBridges()).toHaveLength(80);
    for (const language of [VmiLanguage.VI, VmiLanguage.EN]) {
      const list = VMI_TRANSITION_BRIDGES[language];
      expect(list).toHaveLength(40);
      const groups = new Set(list.map(item => item.group));
      expect(groups).toEqual(
        new Set([
          'SESSION_WELCOME',
          'OPENING_TO_TECH',
          'TECH_NEXT',
          'LONG_ANSWER_ACK',
          'SHORT_ANSWER_ACK',
          'TO_CLOSING',
          'FINAL_WRAPUP',
          'EARLY_FINISH_WRAPUP',
        ]),
      );
    }
    expect(findTransitionBridge('vi', 'welcome_1')).toMatchObject({
      language: VmiLanguage.VI,
      bridge: { id: 'welcome_1', group: 'SESSION_WELCOME' },
    });
    expect(findTransitionBridge('en', 'early_1')).toMatchObject({
      language: VmiLanguage.EN,
      bridge: { id: 'early_1', group: 'EARLY_FINISH_WRAPUP' },
    });
    expect(findTransitionBridge('vi', 'long_2')).toMatchObject({
      language: VmiLanguage.VI,
      bridge: { id: 'long_2', group: 'LONG_ANSWER_ACK' },
    });
    expect(findTransitionBridge('fr', 'tech_1')).toBeNull();
    expect(findTransitionBridge('vi', 'nonexistent')).toBeNull();
  });

  it('ưu tiên đọc WAV câu đệm đã lưu sẵn từ DB/Storage mà không cần gọi lại VieNeu TTS', async () => {
    const dbWav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(128, 7)]);
    const bridgeStore: jest.Mocked<BridgeAudioStore> = {
      getBridgeWav: jest.fn().mockResolvedValue(dbWav),
    };
    const ai: jest.Mocked<AiProvider> = {
      refineTranscript: jest.fn(),
      initInterviewContext: jest.fn(),
      generateNextQuestion: jest.fn(),
      evaluateInterview: jest.fn(),
    };

    // Không truyền TTS provider -> vẫn trả WAV thành công từ DB/Storage và lưu đệm vào RAM.
    const service = new VmiService(
      new InMemoryVmiSessionRepository(),
      ai,
      new EmptyCvProvider(),
      undefined,
      undefined,
      undefined,
      bridgeStore,
    );
    const first = await service.synthesizeBridge('vi', 'welcome_1');
    const second = await service.synthesizeBridge('vi', 'welcome_1');
    expect(first.equals(dbWav)).toBe(true);
    expect(second.equals(dbWav)).toBe(true);
    expect(bridgeStore.getBridgeWav).toHaveBeenCalledTimes(1);
    expect(bridgeStore.getBridgeWav).toHaveBeenCalledWith(VmiLanguage.VI, 'welcome_1');
  });

  it('tổng hợp câu đệm 1 lần duy nhất rồi phục vụ từ cache RAM và cache đĩa, trả 404 nếu mã không hợp lệ', async () => {
    const fakeWav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(64, 1)]);
    const tts: jest.Mocked<TtsProvider> = {
      synthesize: jest.fn().mockResolvedValue(fakeWav),
    };
    const ai: jest.Mocked<AiProvider> = {
      refineTranscript: jest.fn(),
      initInterviewContext: jest.fn(),
      generateNextQuestion: jest.fn(),
      evaluateInterview: jest.fn(),
    };

    const serviceA = new VmiService(new InMemoryVmiSessionRepository(), ai, new EmptyCvProvider(), tts);
    const first = await serviceA.synthesizeBridge('vi', 'opening_1');
    const second = await serviceA.synthesizeBridge('vi', 'opening_1');
    expect(first.equals(fakeWav)).toBe(true);
    expect(second.equals(fakeWav)).toBe(true);
    expect(tts.synthesize).toHaveBeenCalledTimes(1);

    // Khởi tạo instance service mới cùng thư mục cache đĩa -> phải đọc trực tiếp từ đĩa, không gọi lại TTS.
    const serviceB = new VmiService(new InMemoryVmiSessionRepository(), ai, new EmptyCvProvider(), tts);
    const fromDisk = await serviceB.synthesizeBridge('vi', 'opening_1');
    expect(fromDisk.equals(fakeWav)).toBe(true);
    expect(tts.synthesize).toHaveBeenCalledTimes(1);

    await expect(serviceA.synthesizeBridge('vi', 'unknown_id')).rejects.toMatchObject({ status: 404 });
    await expect(serviceA.synthesizeBridge('jp', 'opening_1')).rejects.toMatchObject({ status: 404 });
  });

  it('ghép leadInText ngay trước questionText khi gọi TTS nhưng giữ nguyên questionText tách bạch trong transcript', async () => {
    const fakeWav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(64, 2)]);
    const tts: jest.Mocked<TtsProvider> = {
      synthesize: jest.fn().mockResolvedValue(fakeWav),
    };
    const opening = { stage: VmiStage.OPENING, questionText: 'Bạn hãy giới thiệu bản thân.', cvBased: false };
    const nextWithLeadIn = {
      stage: VmiStage.TECHNICAL,
      leadInText: 'Mình thấy bạn có dùng Redis để cache.',
      questionText: 'Bạn xử lý cache invalidation như thế nào khi dữ liệu thay đổi?',
      cvBased: false,
    };
    const ai: jest.Mocked<AiProvider> = {
      refineTranscript: jest.fn(),
      initInterviewContext: jest.fn().mockResolvedValue({
        context: 'Backend intern',
        openingQuestion: opening,
        questionPlan: [
          opening,
          { stage: VmiStage.TECHNICAL, questionText: 'T1', cvBased: false },
          { stage: VmiStage.TECHNICAL, questionText: 'T2', cvBased: false },
          { stage: VmiStage.TECHNICAL, questionText: 'T3', cvBased: false },
          { stage: VmiStage.CLOSING, questionText: 'Close', cvBased: false },
        ],
      }),
      generateNextQuestion: jest.fn().mockResolvedValue(nextWithLeadIn),
      evaluateInterview: jest.fn(),
    };

    const service = new VmiService(new InMemoryVmiSessionRepository(), ai, new EmptyCvProvider(), tts);
    const created = await service.createSession('owner', {
      position: VmiPosition.BACKEND,
      level: VmiLevel.INTERN,
      language: VmiLanguage.VI,
      targetQuestionCount: 5,
    });
    const started = await service.startSession('owner', created.id, { deviceReady: true });
    const submitted = await service.submitAnswer('owner', created.id, {
      questionId: started.question.questionId,
      answerText: 'Em dùng Redis và PostgreSQL trong đồ án.',
    });

    expect(submitted.question).toMatchObject({
      leadInText: 'Mình thấy bạn có dùng Redis để cache.',
      questionText: 'Bạn xử lý cache invalidation như thế nào khi dữ liệu thay đổi?',
    });

    await service.synthesizeQuestion('owner', created.id, submitted.question!.questionId);
    expect(tts.synthesize).toHaveBeenCalledWith(
      'Mình thấy bạn có dùng Redis để cache. Bạn xử lý cache invalidation như thế nào khi dữ liệu thay đổi?',
      VmiLanguage.VI,
    );

    const details = await service.getSessionDetails('owner', created.id);
    expect(details.transcript[1]).toMatchObject({
      leadInText: 'Mình thấy bạn có dùng Redis để cache.',
      questionText: 'Bạn xử lý cache invalidation như thế nào khi dữ liệu thay đổi?',
    });
  });

  it('GeminiAiProvider.generateNextQuestion đọc được leadInText tùy chọn và vẫn tương thích khi AI không trả trường này', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-unit-test-key',
      GEMINI_MODEL: 'test-gemini-model',
      GEMINI_TIMEOUT_MS: '15000',
    });
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const provider = new GeminiAiProvider();

    const baseArgs = {
      position: VmiPosition.BACKEND,
      level: VmiLevel.INTERN,
      language: VmiLanguage.VI,
      context: 'Backend interview',
      questionPlan: [
        { stage: VmiStage.OPENING, questionText: 'Intro', cvBased: false },
        { stage: VmiStage.TECHNICAL, questionText: 'Tech 1', cvBased: false },
      ],
      transcript: [
        {
          questionId: 'q1',
          stage: VmiStage.OPENING,
          questionText: 'Intro',
          askedAt: new Date(1000),
          answerText: 'Em đang làm đồ án NestJS với PostgreSQL.',
          answeredAt: new Date(2000),
          elapsedSeconds: 1,
          timedOut: false,
        },
      ],
      nextQuestionIndex: 1,
      stage: VmiStage.TECHNICAL,
      requireCvBased: false,
    };

    // Trường hợp 1: Gemini trả kèm leadInText ngữ cảnh.
    fetchMock.mockResolvedValueOnce(
      Response.json({
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              text: JSON.stringify({
                stage: 'TECHNICAL',
                leadInText: 'Mình thấy bạn dùng PostgreSQL khá nhiều.',
                questionText: 'Bạn tối ưu truy vấn chậm trong PostgreSQL bằng cách nào?',
                cvBased: false,
              }),
            }],
          },
          finishReason: 'STOP',
        }],
      }),
    );
    const withLeadIn = await provider.generateNextQuestion(baseArgs);
    expect(withLeadIn).toEqual({
      stage: VmiStage.TECHNICAL,
      leadInText: 'Mình thấy bạn dùng PostgreSQL khá nhiều.',
      questionText: 'Bạn tối ưu truy vấn chậm trong PostgreSQL bằng cách nào?',
      cvBased: false,
    });

    // Trường hợp 2: Gemini bỏ qua leadInText (tương thích ngược).
    fetchMock.mockResolvedValueOnce(
      Response.json({
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              text: JSON.stringify({
                stage: 'TECHNICAL',
                questionText: 'Bạn giải thích cơ chế transaction trong SQL?',
                cvBased: false,
              }),
            }],
          },
          finishReason: 'STOP',
        }],
      }),
    );
    const withoutLeadIn = await provider.generateNextQuestion(baseArgs);
    expect(withoutLeadIn).toEqual({
      stage: VmiStage.TECHNICAL,
      questionText: 'Bạn giải thích cơ chế transaction trong SQL?',
      cvBased: false,
    });
  });
});
