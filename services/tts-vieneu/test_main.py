"""Kiểm tra hợp đồng WAV và cách dịch vụ từ chối đầu vào ngoài phạm vi."""
import io
import unittest
import wave

import numpy as np
from fastapi.testclient import TestClient

import main


class VieneuServiceTest(unittest.TestCase):
    """Dùng bộ tổng hợp giả để kiểm tra đường HTTP mà không cần trọng số."""

    def test_voice_and_audio_format(self):
        # Kiểm tra cả hai giọng và WAV 44,1 kHz từ nguồn 48 kHz.
        seen = []

        def synthesize(text, voice):
            """Trả một đoạn sóng ngắn có biết trước chiều dài."""
            seen.append((text, voice))
            return np.linspace(-.5, .5, 480, dtype=np.float32), 48000

        with TestClient(main.create_app(lambda: synthesize)) as client:
            for voice in ('alba', 'nhat-phong'):
                response = client.post('/v1/audio/speech', json={'input': 'Hello', 'voice': voice,
                                                                'response_format': 'wav'})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers['content-type'], 'audio/wav')
                with wave.open(io.BytesIO(response.content)) as wav:
                    self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate(),
                                      wav.getnframes()), (1, 2, 44100, 441))
            self.assertEqual(seen, [('Hello', 'alba'), ('Hello', 'nhat-phong')])

    def test_validation_keeps_invalid_voice_and_text_out_of_response(self):
        # Tên giọng do client chọn ngoài danh sách không được chuyển tới bộ tổng hợp.
        with TestClient(main.create_app(lambda: None)) as client:
            response = client.post('/v1/audio/speech', json={'input': 'riêng tư', 'voice': 'bad',
                                                            'response_format': 'wav'})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn('riêng tư', response.text)


if __name__ == '__main__':
    unittest.main()
