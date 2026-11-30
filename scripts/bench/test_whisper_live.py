"""Kiểm tra đo từ chèn và tách mẫu chỉ dùng để đo thời gian."""
import unittest

from compare_whisper_live import extra_hotwords, to_scored_row


class WhisperLiveTest(unittest.TestCase):
    """Bảo vệ phép so trước khi chạy model thật."""

    def test_extra_terms_count_distinct_complete_matches(self):
        # Cache và caching là hai từ khác nhau; chỉ đếm số lượt vượt đáp án.
        self.assertEqual(extra_hotwords('Redis cache', 'Redis Redis caching', 'vi',
                                       ('Redis', 'cache', 'caching')),
                         {'Redis': 1, 'caching': 1})

    def test_30_second_extract_without_truth_has_no_wer(self):
        # Đo RTF, giữ trống WER cho clip không có đáp án riêng.
        row = to_scored_row({'file': 'natural-30.wav', 'label': 'NATURAL',
                             'duration_s': 30, 'lang': 'vi', 'status': 'ok',
                             'text': 'REST API', 'latency_ms': 6000})
        self.assertNotIn('wer', row)
        self.assertEqual(row['rtf'], .2)


if __name__ == '__main__':
    unittest.main()
