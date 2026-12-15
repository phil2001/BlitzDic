"""Local ASR worker. One JSON request on stdin, one JSON result on stdout.

Downloads are explicit. Transcription always uses already installed local files.
The desktop process owns cancellation by terminating this worker.

`--target-service` stays running and answers capture/insert requests line by
line (target_service.py), so no worker starts before a recording or insertion.

`--preload <engine> <directory>` loads that model before stdin is read, so a
worker started ahead of time answers the next request without loading delay.
The request still names its model; a different one is loaded as usual.
"""
import json
import os
import sys
import base64
import io
from pathlib import Path
from functools import lru_cache


@lru_cache(maxsize=2)
def load_whisper(directory):
    from faster_whisper import WhisperModel
    from cpu_threads import inference_threads
    # faster-whisper would use 4 threads; see cpu_threads.py.
    return WhisperModel(directory, device='cpu', compute_type='int8', local_files_only=True,
                        cpu_threads=inference_threads())


@lru_cache(maxsize=2)
def load_parakeet(directory):
    import onnx_asr
    import onnxruntime
    from cpu_threads import inference_threads
    # ONNX Runtime would use every physical core, including slow efficiency cores; see cpu_threads.py.
    sess_options = onnxruntime.SessionOptions()
    sess_options.intra_op_num_threads = inference_threads()
    return onnx_asr.load_model('nemo-parakeet-tdt-0.6b-v3', directory, quantization='int8',
                              sess_options=sess_options, providers=['CPUExecutionProvider'])


SHERPA_ENGINES = ('sherpa', 'sherpa-hotwords')


@lru_cache(maxsize=2)
def load_sherpa(directory, hotwords):
    """Parakeet in sherpa-onnx layout; with hotwords, beam search can favour listed terms."""
    import sherpa_onnx
    from cpu_threads import inference_threads
    root = Path(directory)
    options = {'decoding_method': 'greedy_search'}
    if hotwords:
        # Hotwords arrive per request (create_stream); the vocabulary turns them into tokens.
        options = {'decoding_method': 'modified_beam_search', 'max_active_paths': 4, 'hotwords_score': 1.5,
                   'modeling_unit': 'bpe', 'bpe_vocab': str(root / 'bpe.vocab')}
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(root / 'encoder.int8.onnx'), decoder=str(root / 'decoder.int8.onnx'),
        joiner=str(root / 'joiner.int8.onnx'), tokens=str(root / 'tokens.txt'),
        model_type='nemo_transducer', feature_dim=128, num_threads=inference_threads(),
        provider='cpu', **options)


class SherpaModel:
    """Gives a sherpa recognizer the recognize() interface the chunked loop below uses.

    Each chunk gets 0.5 s of silence before and after: without it Parakeet Medizin DE
    (Mediform) returned no text for speech that starts right at the first sample
    (1 of 10 test sentences; padding 0.25 s or more fixed it, other models unaffected).
    """
    PAD_SECONDS = 0.5

    def __init__(self, recognizer, hotwords, timed=False):
        self.recognizer, self.hotwords, self.timed = recognizer, hotwords, timed

    def with_timestamps(self):
        # Same token text and start times (seconds) as onnx-asr, so word_timing.py applies.
        return SherpaModel(self.recognizer, self.hotwords, True)

    def recognize(self, chunk, sample_rate):
        stream = None
        if self.hotwords:
            try:
                stream = self.recognizer.create_stream(self.hotwords)
            except Exception:
                stream = None  # A term the vocabulary cannot encode must not stop the dictation.
        if stream is None:
            stream = self.recognizer.create_stream()
        import numpy as np
        pad = np.zeros(int(self.PAD_SECONDS * sample_rate), dtype=np.float32)
        stream.accept_waveform(sample_rate, np.concatenate([pad, np.asarray(chunk, dtype=np.float32), pad]))
        self.recognizer.decode_stream(stream)
        if self.timed:
            from types import SimpleNamespace
            result = stream.result
            # Times relative to the chunk, not to the added silence.
            times = [max(0.0, float(at) - self.PAD_SECONDS) for at in result.timestamps]
            return SimpleNamespace(text=result.text, tokens=list(result.tokens), timestamps=times)
        return stream.result.text


PRESETS = {
    "whisper": {"repo": "Systran/faster-whisper-small", "engine": "whisper",
                "revision": "536b0662742c02347bc0e980a01041f333bce120"},
    # Third-party CTranslate2 conversion of primeline/whisper-large-v3-turbo-german; not bundled.
    "whisper-turbo-de": {"repo": "jimmymeister/whisper-large-v3-turbo-german-ct2", "engine": "whisper",
                         "revision": "cf135709e07f448230f9664393be5fe338d83ab3",
                         # Same values as licenses/speech-models.json (checked by test/speech.test.js).
                         "sha256": {
                             "config.json": "b0253ea6c0d3bea6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e",
                             "model.bin": "5cbf337ed600d7c58100c131943827350ae866dfabdfb4c0ae80ef44bfe6d6e2",
                             "preprocessor_config.json": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
                             "tokenizer.json": "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd",
                             "vocabulary.json": "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1",
                         }},
    # Converted at build time (scripts/setup-parakeet-models.py); nothing to download here.
    "parakeet-ultra": {"engine": "sherpa"},
    "parakeet-ultra-hotwords": {"engine": "sherpa-hotwords"},
    "parakeet-medical-de": {"engine": "sherpa"},
}


def verify_files(root, expected):
    """A downloaded model is only kept when every file matches the pinned SHA-256.

    The marker file tells the app the download is complete; an interrupted one has none.
    """
    import hashlib
    marker = root / '.blitzdic-verified'
    marker.unlink(missing_ok=True)
    for name, digest in expected.items():
        sha = hashlib.sha256()
        with open(root / name, 'rb') as file:
            for block in iter(lambda: file.read(1 << 20), b''):
                sha.update(block)
        if sha.hexdigest() != digest:
            for other in expected:
                (root / other).unlink(missing_ok=True)
            raise ValueError(f'Prüfsumme stimmt nicht: {name}. Download verworfen, bitte erneut versuchen.')
    marker.write_text('ok\n', encoding='utf-8')


def preload(engine, directory):
    """Warm the cache key that run() uses for the same request directory."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    root = str(Path(directory).resolve())
    if engine == 'whisper':
        load_whisper(root)
    elif engine == 'parakeet':
        load_parakeet(root)
    elif engine in SHERPA_ENGINES:
        load_sherpa(root, engine == 'sherpa-hotwords')
    else:
        raise ValueError("Unbekannte Spracherkennungs-Engine.")


def target_action(request):
    """Capture the focused field, insert into it or check spelling; single-use or via --target-service."""
    if request['action'] == 'spell-check':
        from uia_target import misspelled
        return misspelled(request.get('words'), request.get('language'))
    from windows_target import capture, insert, foreground_app
    if request['action'] == 'capture-target':
        executable = foreground_app()
        target = capture(website=request.get('website') is True, scope=request.get('scope'))
        same_app = foreground_app() == executable
        return {'target': target, 'reason': capture.reason if not target else '',
                'executable': executable if same_app else '',
                'websiteHost': capture.website_host if same_app else None}
    return insert(request.get('target'), request.get('text'))


def run(request):
    from language_options import prepare_language
    request = prepare_language(request)
    if request['action'] == 'transcribe-meeting':
        from dual_meeting import run as transcribe_meeting
        return transcribe_meeting(request, run)
    if request['action'] in ('wait-shortcut-release', 'validate-hold-shortcuts'):
        from keyboard_hold import run as hold_keys
        return hold_keys(request)
    if request['action'] == 'transcribe-speakers':
        from meeting_asr import run as transcribe_speakers
        return transcribe_speakers(request, run)
    if request['action'] == 'diarize':
        from diarization import run as diarize
        return diarize(request)
    if request['action'] in ('capture-target', 'insert-text', 'spell-check'):
        return target_action(request)
    root = Path(request["modelDirectory"]).resolve()
    preset = PRESETS.get(request.get("preset"))
    engine = preset["engine"] if preset else request.get("engine")
    if engine not in ("whisper", "parakeet") + SHERPA_ENGINES:
        raise ValueError("Unbekannte Spracherkennungs-Engine.")
    if request["action"] == "download":
        from huggingface_hub import snapshot_download
        repo = preset.get("repo") if preset else request.get("repository")
        if not repo:
            raise ValueError("Dieses Modell wird beim Erstellen der App umgewandelt und nicht heruntergeladen.")
        patterns = (["config.json", "model.bin", "tokenizer.json", "vocabulary.*", "preprocessor_config.json"]
                    if engine == "whisper" else
                    ["config.json", "vocab.txt", "encoder-model.int8.onnx", "decoder_joint-model.int8.onnx"])
        (root / '.blitzdic-verified').unlink(missing_ok=True)  # Until this download is verified.
        snapshot_download(repo, local_dir=str(root), allow_patterns=patterns,
                          revision=preset["revision"] if preset else request.get("revision"))
        if preset and preset.get("sha256"):
            verify_files(root, preset["sha256"])
        return {"installed": True, "directory": str(root), "repository": repo}
    if request["action"] != "transcribe":
        raise ValueError("Unbekannte Aktion.")
    if not root.is_dir():
        raise ValueError("Bitte zuerst das Sprachmodell herunterladen.")
    audio = (io.BytesIO(base64.b64decode(request['audioBase64'], validate=True))
             if request.get('audioBase64') else str(Path(request['audioPath']).resolve(strict=True)))
    # Never download models or transmit audio during recognition.
    os.environ["HF_HUB_OFFLINE"] = "1"
    if engine == "whisper":
        model = load_whisper(str(root))
        timed = request.get('wordTimestamps') is True
        from language_options import whisper_language_options
        language_options = whisper_language_options(request)
        if language_options['language'] not in (None, 'en') and not model.model.is_multilingual:
            raise ValueError('Dieses Whisper-Modell unterstützt nur Englisch. Englisch wählen oder ein mehrsprachiges Modell verwenden.')
        segments, info = model.transcribe(audio, **language_options,
                                          vad_filter=True, condition_on_previous_text=False,
                                          word_timestamps=timed)
        items, words = [], []
        for segment in segments:
            items.append({'start': segment.start, 'end': segment.end, 'text': segment.text.strip()})
            if timed:
                words.extend({'text': word.word.strip(), 'start': float(word.start), 'end': float(word.end)}
                             for word in (segment.words or []) if word.word.strip())
        return {"text": " ".join(s["text"] for s in items), "segments": items, "language": info.language,
                **({'words': words} if timed else {})}
    import numpy as np
    from audio_decode import decode_audio
    waveform, rate = decode_audio(audio)
    timed = request.get('wordTimestamps') is True
    if engine in SHERPA_ENGINES:
        from language_options import hotwords
        terms = hotwords(request) if engine == 'sherpa-hotwords' else ''
        model = SherpaModel(load_sherpa(str(root), engine == 'sherpa-hotwords'), terms)
    else:
        model = load_parakeet(str(root))
    # Bound encoder memory. Prefer a quiet boundary near 20 seconds.
    items, words = [], []
    if timed:
        model = model.with_timestamps()
    start = 0
    while start < len(waveform):
        end = min(start + 20 * rate, len(waveform))
        if end < len(waveform):
            candidates = range(start + 17 * rate, end, max(1, rate // 10))
            end = min(candidates, key=lambda i: float(np.mean(waveform[i:i + rate // 10] ** 2)))
        chunk = waveform[start:end]
        if len(chunk) and float(np.max(np.abs(chunk))) > 0.001:
            result = model.recognize(chunk, sample_rate=rate)
            if timed:
                from word_timing import token_words
                text = result.text
                words.extend(token_words(result.tokens, result.timestamps, len(chunk) / rate, start / rate))
            else:
                text = result
            items.append({"start": start / rate, "end": end / rate, "text": text.strip()})
        start = end
    return {"text": " ".join(s["text"] for s in items), "segments": items, "language": None,
            **({'words': words} if timed else {})}


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ['--escape-control']:
            from escape_control import serve
            serve()
            sys.exit(0)
        if sys.argv[1:] == ['--output-mute']:
            from output_mute import serve
            serve()
            sys.exit(0)
        if sys.argv[1:] == ['--target-service']:
            import windows_target, uia_target  # Load before the first request.
            try:
                uia_target.prepare_spelling()  # Term-correction guard, started ahead of use.
            except Exception:
                pass  # Reported on the first spell check; capture and insertion still work.
            from target_service import serve
            serve(target_action)
            sys.exit(0)
        if sys.argv[1:] == ['--output-mute-status']:
            from output_mute import Endpoint
            endpoint = Endpoint()
            try:
                print(json.dumps({'muted': endpoint.muted()}))
            finally:
                endpoint.close()
            sys.exit(0)
        # Libraries may log to stdout; reserve stdout for the IPC response.
        from contextlib import redirect_stdout
        if len(sys.argv) == 4 and sys.argv[1] == '--preload':
            try:
                with redirect_stdout(sys.stderr):
                    preload(sys.argv[2], sys.argv[3])
            except Exception as error:
                # Not fatal: the request below loads again and reports its own error.
                print(f'Vorladen fehlgeschlagen: {error}', file=sys.stderr)
        # PyInstaller can ignore PYTHONIOENCODING and inherit a Windows code
        # page. Electron always sends UTF-8 JSON, including paths and dictation.
        request = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        with redirect_stdout(sys.stderr):
            result = run(request)
        print(json.dumps(result, ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
        sys.exit(1)
