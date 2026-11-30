"""Kiểm tra manifest VMI-13 trước khi dùng audio để đo hoặc huấn luyện."""

import argparse
import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass, replace
from pathlib import Path

from report_asr import NORMALIZE

SPLITS = ('train', 'dev', 'test')
GROUP_LANGUAGE = {'vi-control': 'vi', 'vi-mixed': 'vi', 'en': 'en'}
REQUIRED_USES = {'training', 'evaluation'}


@dataclass(frozen=True)
class Clip:
    """Giữ metadata cần cho phân tập và đánh giá sau khi kiểm tra manifest."""

    clip_id: str
    speaker_id: str
    split: str
    content_id: str
    audio: Path
    transcript: str
    language: str
    group: str
    audio_sha256: str = ''


def parse_clip(row, directory):
    """Kiểm tra quyền sử dụng và giữ mọi file audio trong thư mục của corpus."""
    if not isinstance(row, dict):
        raise ValueError('mỗi dòng phải là một đối tượng JSON.')
    for field in ('clip_id', 'speaker_id', 'content_id', 'permission_ref'):
        if not isinstance(row.get(field), str) or not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', row[field]):
            raise ValueError(f'{field} phải là mã ẩn danh viết thường.')
    if row.get('reviewed') is not True:
        raise ValueError('reviewed phải là true sau khi người rà nghe và đối chiếu.')
    uses = row.get('allowed_uses')
    if not isinstance(uses, list) or not all(isinstance(use, str) for use in uses) or set(uses) != REQUIRED_USES:
        raise ValueError('allowed_uses phải có đúng quyền training và evaluation.')
    if row.get('split') not in SPLITS:
        raise ValueError('split phải là train, dev hoặc test.')
    group = row.get('group')
    if not isinstance(group, str) or group not in GROUP_LANGUAGE or row.get('language') != GROUP_LANGUAGE[group]:
        raise ValueError('group và language phải là cặp vi-control/vi, vi-mixed/vi hoặc en/en.')
    transcript = row.get('transcript')
    if not isinstance(transcript, str) or not any(char.isalnum() for char in transcript):
        raise ValueError('transcript phải có lời nói đã rà.')

    audio = row.get('audio')
    if not isinstance(audio, str) or not audio or Path(audio).is_absolute():
        raise ValueError('audio phải là đường dẫn tương đối.')
    resolved = (directory / audio).resolve()
    if not resolved.is_relative_to(directory) or not resolved.is_file():
        raise ValueError('audio phải trỏ tới một file trong thư mục corpus.')
    return Clip(row['clip_id'], row['speaker_id'], row['split'], row['content_id'],
                resolved, transcript, row['language'], group)


def load_manifest(path):
    """Chặn trùng file và giữ người nói, câu chuyện, transcript trong một tập duy nhất."""
    directory = path.resolve().parent
    clips = []
    seen = {field: {} for field in ('clip_id', 'audio', 'speaker_id', 'content_id', 'transcript')}
    with path.open(encoding='utf-8') as stream:
        for line_no, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                clip = parse_clip(json.loads(line), directory)
                with clip.audio.open('rb') as audio:
                    if not audio.read(1):
                        raise ValueError('audio trống.')
                    audio.seek(0)
                    digest = hashlib.file_digest(audio, 'sha256').hexdigest()
                # So transcript sau cùng một phép chuẩn hóa dù hai dòng gắn nhãn ngôn ngữ khác nhau.
                keys = dict(clip_id=clip.clip_id, audio=digest, speaker_id=clip.speaker_id,
                            content_id=clip.content_id, transcript=NORMALIZE(clip.transcript, 'vi'))
                for field, key in keys.items():
                    previous = seen[field].setdefault(key, (line_no, clip.split))
                    if previous[0] != line_no and (field in ('clip_id', 'audio') or previous[1] != clip.split):
                        raise ValueError(f'{field} trùng dòng {previous[0]} ({previous[1]}).')
                clips.append(replace(clip, audio_sha256=digest))
            except (ValueError, OSError, RuntimeError) as error:
                # Lỗi hệ thống có thể chứa đường dẫn riêng, chỉ in dòng để người giữ corpus tra cứu.
                reason = str(error) if isinstance(error, ValueError) else 'không thể đọc file audio.'
                raise ValueError(f'Dòng {line_no}: {reason}') from None
    empty = set(SPLITS) - {clip.split for clip in clips}
    if empty:
        raise ValueError(f'Thiếu dữ liệu cho các tập: {", ".join(sorted(empty))}.')
    return clips


def main():
    """Báo quy mô từng tập và nhóm, không in transcript hoặc hồ sơ cấp quyền."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    args = parser.parse_args()
    try:
        clips = load_manifest(args.manifest)
    except (ValueError, OSError) as error:
        parser.exit(1, f'{error}\n')
    for split in SPLITS:
        rows = [clip for clip in clips if clip.split == split]
        groups = Counter(clip.group for clip in rows)
        counts = ', '.join(f'{group}={groups[group]}' for group in GROUP_LANGUAGE)
        print(f'{split}: {len(rows)} clip, {len({row.speaker_id for row in rows})} người. {counts}')


if __name__ == '__main__':
    main()
