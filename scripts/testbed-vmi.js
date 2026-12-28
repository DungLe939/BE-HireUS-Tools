'use strict';

// Dùng các điều khiển của tab VMI, độc lập với hai tab thử STT và TTS.
const vmiElement = (id) => document.getElementById(id);
const vmiSetup = vmiElement('cardSetup');
const vmiRoom = vmiElement('cardInterview');
const vmiReport = vmiElement('cardReport');
const vmiCheckMic = vmiElement('btnVmiCheckMic');
const vmiStart = vmiElement('btnStartSession');
const vmiSetupStatus = vmiElement('vmiSetupStatus');
const vmiTurnStatus = vmiElement('vmiTurnStatus');
const vmiStatus = vmiElement('vmiInterviewStatus');
const vmiSpeechStatus = vmiElement('vmiSpeechStatus');
const vmiSubmit = vmiElement('btnVmiSubmitAnswer');
const vmiRetry = vmiElement('btnVmiRetryQuestion');
const vmiFinish = vmiElement('btnFinishEarly');
const vmiDraft = vmiElement('vmiTxtAnswer');
const vmiUpload = vmiElement('vmiFileUpload');
const vmiChooseFile = vmiElement('btnVmiChooseFile');
const vmiTranscribe = vmiElement('btnVmiTranscribe');
const vmiRecord = vmiElement('btnVmiRecord');
const vmiStop = vmiElement('btnVmiStopRecord');
const vmiPlayer = vmiElement('audioQuestionPlayer');
const vmiSpeak = vmiElement('btnSpeakQuestion');
const vmiPause = vmiElement('btnVmiPauseQuestion');
const vmiFileText = vmiElement('vmiFileSelectedText');
const vmiRecordLimit = 180;

// Một thao tác có quyền thay đổi lượt tại một thời điểm. TTS tải riêng để có thể trả lời bằng chữ.
let vmiMicReady = false;
let vmiSession;
let vmiQuestion;
let vmiTurn = 0;
let vmiTurnTimer;
let vmiAudio;
let vmiRecorder;
let vmiAction;
let vmiPendingQuestion = false;
let vmiSpeechRequest;
let vmiSpeechUrl;
let vmiSpeechState;
let vmiAutoPlay = false;

// Chỉ gửi dữ liệu theo hợp đồng backend và giữ mã lỗi để phục hồi đúng thao tác.
async function vmiRequest(path, options = {}) {
  const { json, audio, ...init } = options;
  const response = await fetch('/vmi' + path, {
    ...init,
    headers: json ? { 'Content-Type': 'application/json' } : undefined,
    body: json ? JSON.stringify(json) : audio,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.message || 'Yêu cầu thất bại (HTTP ' + response.status + ').');
    Object.assign(error, { status: response.status, ...body });
    throw error;
  }
  return response.json();
}

// Sử dụng ID backend trả để mọi thao tác đều thuộc phiên đang mở.
function vmiPath(suffix = '') {
  return '/sessions/' + vmiSession.id + suffix;
}

// Chỉ cập nhật nội dung khi đổi trạng thái để trình đọc màn hình không đọc lặp.
function vmiSetText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

// Đồng hồ hiển thị thời gian thực, kể cả khi trình duyệt trì hoãn bộ đếm ở nền.
function vmiShowTime(id, milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const formatted = [Math.floor(seconds / 60), seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
  vmiSetText(vmiElement(id), formatted);
}

// Dùng chung điều kiện giữa trạng thái hiển thị và các trình xử lý thao tác.
function vmiAnswerBlocked() {
  return Boolean(!vmiQuestion || vmiAction || vmiRecorder || vmiPendingQuestion);
}

// TTS và mic không phát/thu cùng lúc. Bản nháp đã nộp vẫn đọc được khi chờ câu kế.
function vmiControls() {
  const blocked = vmiAnswerBlocked();
  const playing = vmiSpeechState === 'playing';
  const audioActive = playing || vmiSpeechState === 'starting';
  vmiRecord.disabled = blocked;
  vmiRecord.textContent = vmiAudio ? 'Ghi âm lại' : 'Bắt đầu ghi âm';
  vmiStop.disabled = vmiRecorder?.state !== 'recording';
  vmiUpload.disabled = blocked;
  vmiChooseFile.disabled = blocked;
  vmiTranscribe.disabled = blocked || !vmiAudio;
  vmiSubmit.disabled = blocked || !vmiDraft.value.trim();
  vmiDraft.readOnly = blocked;
  vmiFinish.disabled = Boolean(vmiAction || vmiRecorder);
  vmiRetry.disabled = Boolean(vmiAction || !vmiPendingQuestion);
  vmiRetry.classList.toggle('hidden', !vmiPendingQuestion);
  vmiSpeak.disabled = blocked || audioActive || vmiSpeechState === 'loading';
  vmiSpeak.textContent = vmiSpeechState === 'failed' ? 'Thử tải audio lại'
    : vmiSpeechUrl && vmiPlayer.currentTime > 0 ? 'Phát lại câu hỏi' : 'Phát câu hỏi';
  vmiPause.classList.toggle('hidden', !audioActive);
  vmiPause.disabled = blocked;

  // Ưu tiên thao tác đang diễn ra trước khi thông báo người đến lượt.
  const actions = {
    'opening-mic': 'Đang mở micro…',
    'stopping-mic': 'Đang hoàn tất bản ghi…',
    transcribing: 'Đang nhận diện giọng nói…',
    advancing: 'Đang chuẩn bị câu tiếp theo…',
    finishing: 'Đang kết thúc phiên…',
    reporting: '',
  };
  const turnMessage = vmiPendingQuestion ? 'Câu trả lời đã được lưu.'
    : vmiRecorder ? 'Đang ghi âm.'
    : playing ? 'Người phỏng vấn đang nói.'
    : audioActive ? 'Đang mở audio câu hỏi…'
    : vmiDraft.value.trim() ? 'Bản nháp đang chờ bạn xác nhận và nộp.'
    : vmiAudio ? 'Bản ghi đã sẵn sàng để nhận diện.'
    : 'Đến lượt bạn. Bạn có thể ghi âm hoặc nhập câu trả lời.';
  vmiSetText(vmiTurnStatus, actions[vmiAction] ?? turnMessage);
}

// Giải thích cách phục hồi khi mất quyền, đổi thiết bị hoặc thiết bị đang bận.
function vmiMicError(error) {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    return 'Hãy cấp quyền micro cho trang rồi thử lại.';
  }
  if (error.name === 'NotFoundError') return 'Chưa tìm thấy micro. Kết nối hoặc đổi thiết bị rồi thử lại.';
  if (error.name === 'NotReadableError') return 'Không đọc được micro. Kiểm tra thiết bị hoặc ứng dụng đang dùng mic rồi thử lại.';
  return error.message;
}

// Yêu cầu thiết bị mặc định hiện tại để có thể thử lại sau khi người dùng đổi mic.
async function vmiOpenMic() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error('Trình duyệt cần hỗ trợ ghi âm trên localhost hoặc HTTPS.');
  }
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
}

// Hiển thị biên độ trong ba giây để ứng viên có thời gian thử nói. Không gửi bản ghi thử.
async function vmiCheckSignal(context, stream) {
  if (context?.state !== 'running') return false;
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  const meter = vmiElement('vmiMicMeter');
  let strongest = 0;
  source.connect(analyser);
  try {
    for (let count = 0; count < 30; count += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      strongest = Math.max(strongest, peak);
      meter.value = Math.min(1, peak * 4);
    }
    return strongest >= 0.02;
  } finally {
    source.disconnect();
    analyser.disconnect();
    meter.value = 0;
  }
}

// Kiểm tra tín hiệu riêng với quyền sử dụng mic. Nếu im lặng, người dùng có thể kiểm tra lại.
vmiCheckMic.addEventListener('click', async () => {
  if (vmiCheckMic.disabled) return;
  vmiCheckMic.disabled = true;
  vmiStart.disabled = true;
  vmiMicReady = false;
  vmiSetupStatus.textContent = 'Đang mở micro…';
  let stream;
  let context;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    // Khởi tạo trong cú bấm để trình duyệt di động cho phép Web Audio.
    try {
      if (AudioContext) {
        context = new AudioContext();
        void context.resume().catch(() => {});
      }
    } catch {
      // Vẫn kiểm tra quyền nếu Web Audio không khả dụng.
    }
    stream = await vmiOpenMic();
    vmiSetupStatus.textContent = 'Hãy nói vài từ để kiểm tra tín hiệu…';
    const hasSignal = await vmiCheckSignal(context, stream).catch(() => false);
    vmiMicReady = stream.getAudioTracks().some((track) => track.readyState === 'live');
    if (!vmiMicReady) throw new Error('Micro đã ngắt kết nối. Hãy kiểm tra lại thiết bị.');
    vmiSetupStatus.textContent = hasSignal
      ? 'Micro đã nhận tín hiệu. Bạn có thể bắt đầu.'
      : 'Đã có quyền micro, nhưng chưa nhận được tín hiệu. Hãy kiểm tra thiết bị và thử lại hoặc tiếp tục nếu micro đã sẵn sàng.';
    vmiStart.textContent = hasSignal ? 'Bắt đầu phỏng vấn' : 'Vẫn bắt đầu phỏng vấn';
    vmiCheckMic.textContent = 'Kiểm tra lại micro';
  } catch (error) {
    vmiSetupStatus.textContent = vmiMicError(error);
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    vmiCheckMic.disabled = false;
    vmiStart.disabled = !vmiMicReady;
  }
});

// Xác nhận lại quyền trước khi gửi deviceReady trong trường hợp thiết bị đã thay đổi.
vmiStart.addEventListener('click', async () => {
  if (!vmiMicReady || vmiStart.disabled) return;
  vmiStart.disabled = true;
  vmiCheckMic.disabled = true;
  vmiSetupStatus.textContent = 'Đang kiểm tra quyền micro…';
  try {
    try {
      const stream = await vmiOpenMic();
      const connected = stream.getAudioTracks().some((track) => track.readyState === 'live');
      stream.getTracks().forEach((track) => track.stop());
      if (!connected) throw new Error('Micro đã ngắt kết nối. Hãy kiểm tra lại thiết bị.');
    } catch (error) {
      vmiMicReady = false;
      throw error;
    }
    vmiSetupStatus.textContent = 'Đang chuẩn bị câu hỏi đầu tiên…';
    const options = {
      position: vmiElement('posSelect').value,
      level: vmiElement('lvlSelect').value,
      language: vmiElement('langSelect').value,
    };
    if (!vmiSession || Object.entries(options).some(([key, value]) => vmiSession[key] !== value)) {
      vmiSession = await vmiRequest('/sessions', { method: 'POST', json: options });
    }
    const started = await vmiRequest(vmiPath('/start'), {
      method: 'POST', json: { deviceReady: true },
    });
    vmiSetup.classList.add('hidden');
    vmiRoom.classList.remove('hidden');
    vmiShowQuestion(started.question, 1);
  } catch (error) {
    vmiSetupStatus.textContent = vmiMicReady ? error.message : vmiMicError(error);
    if (error.status === 404 || error.status === 409) vmiSession = undefined;
  } finally {
    vmiStart.disabled = !vmiMicReady;
    vmiCheckMic.disabled = false;
  }
});

// Đặt lại dữ liệu của lượt trước khi hiển thị câu thật do backend cung cấp.
function vmiShowQuestion(question, index) {
  vmiReleaseSpeech();
  vmiQuestion = question;
  vmiTurn = index;
  vmiPendingQuestion = false;
  vmiAction = undefined;
  vmiAudio = undefined;
  vmiDraft.value = '';
  vmiUpload.value = '';
  vmiFileText.textContent = '';
  vmiStatus.textContent = '';
  vmiElement('lblTurnInfo').textContent = 'Câu ' + index + ' / ' + vmiSession.targetQuestionCount;
  vmiElement('lblQuestionStage').textContent = question.stage;
  const title = vmiElement('lblQuestionText');
  title.textContent = question.questionText;
  title.setAttribute('lang', vmiSession.language);
  vmiDraft.setAttribute('lang', vmiSession.language);
  title.focus();

  // Dùng mốc từ backend nếu có để khớp cách tính thời gian của phiên.
  clearInterval(vmiTurnTimer);
  const startedAt = Date.parse(question.askedAt) || Date.now();
  const update = () => vmiShowTime('vmiTurnTimer', Date.now() - startedAt);
  update();
  vmiTurnTimer = setInterval(update, 1000);
  void vmiLoadSpeech(true);
}

// Dừng tự phát ngay khi người dùng chuyển sang thao tác khác.
function vmiSilenceSpeech() {
  vmiAutoPlay = false;
  if (vmiSpeechState === 'playing' || vmiSpeechState === 'starting') vmiSetSpeech('ready');
  vmiPlayer.pause();
}

// Hủy yêu cầu và thu hồi URL khi đổi câu hoặc rời phòng.
function vmiReleaseSpeech() {
  vmiSpeechRequest?.abort();
  vmiSpeechRequest = undefined;
  vmiSilenceSpeech();
  if (vmiSpeechUrl) URL.revokeObjectURL(vmiSpeechUrl);
  vmiSpeechUrl = undefined;
  vmiPlayer.removeAttribute('src');
  vmiPlayer.load();
}

// Hiển thị thông báo TTS riêng để lỗi âm thanh không che mất trạng thái của câu trả lời.
function vmiSetSpeech(state, message = '') {
  vmiSpeechState = state;
  vmiSpeechStatus.textContent = message;
  vmiControls();
}

// Tải ngay cho câu mới, giữ audio để phát lại và chỉ tự phát khi không có thao tác khác.
async function vmiLoadSpeech(autoPlay) {
  const question = vmiQuestion;
  const request = new AbortController();
  vmiSpeechRequest = request;
  vmiAutoPlay = autoPlay;
  vmiSetSpeech('loading', 'Đang chuẩn bị audio. Câu dài có thể mất thêm thời gian.');
  try {
    let response = await fetch('/vmi' + vmiPath('/questions/' + question.questionId + '/audio'), { signal: request.signal });
    if (!response.ok) {
      const params = new URLSearchParams({ text: question.questionText, lang: vmiSession.language });
      response = await fetch('/tts-synthesize?' + params, { signal: request.signal });
    }
    if (!response.ok) throw new Error('Không tải được audio câu hỏi.');
    const audio = await response.blob();
    if (request !== vmiSpeechRequest) return;
    if (!audio.size) throw new Error('Audio câu hỏi trống.');
    vmiSpeechUrl = URL.createObjectURL(audio);
    vmiPlayer.src = vmiSpeechUrl;
    vmiSetSpeech('ready', 'Audio câu hỏi đã sẵn sàng.');
    if (vmiAutoPlay && !document.hidden && !vmiElement('tabVmi').classList.contains('hidden')) {
      await vmiPlaySpeech();
    }
  } catch {
    if (request === vmiSpeechRequest) {
      vmiSetSpeech('failed', 'Không tải được audio. Bạn có thể thử lại hoặc đọc câu hỏi để tiếp tục.');
    }
  }
}

// Chỉ gọi play khi mic đóng. Giữ nút phát nếu trình duyệt chặn tự phát.
async function vmiPlaySpeech() {
  if (vmiAnswerBlocked() || !vmiSpeechUrl) return;
  const url = vmiSpeechUrl;
  vmiSetSpeech('starting', 'Đang mở audio câu hỏi…');
  try {
    vmiPlayer.currentTime = 0;
    await vmiPlayer.play();
  } catch (error) {
    if (url !== vmiSpeechUrl || vmiSpeechState !== 'starting') return;
    if (error.name === 'NotAllowedError') {
      vmiSetSpeech('ready', 'Trình duyệt yêu cầu bạn bấm Phát câu hỏi để nghe.');
    } else {
      vmiPlaybackFailed();
    }
  }
}

// Clip lỗi có thể tải lại. Giữ nguyên câu hỏi và nháp để tiếp tục bằng chữ.
function vmiPlaybackFailed() {
  vmiReleaseSpeech();
  vmiSetSpeech('failed', 'Không phát được audio. Bạn có thể thử tải lại hoặc đọc câu hỏi.');
}

// Đổi trạng thái khi trình duyệt thực sự phát clip và khi kết thúc.
vmiPlayer.addEventListener('playing', () => {
  if (vmiAnswerBlocked() || vmiPlayer.paused) {
    vmiSilenceSpeech();
    return;
  }
  vmiSetSpeech('playing');
});
vmiPlayer.addEventListener('ended', () => {
  if (vmiSpeechState === 'playing') vmiSetSpeech('ready');
});
vmiPlayer.addEventListener('error', () => {
  if (vmiSpeechUrl && vmiPlayer.error) vmiPlaybackFailed();
});

// Phát lại dùng cùng clip. Khi chưa có clip do lỗi, bấm để thử tải lại và phát.
vmiSpeak.addEventListener('click', () => {
  if (vmiSpeak.disabled) return;
  return vmiSpeechUrl ? vmiPlaySpeech() : vmiLoadSpeech(true);
});
vmiPause.addEventListener('click', () => {
  if (!vmiPause.disabled) {
    vmiSilenceSpeech();
    vmiSpeak.focus();
  }
});

// Thu đúng MIME của trình duyệt. Chặn phát audio trước khi yêu cầu quyền mic.
vmiRecord.addEventListener('click', async () => {
  if (vmiAnswerBlocked()) return;
  vmiAction = 'opening-mic';
  vmiSilenceSpeech();
  vmiStatus.textContent = '';
  vmiControls();
  let stream;
  let timer;
  try {
    stream = await vmiOpenMic();
    const chunks = [];
    const recorder = new MediaRecorder(stream);
    const startedAt = performance.now();
    vmiRecorder = recorder;

    // Gom các đoạn dữ liệu trước khi trình duyệt báo dừng ghi.
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };

    // Luôn giải phóng mic. Khi việc ghi hỏng, giữ bản ghi trước và nháp đã nhập.
    const finish = (message) => {
      if (vmiRecorder !== recorder) return;
      stream.getTracks().forEach((track) => track.stop());
      clearInterval(timer);
      vmiRecorder = undefined;
      vmiAction = undefined;
      vmiElement('vmiRecIndicator').classList.add('hidden');
      if (!message && chunks.length) {
        vmiAudio = new Blob(chunks, { type: recorder.mimeType || chunks[0].type });
        vmiUpload.value = '';
        vmiFileText.textContent = 'Đã thu âm. Bấm Nhận diện giọng nói để xem bản chép.';
      } else {
        vmiStatus.textContent = message || 'Bản ghi trống. Hãy thử ghi lại hoặc nhập câu trả lời.';
      }
      vmiControls();
      if (document.activeElement === vmiStop) (vmiAudio ? vmiTranscribe : vmiRecord).focus();
    };
    recorder.onstop = () => finish();
    recorder.onerror = () => finish('Không lưu được bản ghi. Hãy thử ghi lại hoặc nhập câu trả lời.');

    // Thiết bị bị rút hoặc bị thu hồi quyền có thể ngắt track giữa lượt.
    const connected = stream.getAudioTracks().filter((track) => track.readyState === 'live');
    if (!connected.length) throw new Error('Micro đã ngắt kết nối. Hãy thử mở lại.');
    connected.forEach((track) => track.addEventListener?.('ended', () => {
      finish('Micro đã ngắt kết nối. Hãy thử ghi lại hoặc nhập câu trả lời.');
      if (recorder.state !== 'inactive') recorder.stop();
    }, { once: true }));
    recorder.start();
    vmiShowTime('vmiRecTimer', 0);
    vmiElement('vmiRecIndicator').classList.remove('hidden');
    // Dừng sau 180 giây để tránh gửi clip vượt giới hạn STT.
    timer = setInterval(() => {
      const elapsed = performance.now() - startedAt;
      vmiShowTime('vmiRecTimer', elapsed);
      if (elapsed >= vmiRecordLimit * 1000) vmiStopRecording();
    }, 250);
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    vmiRecorder = undefined;
    vmiStatus.textContent = vmiMicError(error);
  } finally {
    vmiAction = undefined;
    vmiControls();
    if (vmiRecorder && document.activeElement === vmiRecord) vmiStop.focus();
  }
});

// Giữ khóa thao tác đến sự kiện stop, khi các đoạn ghi cuối cùng đã đến.
function vmiStopRecording() {
  if (vmiRecorder?.state !== 'recording') return;
  vmiAction = 'stopping-mic';
  vmiRecorder.stop();
  vmiControls();
}
vmiStop.addEventListener('click', vmiStopRecording);

// Dùng nút có nhãn để mở bộ chọn tệp và khóa cả hai điều khiển trong lúc xử lý.
vmiChooseFile.addEventListener('click', () => {
  if (!vmiAnswerBlocked()) vmiUpload.click();
});
vmiUpload.addEventListener('change', () => {
  if (vmiAnswerBlocked() || !vmiUpload.files[0]) return;
  vmiAudio = vmiUpload.files[0];
  vmiFileText.textContent = vmiAudio.name || '';
  vmiStatus.textContent = '';
  vmiControls();
});
vmiDraft.addEventListener('input', vmiControls);

// Nhận bản chép qua API phiên. Giữ nháp hiện có nếu mạng hoặc STT lỗi.
vmiTranscribe.addEventListener('click', async () => {
  if (vmiAnswerBlocked() || !vmiAudio) return;
  vmiAction = 'transcribing';
  vmiSilenceSpeech();
  vmiStatus.textContent = '';
  vmiControls();
  try {
    const form = new FormData();
    form.append('audio', vmiAudio, vmiAudio.name || 'ban-ghi');
    const draft = await vmiRequest(vmiPath('/transcribe'), { method: 'POST', audio: form });
    if (!draft.text?.trim()) throw new Error('Không nhận được bản chép. Hãy thử ghi lại hoặc nhập câu trả lời.');
    vmiDraft.value = draft.text;
    vmiStatus.textContent = 'Bạn có thể chỉnh bản chép trước khi nộp.';
    vmiDraft.focus();
  } catch (error) {
    vmiStatus.textContent = 'Không nhận diện được giọng nói. Thử lại, ghi lại hoặc sửa bản nháp. ' + error.message;
  } finally {
    vmiAction = undefined;
    vmiControls();
  }
});

// Khi mất phản hồi nộp, kiểm tra transcript để khôi phục lượt đã lưu mà không tự nộp lần nữa.
async function vmiRecoverAnswer() {
  const detail = await vmiRequest(vmiPath());
  const accepted = detail.transcript.find((turn) => turn.questionId === vmiQuestion.questionId);
  if (!accepted?.answerText) return false;
  if (detail.status !== 'IN_PROGRESS') {
    await vmiShowReport(detail.status === 'REPORT_FAILED', detail.status === 'EVALUATED');
  } else {
    const current = detail.transcript.at(-1);
    if (current.questionId !== accepted.questionId) vmiShowQuestion(current, detail.transcript.length);
    else vmiPendingQuestion = true;
  }
  return true;
}

// Nếu API đã lưu câu, lượt retry chỉ sinh câu mới. Chặn gửi lặp trong lúc đang chờ.
async function vmiAdvance(retry) {
  if (vmiAction || vmiRecorder || !vmiQuestion || retry !== vmiPendingQuestion) return;
  const answerText = vmiDraft.value.trim();
  if (!retry && !answerText) return;
  vmiAction = 'advancing';
  vmiSilenceSpeech();
  vmiStatus.textContent = '';
  vmiControls();
  try {
    const answer = { questionId: vmiQuestion.questionId, answerText };
    const result = await vmiRequest(vmiPath(retry ? '/next-question/retry' : '/answers'), {
      method: 'POST', json: retry ? undefined : answer,
    });
    if (result.completed) await vmiShowReport();
    else vmiShowQuestion(result.question, vmiTurn + 1);
  } catch (error) {
    // Lỗi tạo câu tiếp theo xác nhận server đã lưu câu trả lời.
    if (error.pendingNextQuestion === true) {
      vmiPendingQuestion = true;
    } else if (!error.status || error.status === 409 || error.status >= 500) {
      const recovered = await vmiRecoverAnswer().catch(() => false);
      if (recovered && !vmiPendingQuestion) return;
    }
    vmiStatus.textContent = vmiPendingQuestion
      ? 'Chưa có câu tiếp theo. Bấm Thử lại câu tiếp theo để tiếp tục.'
      : 'Chưa xác nhận được lần nộp. Bản nháp đã được giữ để bạn thử lại. ' + error.message;
    if (vmiPendingQuestion) clearInterval(vmiTurnTimer);
  } finally {
    vmiAction = undefined;
    vmiControls();
  }
}

// Mỗi nút gửi đúng thao tác và dùng chung khóa theo lượt.
vmiSubmit.addEventListener('click', () => vmiAdvance(false));
vmiRetry.addEventListener('click', () => vmiAdvance(true));

// Kết thúc phiên ở backend trước khi yêu cầu AI đánh giá.
vmiFinish.addEventListener('click', async () => {
  if (vmiAction || vmiRecorder || !vmiQuestion) return;
  vmiAction = 'finishing';
  vmiSilenceSpeech();
  vmiStatus.textContent = '';
  vmiControls();
  try {
    await vmiRequest(vmiPath('/finish'), { method: 'POST' });
    await vmiShowReport();
  } catch (error) {
    vmiStatus.textContent = 'Không kết thúc được phiên. Bạn có thể thử lại. ' + error.message;
  } finally {
    vmiAction = undefined;
    vmiControls();
  }
});

// Rời phòng, giải phóng audio và tải báo cáo thật từ backend.
async function vmiShowReport(retry = false, existing = false) {
  vmiAction = 'reporting';
  vmiQuestion = undefined;
  vmiPendingQuestion = false;
  vmiReleaseSpeech();
  clearInterval(vmiTurnTimer);
  vmiRoom.classList.add('hidden');
  const wasHidden = vmiReport.classList.contains('hidden');
  vmiReport.classList.remove('hidden');
  if (wasHidden) vmiElement('vmiReportTitle').focus();
  const status = vmiElement('vmiReportStatus');
  const retryButton = vmiElement('btnVmiRetryReport');
  retryButton.classList.add('hidden');
  status.textContent = 'Phiên đã kết thúc. Đang tạo báo cáo…';
  try {
    const { report } = existing
      ? await vmiRequest(vmiPath('/report'))
      : await vmiRequest(vmiPath(retry ? '/report/retry' : '/evaluate'), { method: 'POST' });
    // Hiển thị điểm và đề xuất từ báo cáo đã lưu, tránh chèn HTML từ dữ liệu.
    vmiElement('lblBand').textContent = report.band;
    vmiElement('lblOverallScore').textContent = report.overallScore;
    vmiElement('vmiReportDisclaimer').textContent = report.disclaimer;
    for (const [metric, value] of Object.entries({
      Tech: report.technical, Problem: report.problemSolving, Comm: report.communication,
    })) {
      vmiElement('lbl' + metric + 'Score').textContent = value + '/100';
      vmiElement('bar' + metric).style.width = value + '%';
    }
    for (const [list, items] of Object.entries({
      listStrengths: report.strengths, listGaps: report.knowledgeGaps, listSuggestions: report.suggestedAnswers,
    })) {
      vmiElement(list).replaceChildren(...items.map((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
      }));
    }
    status.textContent = '';
    vmiElement('vmiReportBody').classList.remove('hidden');
  } catch (error) {
    // Báo rõ câu trả lời đã được giữ khi dịch vụ đánh giá tạm thời không phản hồi.
    const canRetry = error.sessionStatus === 'REPORT_FAILED';
    status.textContent = error.status === 422
      ? 'Phiên đã kết thúc. Cần ít nhất một câu trả lời để tạo báo cáo.'
      : canRetry ? 'Chưa tạo được báo cáo. Câu trả lời đã được lưu. Bấm Thử lại đánh giá để tiếp tục.' : error.message;
    retryButton.classList.toggle('hidden', !canRetry);
  } finally {
    vmiAction = undefined;
    vmiControls();
  }
}

// Chặn lần bấm thử lại khi backend vẫn đang đánh giá.
vmiElement('btnVmiRetryReport').addEventListener('click', () => {
  if (!vmiAction) return vmiShowReport(true);
});
