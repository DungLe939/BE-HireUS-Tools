"""So Whisper small, small có hotwords và checkpoint CT2 trên corpus VMI-13."""

import argparse
import hashlib
import json
import platform
import statistics
import subprocess
import time
from collections import defaultdict
from importlib.metadata import version
from pathlib import Path

from audio_io import decode_mono
from compare_whisper_live import HOTWORDS, extra_hotwords
from report_asr import EVAL, OUT, TERMS, duration_bucket, percentile, term_counts
from validate_whisper_corpus import load_manifest

TRACKED_TERMS = tuple(dict.fromkeys((*TERMS, *HOTWORDS)))
LIMITED_HINTS = ', '.join(HOTWORDS)


def measure(model, clip, hints):
    """Tính thời gian giải mã và đọc hết kết quả; chưa bao gồm mạng hoặc Nest."""
    began = time.perf_counter()
    samples = decode_mono(clip.audio)
    segments, _ = model.transcribe(samples, language=clip.language, task='transcribe',
                                   beam_size=5, vad_filter=False, condition_on_previous_text=True,
                                   hotwords=hints)
    transcript = ' '.join(segment.text.strip() for segment in segments).strip()
    return dict(text=transcript, latency_ms=(time.perf_counter() - began) * 1000,
                duration_s=len(samples) / 16000, status='ok' if transcript else 'empty')


def run_profiles(model, clips, profiles, reps):
    """Đo tuần tự trên cùng thứ tự clip và bỏ một lượt khởi động mỗi cấu hình."""
    for profile, hints in profiles:
        try:
            measure(model, clips[0], hints)
        except Exception as error:
            print(f'Lượt khởi động của {profile} bị lỗi {type(error).__name__}; tiếp tục đo các clip.')
        for clip in clips:
            for rep in range(1, reps + 1):
                try:
                    result = measure(model, clip, hints)
                except Exception as error:
                    # Giữ lượt lỗi trong mẫu số, tránh in stderr có đường dẫn đầu vào.
                    result = dict(status='error', error=type(error).__name__)
                yield dict(result, profile=profile, clip=clip, run=rep)


def clip_quality(clip, text):
    """Đếm thuật ngữ dựa trên đáp án thật và tính lỗi cả khi bản chép rỗng."""
    ref, lang = clip.transcript, clip.language
    terms = term_counts(ref, text, lang, TRACKED_TERMS)
    extras = extra_hotwords(ref, text, lang, TRACKED_TERMS)
    return dict(wer=EVAL['compute_wer'](ref, text, lang)['wer'],
                cer=EVAL['compute_cer'](ref, text, lang)['cer'],
                term_hits=sum(hits for hits, _ in terms.values()),
                term_ref=sum(total for _, total in terms.values()), extra_terms=sum(extras.values()))


def summarize(rows):
    """Tính chất lượng theo clip ở lượt đầu, độ trễ theo mọi lượt giải mã được."""
    grouped = defaultdict(list)
    quality = {}
    durations = {row['clip'].clip_id: row['duration_s'] for row in rows if 'duration_s' in row}
    for row in rows:
        clip = row['clip']
        keys = [(clip.group, None, None), (clip.group, clip.speaker_id, None)]
        if clip.language != clip.group:
            keys.append((clip.language, None, None))
        if clip.clip_id in durations:
            keys.append((clip.group, None, duration_bucket(durations[clip.clip_id])))
        for group, speaker, duration in keys:
            grouped[row['profile'], group, speaker, duration].append(row)
        if row['run'] == 1 and row.get('status') != 'error':
            quality[row['profile'], clip.clip_id] = clip_quality(clip, row['text'])

    output = []
    for (profile, group, speaker, duration), runs in grouped.items():
        clips = {row['clip'].clip_id for row in runs}
        scored = [quality[profile, key] for key in sorted(clips) if (profile, key) in quality]
        ref_terms = sum(stat['term_ref'] for stat in scored)
        hits = sum(stat['term_hits'] for stat in scored)
        observed = [row['latency_ms'] for row in runs if row.get('status') != 'error']
        output.append(dict(
            profile=profile, group=group, speaker=speaker, duration_bucket=duration,
            clips=len(clips), scored_clips=len(scored), runs=len(runs),
            errors=sum(row.get('status') == 'error' for row in runs),
            empty=sum(row.get('status') == 'empty' for row in runs),
            p50_ms=percentile(observed, .5) if observed else None,
            p95_ms=percentile(observed, .95) if observed else None,
            wer=statistics.mean(stat['wer'] for stat in scored) if scored else None,
            cer=statistics.mean(stat['cer'] for stat in scored) if scored else None,
            term_hits=hits, term_ref=ref_terms, term_recall=hits / ref_terms if ref_terms else None,
            extra_terms=sum(stat['extra_terms'] for stat in scored),
            clips_with_extra_terms_rate=(sum(stat['extra_terms'] > 0 for stat in scored) / len(scored)
                                         if scored else None),
        ))
    return output


def local_model_path(path):
    """Chỉ nhận thư mục model CT2 đã xuất sẵn để tránh tải nhầm hoặc so mô hình chưa chuyển đổi."""
    folder = Path(path).expanduser().resolve()
    if not all((folder / name).is_file() for name in ('model.bin', 'config.json', 'tokenizer.json')):
        raise argparse.ArgumentTypeError('Cần thư mục CTranslate2 có model.bin, config.json và tokenizer.json.')
    return folder


def model_fingerprint(folder):
    """Ghi hash xuyên suốt các tệp model để một báo cáo tái lập được khi dùng cùng thư mục."""
    hashes = {}
    for asset in sorted(folder.iterdir()):
        if asset.is_file():
            with asset.open('rb') as stream:
                hashes[asset.name] = hashlib.file_digest(stream, 'sha256').hexdigest()
    return hashes


def main():
    """Ghi cấu hình, lượt đo và thống kê trong thư mục benchmark chưa tồn tại."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('--base-model', type=local_model_path, required=True)
    parser.add_argument('--checkpoint', type=local_model_path)
    parser.add_argument('--split', choices=('dev', 'test'), default='dev')
    parser.add_argument('--reps', type=int, default=3, choices=range(1, 6))
    parser.add_argument('--cpu-threads', type=int, choices=range(1, 65), default=4, metavar='1–64')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to(OUT.resolve()) or output == OUT.resolve():
        parser.error('Thư mục kết quả phải nằm trong scripts/bench/out/.')
    if args.checkpoint == args.base_model:
        parser.error('--checkpoint phải khác --base-model.')
    try:
        clips = sorted((clip for clip in load_manifest(args.manifest) if clip.split == args.split),
                       key=lambda clip: clip.clip_id)
        output.mkdir(mode=0o700, parents=True, exist_ok=False)
    except (ValueError, OSError) as error:
        parser.exit(1, f'{error}\n')

    from faster_whisper import WhisperModel

    plan = [(args.base_model, [('baseline', None), ('hotwords', LIMITED_HINTS)])]
    if args.checkpoint:
        plan.append((args.checkpoint, [('checkpoint', None)]))
    # Lưu fingerprint và cấu hình trước để có thể truy vết cả lượt dừng giữa chừng.
    settings = dict(
        split=args.split, manifest_sha256=hashlib.sha256(args.manifest.read_bytes()).hexdigest(),
        audio_sha256={clip.clip_id: clip.audio_sha256 for clip in clips},
        device='cpu', compute_type='int8', cpu_threads=args.cpu_threads, reps=args.reps,
        beam_size=5, vad_filter=False, condition_on_previous_text=True,
        platform=platform.platform(), faster_whisper=version('faster-whisper'),
        ctranslate2=version('ctranslate2'),
        ffmpeg=subprocess.run(['ffmpeg', '-version'], check=True, capture_output=True, text=True,
                              timeout=10).stdout.splitlines()[0],
        models=[dict(files_sha256=model_fingerprint(folder), profiles=dict(profiles))
                for folder, profiles in plan], tracked_terms=TRACKED_TERMS,
    )
    (output / 'config.json').write_text(json.dumps(settings, ensure_ascii=False, indent=2) + '\n',
                                        encoding='utf-8')

    rows = []
    with (output / 'runs.jsonl').open('w', encoding='utf-8') as stream:
        for folder, profiles in plan:
            model = WhisperModel(str(folder), device='cpu', compute_type='int8',
                                 cpu_threads=args.cpu_threads, num_workers=1, local_files_only=True)
            try:
                for row in run_profiles(model, clips, profiles, args.reps):
                    rows.append(row)
                    raw = {key: value for key, value in row.items() if key != 'clip'}
                    raw.update(clip_id=row['clip'].clip_id)
                    stream.write(json.dumps(raw, ensure_ascii=False) + '\n')
                    stream.flush()
            finally:
                model.model.unload_model()
    (output / 'summary.json').write_text(json.dumps(summarize(rows), ensure_ascii=False, indent=2) + '\n',
                                         encoding='utf-8')
    print(f'Đã ghi {len(rows)} lượt đo cho tập {args.split}.')
    if any(row['status'] == 'error' for row in rows):
        parser.exit(1, 'Có lượt lỗi kỹ thuật, xem runs.jsonl để kiểm tra.\n')


if __name__ == '__main__':
    main()
