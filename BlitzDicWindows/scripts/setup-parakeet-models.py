"""Download the pinned Parakeet sources and build the bundled sherpa-onnx models.

models/parakeet-ultra-sherpa  Parakeet Ultra (Moondream) for "Parakeet Ultra" and "… mit Fachbegriffliste"
models/parakeet-medical-de    Mediform/parakeet-medical-de
models/parakeet-neuro-de      NeurologyAI/neuro-parakeet-mlx (gated: accept its terms, set HF_TOKEN)

Neither is published in sherpa-onnx layout, so scripts/export-parakeet-weights.py
puts their weights into the sherpa-onnx export of NVIDIA Parakeet v3. Needs about
12 GB RAM and 15 GB temporary disk space. Run in its own environment:

  uv venv .runtime/parakeet-export --python 3.12
  uv pip install --python .runtime/parakeet-export -r scripts/parakeet-export.requirements.txt
  .runtime/parakeet-export/Scripts/python.exe -I scripts/setup-parakeet-models.py

The result is checked against licenses/speech-models.json (scripts/verify-models.mjs).
"""
import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
from pathlib import Path

from huggingface_hub import hf_hub_download

ROOT = Path(__file__).resolve().parent.parent
SHERPA_BASE = ('csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3', 'efc50ef64e15cfa5dbe63839e997725971181cc7',
               ['encoder.onnx', 'encoder.weights', 'decoder.onnx', 'joiner.onnx', 'tokens.txt', 'bpe.vocab'])
MLX_BASE = ('mlx-community/parakeet-tdt-0.6b-v3', 'ed2b7e8c15f9aaa0b5772e2efb986255eaef7e15')
# Tuned weights in MLX layout, and where that is a rounded copy, the original (values used).
MODELS = {
    # Moondream publishes float16 in its own naming; the MLX copy (bfloat16) supplies the layout.
    'parakeet-ultra-sherpa': (('selcukkubur/parakeet-ultra-mlx', '843a86eec74231585f784ae75c610b1884c47d9a'),
                              ('moondream/parakeet-ultra', '73175eb7aeb0d82f1e2a6b53b3aabc10a90bcd0b')),
    'parakeet-medical-de': (('Mediform/parakeet-medical-de', 'a0a2d335c5d8620ee5dee5acc615e6f8ae77bc13'), None),
    # Gated (terms accepted on huggingface.co): huggingface_hub reads the token from HF_TOKEN.
    'parakeet-neuro-de': (('NeurologyAI/neuro-parakeet-mlx', '4eac73b7ca1eec6ac928ab0a16ec19621a505a41'), None),
}
SHIPPED = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt', 'bpe.vocab']


def fetch(repo, revision, name, cache):
    return Path(hf_hub_download(repo, name, revision=revision, cache_dir=str(cache)))


def main():
    spec = importlib.util.spec_from_file_location('export', ROOT / 'scripts' / 'export-parakeet-weights.py')
    export = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(export)
    manifest = json.loads((ROOT / 'licenses' / 'speech-models.json').read_text(encoding='utf-8'))
    only = set(sys.argv[1:]) or set(MODELS)
    with tempfile.TemporaryDirectory(prefix='blitzdic-parakeet-') as temporary:
        cache = Path(temporary) / 'cache'
        base = Path(temporary) / 'sherpa-base'
        base.mkdir()
        repo, revision, files = SHERPA_BASE
        for name in files:
            shutil.copy(fetch(repo, revision, name, cache), base / name)
        base_weights = fetch(*MLX_BASE, 'model.safetensors', cache)
        for directory, (tuned_source, original_source) in MODELS.items():
            if directory not in only:
                continue
            tuned = fetch(*tuned_source, 'model.safetensors', cache)
            original = fetch(*original_source, 'model.safetensors', cache) if original_source else None
            work = Path(temporary) / directory
            export.main('sherpa', str(base), str(base_weights), str(tuned), str(work),
                        str(original) if original else None)
            target = ROOT / 'models' / directory
            if target.exists():
                shutil.rmtree(target)
            target.mkdir(parents=True)
            for name in SHIPPED:
                shutil.copy(work / name, target / name)
            shutil.rmtree(work)
            for name, expected in manifest[directory]['sha256'].items():
                actual = hashlib.sha256((target / name).read_bytes()).hexdigest()
                if actual != expected:
                    raise SystemExit(f'SHA-256 weicht ab: {directory}/{name} ({actual}). Versionen in '
                                     'scripts/parakeet-export.requirements.txt prüfen.')
            print('Bereit und geprüft:', target)


if __name__ == '__main__':
    main()
