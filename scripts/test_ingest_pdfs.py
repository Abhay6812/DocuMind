import io
import unittest
from email.message import Message
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

from scripts.ingest_pdfs import send_batch


class IngestionRetryTests(unittest.TestCase):
    def test_retries_transient_http_error_then_accepts_batch(self):
        headers = Message()
        transient = HTTPError(
            "https://example.test", 503, "temporary", headers, io.BytesIO(b"")
        )
        response = MagicMock()
        response.__enter__.return_value = response
        response.__exit__.return_value = False
        response.read.return_value = b'{"accepted":1}'
        with patch("scripts.ingest_pdfs.urlopen", side_effect=[transient, response]), patch(
            "scripts.ingest_pdfs.time.sleep"
        ):
            accepted = send_batch("https://example.test", "token", [{"id": "stable"}], max_attempts=2)
        self.assertEqual(accepted, 1)

    def test_does_not_retry_permanent_http_error(self):
        error = HTTPError("https://example.test", 400, "invalid", Message(), io.BytesIO(b""))
        with patch("scripts.ingest_pdfs.urlopen", side_effect=error) as request, patch(
            "scripts.ingest_pdfs.time.sleep"
        ):
            with self.assertRaisesRegex(RuntimeError, "HTTP 400"):
                send_batch("https://example.test", "token", [{"id": "stable"}], max_attempts=4)
        request.assert_called_once()


if __name__ == "__main__":
    unittest.main()
