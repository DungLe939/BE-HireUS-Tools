"""Kiểm thử vòng đời của job Qwen cục bộ, không nạp model thật."""
import fcntl
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path

from qwen_final_job import enqueue, job_dir, read_job, run_job, write_job


class FinalJobTests(unittest.TestCase):
    """Bao phủ lưu bản chép riêng, retry và chạy lại sau khi hoàn tất."""

    def test_failure_then_retry_keeps_state_and_completes_once(self):
        # Mô phỏng lỗi model ở lượt đầu, sau đó dùng đúng tệp audio gốc khi retry.
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            original = root / 'source.wav'
            original.touch()
            identifier = enqueue(root / 'jobs', 'vi', [original])
            calls = []

            @contextmanager
            def loader():
                """Nhận lần nạp giả và giữ dữ liệu kiểm tra trong test."""
                def transcribe(path, lang):
                    """Thất bại một lần trước khi trả bản chép."""
                    calls.append((path, lang))
                    if len(calls) == 1:
                        raise RuntimeError('chi tiết nội bộ')
                    return {'text': 'Bản chép cuối giả lập'}
                yield transcribe

            self.assertEqual(read_job(root / 'jobs', identifier)['status'], 'queued')
            self.assertEqual(run_job(root / 'jobs', identifier, loader)['status'], 'failed')
            failed = read_job(root / 'jobs', identifier)
            self.assertEqual(failed['error'], 'QWEN_TRANSCRIBE_FAILED')
            self.assertNotIn('turns', failed)
            with self.assertRaises(ValueError):
                run_job(root / 'jobs', identifier, loader)
            final = run_job(root / 'jobs', identifier, loader, retry=True)
            self.assertEqual(final['status'], 'completed')
            self.assertEqual(final['turns'], [{'index': 1, 'text': 'Bản chép cuối giả lập'}])
            self.assertEqual(calls, [(original, 'vi'), (original, 'vi')])
            self.assertEqual(run_job(root / 'jobs', identifier, loader), final)
            self.assertEqual(len(calls), 2)
            self.assertEqual((root / 'jobs' / identifier / 'job.json').stat().st_mode & 0o777, 0o600)

    def test_interrupted_job_can_retry_after_worker_releases_lock(self):
        # Khi worker còn giữ khóa, lần thử lại không được ghi lại trạng thái.
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            original = root / 'source.wav'
            original.touch()
            identifier = enqueue(root / 'jobs', 'auto', [original])
            queue = root / 'jobs'
            folder = job_dir(queue, identifier)
            state = read_job(queue, identifier)
            write_job(folder, dict(state, status='running', attempts=1))

            @contextmanager
            def loader():
                yield lambda _path, lang: {'text': 'Bản chép mới' if lang is None else ''}

            with (folder / '.lock').open('w') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                with self.assertRaisesRegex(ValueError, 'worker khác'):
                    run_job(queue, identifier, loader, retry=True)
            self.assertEqual(read_job(queue, identifier)['attempts'], 1)
            final = run_job(queue, identifier, loader, retry=True)
            self.assertEqual(final['status'], 'completed')
            self.assertEqual(final['attempts'], 2)

    def test_invalid_job_id_cannot_escape_queue(self):
        # ID được xác thực trước khi dùng làm thành phần đường dẫn.
        with tempfile.TemporaryDirectory() as temporary, self.assertRaises(ValueError):
            read_job(Path(temporary), '../foreign')


if __name__ == '__main__':
    unittest.main()
