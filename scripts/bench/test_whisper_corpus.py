"""Kiểm thử bộ đọc manifest và phép đo VMI-13 bằng dữ liệu giả cục bộ."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from eval_whisper_corpus import run_profiles, summarize
from validate_whisper_corpus import load_manifest


class WhisperCorpusTest(unittest.TestCase):
    """Bao phủ các ranh giới phân tập và hai phép đo thuật ngữ."""

    def setUp(self):
        """Dựng ba dòng độc lập và dùng tệp giả để thử băm byte."""
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.manifest = self.root / 'corpus.jsonl'
        self.rows = []
        # Manifest này kiểm tra metadata và rò rỉ byte, nên không cần model hoặc audio thật.
        for index, split in enumerate(('train', 'dev', 'test')):
            filename = f'clip-{index}.wav'
            (self.root / filename).write_bytes(bytes([index + 1]))
            self.rows.append(dict(
                clip_id=f'clip-{index}', speaker_id=f'speaker-{index}', split=split,
                content_id=f'story-{index}', audio=filename,
                transcript=f'Đoạn {index} dùng Jest', language='vi', group='vi-mixed',
                reviewed=True, permission_ref=f'record-{index}',
                allowed_uses=['training', 'evaluation'],
            ))

    def load(self):
        """Ghi manifest hiện tại và chạy bộ kiểm tra thật trên tệp tạm."""
        self.manifest.write_text(''.join(json.dumps(row) + '\n' for row in self.rows), encoding='utf-8')
        return load_manifest(self.manifest)

    def test_loads_reviewed_disjoint_manifest(self):
        """Giữ đường dẫn audio đã chuẩn hóa và tên tập từ metadata."""
        clips = self.load()
        self.assertEqual([clip.split for clip in clips], ['train', 'dev', 'test'])
        self.assertEqual(clips[0].audio, self.root / 'clip-0.wav')

    def test_rejects_speaker_content_or_transcript_reused_across_splits(self):
        """Chặn ba dạng trùng qua các tập, kể cả khác hoa thường hoặc dấu câu."""
        for field, value, error in (
            ('speaker_id', 'speaker-0', 'speaker_id'),
            ('content_id', 'story-0', 'content_id'),
            ('transcript', 'ĐOẠN 0 dùng Jest!', 'transcript'),
        ):
            with self.subTest(field=field):
                row = self.rows[2].copy()
                self.rows[2][field] = value
                with self.assertRaisesRegex(ValueError, error):
                    self.load()
                self.rows[2] = row

    def test_rejects_copied_audio(self):
        """Chặn file khác tên nhưng giữ nguyên nội dung byte."""
        (self.root / 'clip-2.wav').write_bytes((self.root / 'clip-0.wav').read_bytes())
        with self.assertRaisesRegex(ValueError, 'audio'):
            self.load()

    def test_rejects_escape_from_corpus(self):
        """Không đọc hoặc băm đường dẫn vượt ra ngoài thư mục manifest."""
        self.rows[1]['audio'] = '../private.wav'
        with self.assertRaisesRegex(ValueError, 'audio'):
            self.load()

    def test_requires_training_permission_and_human_review(self):
        """Không chấp nhận clip chỉ được dùng đánh giá hoặc transcript chưa rà."""
        self.rows[2]['allowed_uses'] = ['evaluation']
        with self.assertRaisesRegex(ValueError, 'allowed_uses'):
            self.load()
        self.rows[2]['allowed_uses'] = ['evaluation', 'training']
        self.rows[2]['reviewed'] = 1
        with self.assertRaisesRegex(ValueError, 'reviewed'):
            self.load()

    def test_detects_group_and_language_mismatch(self):
        """Ca EN cần dùng tiếng Anh để model nhận hint ngôn ngữ đúng."""
        self.rows[2]['group'] = 'en'
        with self.assertRaisesRegex(ValueError, 'language'):
            self.load()

    def test_profile_measurement_excludes_warmup_and_reuses_same_held_out_clips(self):
        """Cả hai chế độ dùng cùng một clip giữ riêng và bỏ lượt khởi động."""
        clip = self.load()[-1]
        with patch('eval_whisper_corpus.measure', return_value={'text': 'Jest', 'latency_ms': 10}) as measure:
            rows = list(run_profiles(object(), [clip], [('baseline', None), ('hotwords', 'Jest')], 2))
        self.assertEqual(len(rows), 4)
        self.assertEqual([row['run'] for row in rows], [1, 2, 1, 2])
        self.assertEqual([call.args[1:] for call in measure.call_args_list],
                         [(clip, None)] * 3 + [(clip, 'Jest')] * 3)

    def test_summarizes_recall_and_insertions_separately(self):
        """Đếm đủ hai lượt, lấy chất lượng của lượt đầu và đo chèn sai riêng cho đối chứng."""
        self.rows[2].update(group='vi-control', transcript='Em rà lại thay đổi')
        control = self.load()[-1]
        self.rows[2].update(group='vi-mixed', transcript='Em dùng Jest')
        mixed = self.load()[-1]
        rows = [
            dict(profile='baseline', clip=control, run=1, text='Em rà lại thay đổi Jest', latency_ms=100),
            dict(profile='baseline', clip=control, run=2, text='Em rà lại thay đổi', latency_ms=200),
            dict(profile='hotwords', clip=mixed, run=1, text='Em dùng Jest', latency_ms=300),
        ]
        groups = {(row['profile'], row['group'], row['speaker']): row for row in summarize(rows)}
        stat = groups['baseline', 'vi-control', None]
        self.assertEqual((stat['clips'], stat['runs'], stat['p50_ms']), (1, 2, 150))
        self.assertEqual(stat['clips_with_extra_terms_rate'], 1)
        self.assertIsNone(stat['term_recall'])
        self.assertEqual(groups['hotwords', 'vi-mixed', 'speaker-2']['term_recall'], 1)


if __name__ == '__main__':
    unittest.main()
