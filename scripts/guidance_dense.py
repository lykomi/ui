"""Optional multilingual E5 retrieval. Only the explicit fetch command uses HTTP."""

import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys

REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
MODEL = "model_qint8_avx512_vnni.onnx"
FILES = {
    MODEL: (
        118346824,
        "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88",
    ),
    "tokenizer.json": (
        17082730,
        "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
    ),
}


def verified(root, name):
    size, digest = FILES[name]
    path = root / name
    if path.is_symlink() or path.stat().st_size != size:
        raise ValueError("Invalid E5 model file")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("E5 digest mismatch")
    return data


def fetch(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name, (size, _) in FILES.items():
        url = f"https://huggingface.co/intfloat/multilingual-e5-small/resolve/{REVISION}/onnx/{name}"
        with (root / name).open("xb") as target:
            subprocess.run(
                [
                    "curl",
                    "-q",
                    "--proto",
                    "=https",
                    "-fsSL",
                    "--retry",
                    "3",
                    "--max-filesize",
                    str(size),
                    "--max-time",
                    "240",
                    url,
                ],
                stdout=target,
                check=True,
            )
        verified(root, name)


class Encoder:
    def __init__(self, root):
        import numpy as np
        import onnxruntime as rt
        from tokenizers import Tokenizer

        rt.disable_telemetry_events()
        self.np = np
        self.tokenizer = Tokenizer.from_buffer(verified(root, "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=128)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        options = rt.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = rt.InferenceSession(
            verified(root, MODEL), options, providers=["CPUExecutionProvider"]
        )

    def encode(self, texts, prefix):
        np = self.np
        result = []
        for start in range(0, len(texts), 8):
            batch = self.tokenizer.encode_batch(
                [prefix + t[:2048] for t in texts[start : start + 8]]
            )
            ids = np.array([b.ids for b in batch], dtype=np.int64)
            mask = np.array([b.attention_mask for b in batch], dtype=np.int64)
            inputs = dict(
                input_ids=ids, attention_mask=mask, token_type_ids=np.zeros_like(ids)
            )
            states = self.session.run(
                None, {v.name: inputs[v.name] for v in self.session.get_inputs()}
            )[0]
            pooled = (states * mask[:, :, None]).sum(axis=1) / mask.sum(
                axis=1, keepdims=True
            )
            result.append(pooled / np.linalg.norm(pooled, axis=1, keepdims=True))
        vectors = np.concatenate(result).astype("<f4")
        if vectors.shape != (len(texts), 384) or not np.isfinite(vectors).all():
            raise ValueError("Invalid E5 embedding")
        return vectors

    def build(self, corpus):
        vectors = self.encode(corpus["texts"], "passage: ")
        return dict(
            model=REVISION,
            digest=corpus["digest"],
            values=base64.b64encode(vectors.tobytes()).decode(),
        )

    def load(self, data, digest, count):
        if data["digest"] != digest or data["model"] != REVISION:
            raise ValueError("Stale E5 index")
        raw = base64.b64decode(data["values"], validate=True)
        self.matrix = self.np.frombuffer(raw, dtype="<f4").reshape(count, 384)
        if not self.np.allclose(
            self.np.linalg.norm(self.matrix, axis=1), 1, atol=1.0e-4
        ):
            raise ValueError("Invalid E5 vector norms")

    def scores(self, query):
        return (self.matrix @ self.encode([query], "query: ")[0]).tolist()


def corpus(index):
    return dict(
        digest=index.digest,
        texts=[
            Path(n["manual"]).stem + " " + h + " " + body[:1500]
            for n, _, h, body in index.rows
        ],
    )


if __name__ == "__main__":
    action, folder = sys.argv[1:]
    if action == "fetch":
        fetch(Path(folder))
    elif action == "build":
        data = json.load(sys.stdin)
        encoder = Encoder(Path(folder))
        packed = encoder.build(data)
        encoder.load(packed, data["digest"], len(data["texts"]))
        json.dump(packed, sys.stdout)
    else:
        raise SystemExit("Use fetch or build")
