"""Build models/whisper-turbo-de: primeLine Whisper large-v3-turbo German as CTranslate2 int8.

The app computes Whisper in int8 anyway (worker.py, compute_type='int8'), so storing int8
halves the size (about 0.8 GB instead of 1.6 GB) without changing recognition; that keeps
the installer below the NSIS limit of about 2 GB. primeLine publishes no tokenizer.json,
which faster-whisper needs offline; it is written from primeLine's own tokenizer.
Run in its own environment:

  uv venv .runtime/whisper-export --python 3.12
  uv pip install --python .runtime/whisper-export --index-url https://download.pytorch.org/whl/cpu torch==2.15.0
  uv pip install --python .runtime/whisper-export -r scripts/whisper-export.requirements.txt
  .runtime/whisper-export/Scripts/python.exe -I scripts/setup-whisper-models.py

The result is checked against licenses/speech-models.json (scripts/verify-models.mjs).
"""
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from ctranslate2.converters import TransformersConverter
from transformers import AutoTokenizer

ROOT = Path(__file__).resolve().parent.parent
REPO, REVISION = 'primeline/whisper-large-v3-turbo-german', '9e7012dad9247f07553aac8a99c4d50ad7c3d36d'
DIRECTORY = 'whisper-turbo-de'


def main():
    manifest = json.loads((ROOT / 'licenses' / 'speech-models.json').read_text(encoding='utf-8'))
    with tempfile.TemporaryDirectory(prefix='blitzdic-whisper-') as temporary:
        work = Path(temporary) / DIRECTORY
        TransformersConverter(REPO, copy_files=['preprocessor_config.json'], revision=REVISION).convert(
            str(work), quantization='int8')
        AutoTokenizer.from_pretrained(REPO, revision=REVISION).backend_tokenizer.save(str(work / 'tokenizer.json'))
        # CTranslate2 writes these in text mode, so on Windows with CRLF; the manifest holds the LF form.
        for name in ('config.json', 'vocabulary.json'):
            path = work / name
            path.write_bytes(path.read_bytes().replace(b'\r\n', b'\n'))
        target = ROOT / 'models' / DIRECTORY
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(work, target)
    for name, expected in manifest[DIRECTORY]['sha256'].items():
        actual = hashlib.sha256((target / name).read_bytes()).hexdigest()
        if actual != expected:
            raise SystemExit(f'SHA-256 weicht ab: {DIRECTORY}/{name} ({actual}). Versionen in '
                             'scripts/whisper-export.requirements.txt prüfen.')
    print('Bereit und geprüft:', target)


if __name__ == '__main__':
    main()
