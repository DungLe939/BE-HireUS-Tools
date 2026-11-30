#!/usr/bin/env python3
"""Tạo trang nghe thử cục bộ từ CSV benchmark đã có."""
import csv
import json
import shutil
from collections import defaultdict
from pathlib import Path

from report_asr import EVAL, TRUTHS, flags, highlight, percentile, NORMALIZE

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
PREVIEW = OUT / 'preview'


def read_csv(path):
    """Đọc kết quả CSV UTF-8 theo từng dòng."""
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def copy_audio(path, kind):
    """Chỉ chép clip hoặc WAV cần phát vào thư mục preview đã ignore."""
    target = PREVIEW / kind / path.name
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists() or target.stat().st_mtime_ns != path.stat().st_mtime_ns:
        shutil.copy2(path, target)
    return target.relative_to(PREVIEW).as_posix()


def stt_data():
    """Lấy bản chép lượt đầu và phân vị độ trễ theo từng clip."""
    groups = defaultdict(lambda: defaultdict(list))
    for row in read_csv(OUT / 'results.csv'):
        if row['status'] == 'ok':
            key = f"{row['engine']}|{row['mode']}"
            groups[row['file']][key].append(row)
    clips = []
    for name, models in sorted(groups.items()):
        first = next(iter(models.values()))[0]
        label, lang = first['label'], first['lang']
        ref = TRUTHS.get(label)
        origin = EVAL['DOWNLOADS_DIR'] / name
        items = {}
        for key, runs in models.items():
            row = min(runs, key=lambda r: int(r['run']))
            text = row['text']
            values = [float(r['latency_ms']) / 1000 for r in runs]
            warning = ''
            if ref is None:
                peers = [len(NORMALIZE(other[0]['text'], lang).split())
                         for other_key, other in models.items() if other_key != key]
                warning = flags(text, peers, lang)
            missing = [term for term, (hit, total) in json.loads(row['terms'] or '{}').items()
                       if hit < total]
            items[key] = dict(text=text, diff=highlight(ref, text, lang) if ref else None,
                              wer=float(row['wer']) if row['wer'] else None,
                              delay=percentile(values, .5), count=len(runs),
                              missing=missing, warning=warning)
        clips.append(dict(file=name, label=label, lang=lang, duration=float(first['duration_s']),
                          audio=copy_audio(origin, 'clips') if origin.is_file() else None,
                          reference=ref, results=items))
    return clips


def tts_data():
    """Ghép câu mẫu và các WAV hợp lệ với chỉ số của chính lượt đó."""
    prompts = json.loads((ROOT / 'tts_prompts.json').read_text(encoding='utf-8'))
    rows = []
    for csv_path in sorted((OUT / 'tts').glob('*.csv')):
        for row in read_csv(csv_path):
            if row['status'] != 'ok':
                continue
            filename = row['wav']
            path = OUT / 'tts' / filename
            if Path(filename).name != filename or not path.is_file():
                continue
            rows.append(dict(engine=row['engine'], method=f"{row['interface']} / {row['format']}",
                             voice=row['voice'], prompt=int(row['prompt']),
                             normalized=row['normalized'] == 'True', audio=copy_audio(path, 'tts'),
                             ttfa=float(row['ttfa_ms']), total=float(row['total_ms']) / 1000,
                             rtf=float(row['rtf'])))
    return prompts, rows


def main():
    """Nhúng dữ liệu cục bộ để trang mở trực tiếp hoặc chạy qua HTTP."""
    PREVIEW.mkdir(parents=True, exist_ok=True)
    prompts, tts = tts_data()
    clips = stt_data()
    payload = json.dumps(dict(clips=clips, prompts=prompts, tts=tts), ensure_ascii=False)
    # Chặn chuỗi từ transcript đóng thẻ script trong HTML.
    payload = payload.replace('<', '\\u003c')
    template = (ROOT / 'preview.html').read_text(encoding='utf-8')
    (PREVIEW / 'index.html').write_text(template.replace('__BENCH_DATA__', payload), encoding='utf-8')
    print(f'{len(clips)} clip STT, {len(tts)} mẫu TTS → {PREVIEW / "index.html"}')


if __name__ == '__main__':
    main()
