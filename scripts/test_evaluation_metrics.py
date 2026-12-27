import unittest

from scripts.evaluation_metrics import retrieval_metrics


class RetrievalMetricsTests(unittest.TestCase):
    def test_perfect_ranking(self):
        result = retrieval_metrics(["a", "b", "x"], {"a", "b"}, 3)
        self.assertEqual(result["precision_at_k"], 2 / 3)
        self.assertEqual(result["recall_at_k"], 1.0)
        self.assertEqual(result["mrr"], 1.0)
        self.assertEqual(result["ndcg_at_k"], 1.0)
        self.assertEqual(result["hit_rate_at_k"], 1.0)

    def test_miss_and_empty_gold_are_zero(self):
        result = retrieval_metrics(["x", "y"], {"a"}, 2)
        self.assertEqual(result["mrr"], 0.0)
        self.assertEqual(result["hit_rate_at_k"], 0.0)
        self.assertEqual(retrieval_metrics(["a"], set(), 3)["recall_at_k"], 0.0)

    def test_rejects_invalid_k(self):
        with self.assertRaises(ValueError):
            retrieval_metrics([], {"a"}, 0)


if __name__ == "__main__":
    unittest.main()
