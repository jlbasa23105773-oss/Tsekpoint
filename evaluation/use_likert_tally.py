"""
Thesis Objective 3 Evaluation Script:
Computes weighted mean and descriptive interpretation using the 5-point Likert scale
(Thesis Chapter 2 Table 1 & Appendix B USE Questionnaire).

Expected CSV columns:
  category,item_no,r1,r2,...,r13  (or respondent_id + item columns)
Categories: Usefulness, Ease of Use, Ease of Learning, Satisfaction
"""

import csv
import sys
from collections import defaultdict


def interpret_mean(mean):
    if mean >= 4.21:
        return "Strongly Agree", "Highly Usable"
    if mean >= 3.41:
        return "Agree", "Usable"
    if mean >= 2.61:
        return "Neutral", "Moderately Usable"
    if mean >= 1.81:
        return "Disagree", "Unusable"
    return "Strongly Disagree", "Highly Unusable"


def evaluate_use_csv(csv_path):
    category_scores = defaultdict(list)
    all_scores = []

    with open(csv_path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        score_cols = [c for c in reader.fieldnames if c not in ("category", "item_no", "statement")]
        for row in reader:
            cat = row["category"].strip()
            vals = [float(row[c]) for c in score_cols if row.get(c, "").strip()]
            category_scores[cat].extend(vals)
            all_scores.extend(vals)

    print(f"{'USE Dimension':<22} | {'Weighted Mean':>13} | {'DER':<17} | {'Interpretation'}")
    print("-" * 75)
    for cat in ["Usefulness", "Ease of Use", "Ease of Learning", "Satisfaction"]:
        vals = category_scores[cat]
        mean = sum(vals) / len(vals) if vals else 0.0
        der, interp = interpret_mean(mean)
        print(f"{cat:<22} | {mean:>13.2f} | {der:<17} | {interp}")

    overall = sum(all_scores) / len(all_scores) if all_scores else 0.0
    der, interp = interpret_mean(overall)
    print("-" * 75)
    print(f"{'Overall Usability':<22} | {overall:>13.2f} | {der:<17} | {interp}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python use_likert_tally.py <use_responses.csv>")
        sys.exit(1)
    evaluate_use_csv(sys.argv[1])
