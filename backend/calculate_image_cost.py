"""Calculate total token usage and estimated cost for image generations.

Reads backend/logs/llm.log and sums up input/output tokens and estimated
cost for all sunburst (gpt-image-2.5-sunburst) image generation calls.

Usage:
    cd backend
    python calculate_image_cost.py
"""

import json
import os
import sys
from datetime import datetime

LOG_FILE = os.path.join(os.path.dirname(__file__), "logs", "llm.log")


def calculate_cost(log_file: str = LOG_FILE) -> dict:
    """Parse llm.log and return total token usage and estimated cost."""
    if not os.path.exists(log_file):
        print(f"Log file not found: {log_file}")
        print("Generate some images first, then run this script again.")
        return {}

    total_input = 0
    total_output = 0
    total_images = 0
    total_cost = 0.0
    errors = 0

    with open(log_file, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                errors += 1
                continue

            if (
                rec.get("event") == "llm.response"
                and rec.get("provider") in ("sunburst", "sunburst_edits")
            ):
                total_images += 1
                total_input += rec.get("input_tokens", 0)
                total_output += rec.get("output_tokens", 0)
                total_cost += rec.get("estimated_cost_usd", 0.0)

    total_tokens = total_input + total_output

    print("=" * 50)
    print("IMAGE GENERATION COST REPORT")
    print("=" * 50)
    print(f"Log file: {log_file}")
    print(f"Images generated: {total_images}")
    print(f"Input tokens:  {total_input:,}")
    print(f"Output tokens: {total_output:,}")
    print(f"Total tokens:  {total_tokens:,}")
    print(f"Estimated cost: ${total_cost:.4f} USD")
    print("=" * 50)

    if total_images > 0:
        print(f"\nPer image averages:")
        print(f"  Input tokens:  {total_input / total_images:.0f}")
        print(f"  Output tokens: {total_output / total_images:.0f}")
        print(f"  Cost:          ${total_cost / total_images:.4f}")

    print(f"\nPricing used (Standard processing):")
    print(f"  Image input:  $8.00  per 1M tokens")
    print(f"  Image output: $30.00 per 1M tokens")

    if errors:
        print(f"\nNote: {errors} unparseable line(s) skipped.")

    return {
        "images": total_images,
        "input_tokens": total_input,
        "output_tokens": total_output,
        "total_tokens": total_tokens,
        "estimated_cost_usd": round(total_cost, 4),
        "cost_per_image": round(total_cost / total_images, 4) if total_images else 0.0,
    }


if __name__ == "__main__":
    calculate_cost()
