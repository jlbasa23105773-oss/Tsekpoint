"""
Thesis Objective 2 Evaluation Script:
Computes Character Error Rate (CER) and Word Error Rate (WER) per field and overall
for Chapter 3 Table 2 using exact Levenshtein distance:
  CER = (S + D + I) / N * 100
  WER = (S + D + I) / N * 100

Expected CSV columns:
  document_id,field,ground_truth,ocr_output
Where `field` is one of:
  Name, License Number, Address, Plate Number, Date of Birth
"""

import csv
import sys
from collections import defaultdict


def levenshtein_distance(seq_a, seq_b):
    m, n = len(seq_a), len(seq_b)
    dp = list(range(n + 1))
    for i in range(1, m + 1):
        prev = dp[0]
        dp[0] = i
        for j in range(1, n + 1):
            temp = dp[j]
            cost = 0 if seq_a[i - 1] == seq_b[j - 1] else 1
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
            prev = temp
    return dp[n]


def evaluate_csv(csv_path):
    stats = defaultdict(lambda: {"count": 0, "char_err": 0, "char_len": 0, "word_err": 0, "word_len": 0})
    overall = {"count": 0, "char_err": 0, "char_len": 0, "word_err": 0, "word_len": 0}

    with open(csv_path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            field = row["field"].strip()
            gt = row["ground_truth"].strip()
            pred = row["ocr_output"].strip()

            c_err = levenshtein_distance(gt, pred)
            c_len = max(len(gt), 1)

            gt_words = gt.split()
            pred_words = pred.split()
            w_err = levenshtein_distance(gt_words, pred_words)
            w_len = max(len(gt_words), 1)

            for bucket in (stats[field], overall):
                bucket["count"] += 1
                bucket["char_err"] += c_err
                bucket["char_len"] += c_len
                bucket["word_err"] += w_err
                bucket["word_len"] += w_len

    print(f"{'Data Field':<20} | {'No. Tested':>10} | {'CER (%)':>10} | {'WER (%)':>10}")
    print("-" * 60)
    for field in ["Name", "License Number", "Address", "Plate Number", "Date of Birth"]:
        b = stats[field]
        cer = (b["char_err"] / b["char_len"] * 100) if b["char_len"] else 0.0
        wer = (b["word_err"] / b["word_len"] * 100) if b["word_len"] else 0.0
        print(f"{field:<20} | {b['count']:>10} | {cer:>9.2f}% | {wer:>9.2f}%")

    ov_cer = (overall["char_err"] / overall["char_len"] * 100) if overall["char_len"] else 0.0
    ov_wer = (overall["word_err"] / overall["word_len"] * 100) if overall["word_len"] else 0.0
    print("-" * 60)
    print(f"{'Overall':<20} | {overall['count']:>10} | {ov_cer:>9.2f}% | {ov_wer:>9.2f}%")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python cer_wer_eval.py <ocr_samples.csv>")
        sys.exit(1)
    evaluate_csv(sys.argv[1])
