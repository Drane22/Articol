"""Stage 6 helper: CLIP embeddings for cover images and lens prompts.

Called by pipeline/stages/clip.mjs with the venv in pipeline/.venv. Writes
L2-normalised float32 vectors into the staging SQLite store:

  clip_images(deezer_id, artwork_sha256, model, embedding)
  clip_texts(prompt, model, embedding)

Resumable: an image is skipped when its file hash and model are unchanged,
a prompt when its text and model are already stored. All scoring happens in
Node, so editing lens prompts only re-encodes the new prompt text.
"""

import argparse
import json
import sqlite3
import sys
import time

import numpy as np
import open_clip
import torch
from PIL import Image

BATCH_SIZE = 32


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--manifest", required=True, help="JSON list of {id, path, sha256}")
    parser.add_argument("--prompts", required=True, help="JSON list of prompt strings")
    parser.add_argument("--model", default="ViT-B-32")
    parser.add_argument("--pretrained", default="laion2b_s34b_b79k")
    return parser.parse_args()


def to_blob(vector):
    return np.asarray(vector, dtype=np.float32).tobytes()


def main():
    args = parse_args()
    model_id = f"{args.model}/{args.pretrained}"
    db = sqlite3.connect(args.db, timeout=60)
    db.execute("PRAGMA journal_mode = WAL")

    with open(args.manifest, encoding="utf-8") as handle:
        manifest = json.load(handle)
    with open(args.prompts, encoding="utf-8") as handle:
        prompts = json.load(handle)

    known_images = {
        row[0]: row[1]
        for row in db.execute("SELECT deezer_id, artwork_sha256 FROM clip_images WHERE model = ?", (model_id,))
    }
    pending_images = [item for item in manifest if known_images.get(item["id"]) != item["sha256"]]
    known_prompts = {row[0] for row in db.execute("SELECT prompt FROM clip_texts WHERE model = ?", (model_id,))}
    pending_prompts = [prompt for prompt in dict.fromkeys(prompts) if prompt not in known_prompts]

    print(f"[clip] {model_id}: {len(pending_images)}/{len(manifest)} images and "
          f"{len(pending_prompts)}/{len(set(prompts))} prompts to encode", flush=True)
    if not pending_images and not pending_prompts:
        return 0

    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(max(1, torch.get_num_threads()))
    model, _, preprocess = open_clip.create_model_and_transforms(args.model, pretrained=args.pretrained, device=device)
    model.eval()
    tokenizer = open_clip.get_tokenizer(args.model)

    with torch.no_grad():
        if pending_prompts:
            tokens = tokenizer(pending_prompts).to(device)
            text = model.encode_text(tokens)
            text = text / text.norm(dim=-1, keepdim=True)
            db.executemany(
                "INSERT OR REPLACE INTO clip_texts(prompt, model, embedding) VALUES (?, ?, ?)",
                [(prompt, model_id, to_blob(vector)) for prompt, vector in zip(pending_prompts, text.cpu().numpy())],
            )
            db.commit()

        started = time.time()
        failures = 0
        for start in range(0, len(pending_images), BATCH_SIZE):
            batch = pending_images[start:start + BATCH_SIZE]
            tensors, kept = [], []
            for item in batch:
                try:
                    with Image.open(item["path"]) as image:
                        tensors.append(preprocess(image.convert("RGB")))
                    kept.append(item)
                except Exception as error:  # unreadable file: report, keep going
                    failures += 1
                    print(f"[clip] cannot read {item['path']}: {error}", file=sys.stderr, flush=True)
            if not kept:
                continue
            images = model.encode_image(torch.stack(tensors).to(device))
            images = images / images.norm(dim=-1, keepdim=True)
            db.executemany(
                "INSERT OR REPLACE INTO clip_images(deezer_id, artwork_sha256, model, embedding) VALUES (?, ?, ?, ?)",
                [(item["id"], item["sha256"], model_id, to_blob(vector)) for item, vector in zip(kept, images.cpu().numpy())],
            )
            db.commit()
            done = min(start + BATCH_SIZE, len(pending_images))
            if done % 512 < BATCH_SIZE or done == len(pending_images):
                rate = done / max(time.time() - started, 1e-6)
                print(f"[clip] {done}/{len(pending_images)} images ({rate:.1f}/s on {device})", flush=True)

    db.close()
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
