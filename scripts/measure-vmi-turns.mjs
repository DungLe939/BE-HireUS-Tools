import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { parseArgs } from 'node:util';

const formats = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.webm': 'audio/webm' };
const confirmed = {
  vi: 'Trong giao diện của em, em dùng CSS Grid và Flexbox cho bố cục responsive.',
  en: 'I use CSS Grid and Flexbox to implement a responsive layout in the browser.',
};

// Lấy độ dài và dấu vân tay để lần đo sau biết chính xác dữ liệu đầu vào.
async function readClip(path) {
  const mime = formats[extname(path).toLowerCase()];
  if (!mime) throw new Error('Đuôi file audio không hỗ trợ: ' + basename(path));
  const seconds = Number(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path,
  ], { encoding: 'utf8', timeout: 10000 }).trim());
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Không đọc được thời lượng audio.');
  const bytes = await readFile(path);
  return { name: basename(path), mime, seconds, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

// Giới hạn runner trên loopback vì phiên testbed hiện dùng danh tính tạm.
function localBase(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password) throw new Error('Chỉ định URL HTTP loopback cho phép đo.');
  return url.origin;
}

// Chỉ lấy mã lỗi từ API, không ghi câu hỏi hay nội dung bản chép vào báo cáo.
async function request(base, path, { method = 'GET', json, form } = {}) {
  const response = await fetch(base + '/vmi' + path, {
    method, headers: json ? { 'Content-Type': 'application/json' } : undefined,
    body: json ? JSON.stringify(json) : form, redirect: 'error', signal: AbortSignal.timeout(95000),
  });
  if (response.ok) return response;
  const error = await response.json().catch(() => ({}));
  throw Object.assign(new Error('HTTP ' + response.status), {
    httpStatus: response.status,
    code: typeof error.code === 'string' ? error.code : undefined,
  });
}

// Xác nhận toàn bộ WAV nhận được giải mã được. Chạy riêng với mốc HTTP để không cộng thời gian mở tiến trình.
function verifyAudio(bytes) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-xerror', '-f', 'wav', '-i', 'pipe:0', '-f', 'null', '-',
  ], { input: bytes, stdio: ['pipe', 'ignore', 'pipe'], timeout: 10000 });
}

// Mỗi lần tạo phiên mới, đo hai khoảng chờ độc lập và luôn đóng phiên thử.
async function measure(base, mode, language, clip, index, sttOnly = false) {
  const result = { mode, language, repetition: index, clip: clip.name, seconds: clip.seconds };
  let path;
  let phase = 'setup';
  try {
    const session = await (await request(base, '/sessions', {
      method: 'POST', json: { position: 'FRONTEND', level: 'INTERN', language, targetQuestionCount: 5 },
    })).json();
    path = '/sessions/' + session.id;
    const opened = await (await request(base, path + '/start', {
      method: 'POST', json: { deviceReady: true },
    })).json();
    if (opened.question?.stage !== 'OPENING') throw new Error('Không xác nhận được câu mở đầu.');

    phase = 'stt';
    const form = new FormData();
    form.append('audio', new Blob([clip.bytes], { type: clip.mime }), clip.name);
    const sttStarted = performance.now();
    const draft = await (await request(base, path + '/transcribe', { method: 'POST', form })).json();
    result.sttMs = Math.round(performance.now() - sttStarted);
    if (typeof draft.text !== 'string' || !draft.text.trim() || draft.language !== language) {
      throw new Error('Bản chép rỗng hoặc sai ngôn ngữ.');
    }

    if (!sttOnly) {
      phase = 'next';
      // Chỉ gửi câu trả lời thử do runner chuẩn bị. Nội dung thu âm không được gửi tới dịch vụ AI.
      const began = performance.now();
      const next = await (await request(base, path + '/answers', {
        method: 'POST', json: { questionId: opened.question.questionId, answerText: confirmed[language] },
      })).json();
      result.questionMs = Math.round(performance.now() - began);
      if (next.question?.stage !== 'TECHNICAL' || next.question.questionText === opened.question.questionText) {
        throw new Error('Không xác nhận được câu kỹ thuật mới.');
      }
      phase = 'audio';
      const audio = await request(base, path + '/questions/' + next.question.questionId + '/audio');
      const bytes = Buffer.from(await audio.arrayBuffer());
      result.answerToAudioMs = Math.round(performance.now() - began);
      result.ttsMs = result.answerToAudioMs - result.questionMs;
      if (!audio.headers.get('content-type')?.includes('audio/wav') || !bytes.length) throw new Error('Không nhận được WAV.');
      const decodeStarted = performance.now();
      verifyAudio(bytes);
      result.verifyWavMs = Math.round(performance.now() - decodeStarted);
    }
  } catch (error) {
    result.failure = { phase, status: error.httpStatus, code: error.code ?? error.name };
  } finally {
    if (path) {
      try {
        await (await request(base, path + '/finish', { method: 'POST' })).arrayBuffer();
      } catch (error) {
        result.finishFailure = { status: error.httpStatus, code: error.code ?? error.name };
      }
    }
  }
  return result;
}

// Tính percentile theo hạng gần nhất và đếm cả lượt không đạt mốc 10 giây.
function statistics(rows, metric) {
  // Chỉ tính số đo đã hoàn thành và xác nhận đúng ở từng mốc.
  const requiredPhase = { sttMs: 'stt', questionMs: 'next', ttsMs: 'audio', answerToAudioMs: 'audio' };
  const samples = rows.filter(row => row.failure?.phase !== requiredPhase[metric])
    .map(row => row[metric]).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    measurements: samples.length,
    p50Ms: samples.length ? samples[Math.ceil(samples.length * .5) - 1] : null,
    p95Ms: samples.length ? samples[Math.ceil(samples.length * .95) - 1] : null,
    over10Seconds: samples.filter(ms => ms > 10000).length,
  };
}

// Lưu thông số và kết quả của từng lượt, kể cả thất bại. Không ghi đè báo cáo cũ.
async function main() {
  const { values } = parseArgs({ options: {
    auto: { type: 'string' }, local: { type: 'string' },
    vi: { type: 'string' }, en: { type: 'string' }, long: { type: 'string', multiple: true },
    'long-only': { type: 'boolean', default: false },
    repetitions: { type: 'string', default: '3' }, out: { type: 'string' },
  } });
  const repetitions = Number(values.repetitions);
  const longOnly = values['long-only'];
  if (!values.out || (!values.auto && !values.local) ||
      (longOnly ? !values.long?.length : !values.vi || !values.en) ||
      !Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10) {
    throw new Error('Cần URL --auto/--local và --out <JSON mới>. Dùng --vi/--en hoặc --long-only --long <audio>.');
  }
  const modes = Object.fromEntries(['auto', 'local'].filter(mode => values[mode])
    .map(mode => [mode, localBase(values[mode])]));
  const clips = longOnly ? {} : { vi: await readClip(values.vi), en: await readClip(values.en) };
  const longClips = await Promise.all((values.long ?? []).map(readClip));
  const rounds = [];
  const record = async (mode, language, clip, index, sttOnly = false) => {
    const row = await measure(modes[mode], mode, language, clip, index, sttOnly);
    rounds.push(row);
    console.log(JSON.stringify(row));
  };

  // Xen kẽ chế độ để giảm ảnh hưởng từ thứ tự đo và tải dịch vụ biến động.
  for (let index = 1; index <= repetitions; index++) {
    for (const [language, clip] of Object.entries(clips)) {
      for (const mode of Object.keys(modes)) await record(mode, language, clip, index);
    }
  }
  const longMode = modes.local ? 'local' : 'auto';
  for (const clip of longClips) await record(longMode, 'vi', clip, 1, true);
  const grouped = Object.groupBy(rounds, row => [row.mode, row.language, row.clip].join('/'));
  const summary = Object.fromEntries(Object.entries(grouped).map(([key, rows]) => [key, {
    attempts: rows.length, failures: rows.filter(row => row.failure).length,
    ...Object.fromEntries(['sttMs', 'questionMs', 'ttsMs', 'answerToAudioMs']
      .map(metric => [metric, statistics(rows, metric)])),
  }]));
  const evidence = Object.fromEntries([...Object.entries(clips), ...longClips.map(clip => [clip.name, clip])]
    .map(([label, { name, seconds, sha256 }]) => [label, { name, seconds, sha256 }]));
  await writeFile(values.out, JSON.stringify({ node: process.version, modes, repetitions, clips: evidence, rounds, summary }, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
