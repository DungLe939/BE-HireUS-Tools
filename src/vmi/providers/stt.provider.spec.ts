import { WhisperSttProvider } from './whisper-stt.provider';
import { VmiLanguage } from '../types/vmi.types';

describe('WhisperSttProvider (mock HTTP)', () => {
  const environment = { ...process.env };
  const provider = new WhisperSttProvider();
  const audio = { buffer: Buffer.from('audio fixture'), mimetype: 'audio/wav', size: 13 };
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    process.env.WHISPER_STT_BASE_URL = 'http://127.0.0.1:8001';
    process.env.WHISPER_STT_TIMEOUT_MS = '30000';
    delete process.env.ELIANA_STT_BASE_URL;
    delete process.env.VMI_STT_TIMEOUT_MS;
    delete process.env.VMI_AUDIO_MAX_DURATION_MS;
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ text: 'Draft fixture', language: 'vi', durationMs: 1000 }));
  });
  afterEach(() => { process.env = { ...environment }; jest.restoreAllMocks(); });
  it.each([VmiLanguage.VI, VmiLanguage.EN])('sends multipart audio and trusted language %s', async language => {
    fetchMock.mockResolvedValue(Response.json({ text: 'Draft fixture', language, durationMs: 1000 }));
    expect(await provider.transcribe(audio, language)).toEqual({ text: 'Draft fixture', language, durationMs: 1000 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8001/transcribe');
    expect(init?.method).toBe('POST');
    const form = init!.body as FormData;
    expect(form.get('language')).toBe(language);
    expect(Buffer.from(await (form.get('audio') as Blob).arrayBuffer())).toEqual(audio.buffer);
  });
  it.each([400, 429, 500, 503, 504])('sanitizes HTTP %i', async status => {
    fetchMock.mockResolvedValue(new Response('private http://secret-internal key-fixture', { status }));
    try { await provider.transcribe(audio, VmiLanguage.VI); throw new Error('Expected failure'); }
    catch (error) {
      expect(error).toMatchObject({ response: { code: status === 504 ? 'VMI_STT_TIMEOUT' : 'VMI_STT_UNAVAILABLE' } });
      expect(JSON.stringify(error)).not.toMatch(/secret-internal|key-fixture|private/);
    }
  });
  it.each([null, {}, { text: 1, language: 'vi', durationMs: 1 }, { text: 'x', language: 'en', durationMs: 1 },
    { text: 'x', language: 'vi', durationMs: -1 }, { text: 'x', language: 'vi', durationMs: '1000' }])('rejects bad JSON %#', async body => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 502 });
  });
  it('rejects malformed JSON', async () => {
    fetchMock.mockResolvedValue(new Response('{'));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 502 });
  });
  it('rejects empty recognized text', async () => {
    fetchMock.mockResolvedValue(Response.json({ text: '  ', language: 'vi', durationMs: 1000 }));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 422, response: { code: 'VMI_STT_EMPTY_TRANSCRIPT' } });
  });
  it.each(['VMI_STT_EMPTY_TRANSCRIPT', 'VMI_STT_AUDIO_TOO_LONG'])('maps validation code %s from ASR safely', async code => {
    fetchMock.mockResolvedValue(Response.json({ detail: { code, private: 'never return' } }, { status: 422 }));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 422, response: { code } });
  });
  it('validates the decoded duration independently of the client', async () => {
    fetchMock.mockResolvedValue(Response.json({ text: 'Draft', language: 'vi', durationMs: 195001 }));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 422, response: { code: 'VMI_STT_AUDIO_TOO_LONG' } });
  });
  it('sanitizes network failure', async () => {
    fetchMock.mockRejectedValue(new Error('private audio http://internal key-fixture'));
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ response: { code: 'VMI_STT_UNAVAILABLE' } });
  });
  it('times out both fetch and JSON body read', async () => {
    process.env.WHISPER_STT_TIMEOUT_MS = '5';
    for (const bodyRead of [false, true]) {
      fetchMock.mockImplementation(async (_url, init) => {
        const pending = () => new Promise<never>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }));
        return bodyRead ? { ok: true, json: pending } as unknown as Response : pending();
      });
      await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ response: { code: 'VMI_STT_TIMEOUT' } });
    }
  });
  it.each(['', '0', '-1', '1.5', ' 1 ', 'bad', '2147483648'])('rejects invalid timeout %s', async value => {
    process.env.WHISPER_STT_TIMEOUT_MS = value;
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(['179999', '600001', 'bad'])('rejects invalid VMI_AUDIO_MAX_DURATION_MS %s with 503', async value => {
    process.env.VMI_AUDIO_MAX_DURATION_MS = value;
    await expect(provider.transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe('STT timeout compatibility', () => {
  const environment = { ...process.env };
  afterEach(() => { process.env = { ...environment }; jest.restoreAllMocks(); });
  it('defaults to sixty seconds for CPU recordings', async () => {
    delete process.env.VMI_STT_TIMEOUT_MS; delete process.env.WHISPER_STT_TIMEOUT_MS;
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ text: 'fixture', language: 'vi', durationMs: 180000 }));
    await new WhisperSttProvider().transcribe({ buffer: Buffer.from('fixture'), size: 7, mimetype: 'audio/wav' }, VmiLanguage.VI);
    expect(timeout).toHaveBeenCalledWith(60000);
  });
  it('prefers the new alias and retains the existing timeout setting', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    process.env.VMI_STT_TIMEOUT_MS = '120000'; process.env.WHISPER_STT_TIMEOUT_MS = '45000';
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ text: 'fixture', language: 'vi', durationMs: 1000 }));
    const provider = new WhisperSttProvider();
    const audio = { buffer: Buffer.from('fixture'), size: 7, mimetype: 'audio/wav' };
    await provider.transcribe(audio, VmiLanguage.VI); expect(timeout).toHaveBeenLastCalledWith(120000);
    delete process.env.VMI_STT_TIMEOUT_MS;
    await provider.transcribe(audio, VmiLanguage.VI); expect(timeout).toHaveBeenLastCalledWith(45000);
  });
  it.each(['0', '-1', 'bad', '1.5', '2147483648'])('rejects invalid preferred timeout %s without falling back', async value => {
    process.env.VMI_STT_TIMEOUT_MS = value; process.env.WHISPER_STT_TIMEOUT_MS = '45000';
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    await expect(new WhisperSttProvider().transcribe({ buffer: Buffer.from('fixture'), size: 7, mimetype: 'audio/wav' }, VmiLanguage.VI))
      .rejects.toMatchObject({ status: 503, response: { code: 'VMI_STT_UNAVAILABLE' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(['', '  '])('treats blank preferred alias as absent (%j)', async value => {
    process.env.VMI_STT_TIMEOUT_MS = value; delete process.env.WHISPER_STT_TIMEOUT_MS;
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ text: 'fixture', language: 'vi', durationMs: 195000 }));
    await new WhisperSttProvider().transcribe({ buffer: Buffer.from('fixture'), size: 7, mimetype: 'audio/wav' }, VmiLanguage.VI);
    expect(timeout).toHaveBeenCalledWith(60000);
  });
  it('returns a clean 504 with a configured real abort timer', async () => {
    process.env.VMI_STT_TIMEOUT_MS = '5';
    jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => new Promise((_r, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    }));
    await expect(new WhisperSttProvider().transcribe({ buffer: Buffer.from('fixture'), size: 7, mimetype: 'audio/wav' }, VmiLanguage.VI))
      .rejects.toMatchObject({ status: 504, response: { code: 'VMI_STT_TIMEOUT' } });
  });
});

// Kiểm thử định tuyến STT theo ngôn ngữ: tiếng Việt (vi) sang Eliana-ASR-2.0-vi, tiếng Anh (en) giữ faster-whisper.
describe('STT language routing (Eliana VI / Whisper EN)', () => {
  const environment = { ...process.env };
  const audio = { buffer: Buffer.from('audio fixture'), mimetype: 'audio/wav', size: 13 };

  beforeEach(() => {
    process.env.WHISPER_STT_BASE_URL = 'http://127.0.0.1:8001';
    process.env.ELIANA_STT_BASE_URL = 'http://127.0.0.1:8002';
    delete process.env.VMI_STT_TIMEOUT_MS;
    delete process.env.WHISPER_STT_TIMEOUT_MS;
  });

  afterEach(() => {
    process.env = { ...environment };
    jest.restoreAllMocks();
  });

  it('routes Vietnamese to ELIANA_STT_BASE_URL and keeps English on WHISPER_STT_BASE_URL', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ text: 'xin chào', language: 'vi', durationMs: 800 }))
      .mockResolvedValueOnce(Response.json({ text: 'hello world', language: 'en', durationMs: 900 }));
    const provider = new WhisperSttProvider();

    expect(await provider.transcribe(audio, VmiLanguage.VI)).toEqual({ text: 'xin chào', language: 'vi', durationMs: 800 });
    expect(await provider.transcribe(audio, VmiLanguage.EN)).toEqual({ text: 'hello world', language: 'en', durationMs: 900 });
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8002/transcribe');
    expect(fetchMock.mock.calls[1][0]).toBe('http://127.0.0.1:8001/transcribe');
  });

  it('falls back to Whisper for Vietnamese when ELIANA_STT_BASE_URL is blank', async () => {
    process.env.ELIANA_STT_BASE_URL = '   ';
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ text: 'xin chào', language: 'vi', durationMs: 800 }));
    await new WhisperSttProvider().transcribe(audio, VmiLanguage.VI);
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8001/transcribe');
  });

  it('rejects invalid ELIANA_STT_BASE_URL for Vietnamese with 503 without calling fetch', async () => {
    process.env.ELIANA_STT_BASE_URL = 'ftp://127.0.0.1:8002';
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    await expect(new WhisperSttProvider().transcribe(audio, VmiLanguage.VI)).rejects.toMatchObject({
      status: 503,
      response: { code: 'VMI_STT_UNAVAILABLE' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
