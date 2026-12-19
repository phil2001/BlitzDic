# Local speech recognition

German user guide: [Systemvoraussetzungen für Whisper und Parakeet Ultra](../SYSTEMVORAUSSETZUNGEN.md).

Development setup (Windows x64, uv installed):

First prepare the private clean-FFmpeg wheel as described in
[BUILD_FFMPEG.md](../licenses/native/BUILD_FFMPEG.md).

```powershell
./scripts/setup-speech.ps1
```

The environment is project-local under `.runtime`. `requirements.lock.txt`
records the tested dependency versions. The private PyAV build uses 16.0.1+blitzdic.1
and FFmpeg 8.0.3. Its Python API is pinned to upstream 16.0.1: version
19.0.2 removed an argument used by faster-whisper 1.2.1 and failed decoding.

Build Whisper Turbo German (CTranslate2 int8) in a separate environment:

```powershell
uv venv .runtime/whisper-export --python 3.12
uv pip install --python .runtime/whisper-export --index-url https://download.pytorch.org/whl/cpu torch==2.15.0
uv pip install --python .runtime/whisper-export -r scripts/whisper-export.requirements.txt
.runtime/whisper-export/Scripts/python.exe -I scripts/setup-whisper-models.py
```

Build the Parakeet models (Ultra, Medizin DE, Neurologie DE) in a separate
environment; they are converted, not downloaded as is. About 12 GB RAM, 18 GB
temporary space. Neurologie DE is gated: accept its terms on Hugging Face and set
`HF_TOKEN` to a read token first. One model alone: append its folder name
(`… setup-parakeet-models.py parakeet-neuro-de`).

```powershell
uv venv .runtime/parakeet-export --python 3.12
uv pip install --python .runtime/parakeet-export -r scripts/parakeet-export.requirements.txt
.runtime/parakeet-export/Scripts/python.exe -I scripts/setup-parakeet-models.py
node scripts/verify-models.mjs
```

### Speech model presets

| Preset | Engine | Folder | In installer |
|---|---|---|---|
| `parakeet-ultra-hotwords` (default) | sherpa-onnx, beam search + hotwords | `parakeet-ultra-sherpa` | yes |
| `parakeet-ultra` | sherpa-onnx, greedy | `parakeet-ultra-sherpa` | yes (same files) |
| `parakeet-medical-de` | sherpa-onnx, greedy | `parakeet-medical-de` | yes |
| `parakeet-neuro-de` | sherpa-onnx, greedy | `parakeet-neuro-de` | yes |
| `whisper-turbo-de` | faster-whisper, int8 | `whisper-turbo-de` | yes |

Whisper Small was replaced by Whisper Turbo German (saved choice `whisper` moves to
it). All models are bundled; the download path for presets marked `download` stays
for later use, with SHA-256 check and a `.blitzdic-verified` marker.

Hotwords (`language_options.hotwords`): own terms and the written form of own
replacements always; with Medizinisches Deutsch also the profile's list of common
diagnoses and drugs. A short list on purpose: every listed term pulls similar-sounding
words toward it. `hotwords_score` is 1.5, sherpa-onnx's default; not tuned yet.
The engine `parakeet` (onnx-asr) remains for own model folders.

Transcription accepts `action: transcribe`, the same preset/directory and an
`audioPath`. Whisper handles file decoding through PyAV. Parakeet currently
uses the shared PyAV decoder for local audio formats, mixes channels to mono, and splits
long audio near quiet boundaries between 17 and 20 seconds. This segmentation
is not speaker diarization and needs long-form quality evaluation.
Internal speaker turns are written as PCM16 WAV by the Python standard library.
The runtime no longer needs SoundFile, libsndfile, CFFI or pycparser. Advertised
file formats continue to be decoded by the shared PyAV path.

Transcription sets Hugging Face offline mode and uses local model files;
there is no remote recognition fallback. Both engines currently run on CPU.
Both engines use one thread per physical core, at most 8 (`cpu_threads.py`);
faster-whisper alone would use 4, ONNX Runtime every physical core including
slow efficiency cores. On a hybrid laptop CPU this made a 66-second dictation
about 40 % (Whisper) and 27 % (Parakeet) faster; see SYSTEMVORAUSSETZUNGEN.md.
`BLITZDIC_CPU_THREADS` (1–64) overrides the choice for measurements. The worker
keeps normal process priority: a lower one could make Windows prefer efficiency
cores and slow recognition.
Downloaded presets are pinned to the tested repository commits in worker.py.

### Preloaded worker

`worker.py --preload <engine> <directory>` loads that model before reading its
single request from stdin. The app (`WarmSpeech` in `src/speech.js`) keeps at
most one such worker for the selected model, so a dictation does not wait for
process start and model loading. It is started at app start, after a settings
change, when a recording starts and after each transcription ends. It is never
started while a transcription is running: no second loaded model and no
competing CPU load. The worker stays loaded while unused (the practice PCs have
at least 16 GB); it holds the model in memory, about 1 GB, not yet measured
separately. Because every worker ends after its one request, this memory does
not grow over time. `WarmSpeech` accepts an `idleMs` limit if a PC ever needs it.
A request for another model starts a cold worker as before. Only transcription
actions use the preloaded worker. Cancellation still ends the worker that
handles the request. A failed preload is not fatal; the request loads again and
reports its error.

The installed app registers itself in the user's Windows autostart
(`HKCU\...\Run`, value `BlitzDic`, argument `--autostart`). Started that way it
opens no window and stays in the tray, so shortcuts and the loaded model are
ready after login. Settings → „Mit Windows starten“ (default on) switches this.
A deactivation in Task Manager or Windows Settings is respected; only switching
the setting itself changes it. The uninstaller removes the entry, an update keeps
it (`installer/autostart.nsh`). Development runs never register autostart.

New installations default to Parakeet Ultra with „Medizinisches Deutsch“: in the
term test (SYSTEMVORAUSSETZUNGEN.md) it was the fastest and, with term correction,
the most accurate choice. Saved settings keep the model chosen earlier.

### Term correction

`src/term-correction.js` corrects near-miss technical terms in the main process
after recognition, for both engines, before rewriting, insertion and history.
Speech models mostly miss a rare term by one or two letters („Apexaban“,
„Metoprool“); such a word is replaced by the listed term. Sources: the user's own
terms (always, spelling wins) and, for „Medizinisches Deutsch“ only, the shipped
dictionary `src/medical-terms-de.txt` (about 1,800 terms). Settings →
„Fachbegriffe automatisch korrigieren“ (default on) switches it off. Every change
is listed under the text („Apexaban → Apixaban“) and stored with the history
entry; meetings report the count. Live notes use the corrected text.

A dictionary alone is not enough: on 424,000 words of correctly spelled German
Wikipedia text (medical and general articles) the first version would have made
1,434 changes, for example „Infektion“ → „Inspektion“ and „Skepsis“ → „Sepsis“.
Hence these rules, chosen to rather miss a correction than make a wrong one:

- **Spelling guard:** a word is only replaced when the Windows spell checker
  (the dictionaries Windows itself uses; Austrian German first) also reports it
  as misspelled in every capitalization. It knows most medical words, so
  „Infektion“ or „Nephropathie“ stay, while „Apexaban“ is rejected. Without a
  German spell checker nothing is changed and the result says so. Two correctly
  spelled words are joined only into exactly a listed term („Vorhof flimmern“).
- Only words of at least 7 letters that are not listed in any inflected form
  (German endings such as -e, -en, -es are accepted), never words with two
  capitals (acronyms).
- Normalized edit distance: at most one edit per five letters (similarity 0.8).
- The last two letters must match, so the word form stays: „bronchoskopisch“
  never becomes „Bronchoskopie“. Inflected near-misses („Apexabans“) stay.
- Two listed terms equally close: no change.
- Two unknown neighboring words are joined only if the result is nearly exact,
  never a listed word with its neighbor.
- Lower-case terms (adjectives) are capitalized only at the start of a sentence.
- Dictionary lines starting with `!` protect a word without making it a result.
  Medical counterparts must be listed together (Hyper-/Hypokaliämie,
  Dysphagie/Dysphasie, Ab-/Adduktion), and so must spelling variants
  (-graphie/-grafie, c/k/z), otherwise a correct word could be turned into its
  listed neighbor. `test/term-correction.test.js` checks the known pairs.

With all rules the same text gets 16 changes: 7 genuine typos in Wikipedia fixed
(„Dapagloflizin“, „Terbulatin“), 6 English words germanized („pancreatitis“) and
3 wrong changes of rare words („Cypermethrin“ → „Permethrin“), about one per
140,000 words.

The spell checker runs as `blitzdic-uia.exe --spell-service` (`uia_target.cs`),
started by the persistent target service with the app and asked only when a
correction is proposed: about 5–100 ms instead of half a second for a helper
start. `scripts/test-spell-service.ps1` checks it. A letter-pair index keeps the dictionary search fast: 20,000 different
words take about 0.1 s.

## Verified on 2026-10-31

Windows System.Speech generated this fixture locally:
“This is a local speech recognition test. The meeting starts tomorrow at nine.”
Both engines recognized the key phrases through the Node-to-Python IPC path.
Whisper took about 3.5 seconds and Parakeet about 7 seconds including process
startup/model loading. This is a smoke test, not an accuracy benchmark.

To repeat, generate `.runtime/test-speech.wav` using System.Speech, then:

```powershell
$env:BLITZDIC_ASR_TEST = '1'
npm.cmd test
```

Both actual-model tests passed. Without the environment
variable, the actual-model tests are explicitly skipped. Each preset also has a
preloaded-worker variant that reports cold and preloaded time as a test
diagnostic; `BLITZDIC_TEST_RUNTIME` can point it at the frozen worker. Synthetic microphone capture and bundled packaged inference have since passed. Physical microphone tests, German accuracy evaluation, GPU operation and a clean installation test remain pending.

## Installed-app hotkey checks

`worker.py --output-mute` serves acknowledged NDJSON mute leases. It changes only
the mute switch of the default multimedia rendering endpoint, holds that exact
endpoint until restoration, and preserves an already-muted device. EOF restores
an owned change. `--output-mute-status` only queries its current mute state.
`scripts/test-output-mute.py` exercises fake endpoints, including partial failures,
device changes and EOF; it never changes Windows audio. `node
scripts/verify-output-mute-ui.mjs` uses a headless renderer with fake IPC/recorder
to check settings and meeting/dictation routing without desktop focus or audio
access. This renderer fixture does not prove actual Main IPC or native mutation.

`node scripts/verify-website-settings.mjs` checks real renderer/IPC/DPAPI storage,
canonical host persistence, invalid edits, concurrent settings saves and clearing
rules. It saves screenshots in a new `.runtime/website-settings-artifacts-*`
directory. Run it separately from foreground browser tests, because its own
visible Electron windows can take focus.

`scripts/verify-website-modes.mjs` uses a fresh owned Chrome or Edge profile and
an isolated HTTP fixture. `BLITZDIC_BROWSER=edge` selects Edge. It checks the
focused document host, URL-shaped editable text and cross-origin frames without
reading an unrelated foreground window. `BLITZDIC_WEBSITE_E2E=1` additionally
checks actual ASR, website/app precedence, explicit shortcuts and the no-LLM
fallback. Choose `BLITZDIC_TEST_PRESET=parakeet-ultra` and
`BLITZDIC_TEST_HOLD=1` for Parakeet with hold-to-dictate. Optional executable
overrides are `BLITZDIC_TEST_EXECUTABLE` and
`BLITZDIC_TEST_SPEECH_EXECUTABLE`. `BLITZDIC_TEST_WAIT_FOR_FOCUS=1` waits up to
30 minutes for manual focus; leave its exact fixture window active until it
closes. It generates only owned test keystrokes after foreground ownership checks.

The host bridge follows the exact focused UIA element's document ancestors,
reads the document's LegacyIAccessible URL property and returns only its host.
It does not inspect the address bar, arbitrary browser text or screen positions.
Unavailable metadata falls back to the program rule. Run
`powershell.exe -NoProfile -File scripts/test-uia-compile.ps1` to compile the
bridge without inspecting any application. Native browser acceptance remains
separate from this compilation check.

`scripts/test-uia-scope.ps1` also verifies early rejection of an impossible
window/signature without querying application elements. `scripts/test-target-scope.py`
checks the actual worker's malformed/mismatched window scopes. Website tests pass
their owned HWND and browser PID through capture requests, including the tested
app's capture subprocess. UIA and classic insertion reject a changed foreground
window before reading another field. Existing document/selection/modifier guards
remain in place. Optional `BLITZDIC_UIA_TRACE=1` logs phase names and elapsed time,
never field text or URLs; the website verifier forwards these diagnostics.

`scripts/verify-hotkey.mjs` can target the installed app through
`BLITZDIC_TEST_EXECUTABLE`. Set `BLITZDIC_TEST_APP_RULE=1` to check that the
foreground editor's `electron.exe` rule selects the clean mode, sends the expected
rewrite prompt to an isolated loopback fixture, inserts its response and records
the chosen mode in encrypted history. Set `BLITZDIC_TEST_EXPLICIT_MODE=calm` to
check that Ctrl+Shift+3 preserves an explicit choice over that rule. This fixture
tests routing and insertion, not the quality of a real LLM.

The default resident key helper refuses input unless the exact owned test window
is foreground. `BLITZDIC_TEST_EXTERNAL_INPUT=1` instead waits for actual shortcut
input in that editor and prints the required chord. Focus the test textarea at its
end before starting; the synthetic microphone is supplied by the test fixture.
Both the Whisper/rule-selected mode and Parakeet/explicit-mode checks passed on
2026-11-01 against installed 0.3.6, with Windows input supplied through Computer Use.

`BLITZDIC_TEST_INDICATOR=1` additionally checks the visible recording indicator
and captures the actual Windows foreground handle while it is displayed. The
handle must still match the owned external editor. The indicator must disappear
after recording stops. This opt-in check requires source/packaged 0.3.8 or later;
the older installed 0.3.6 has no recording indicator. `BLITZDIC_TEST_FIT=1` also
checks the lowercase sentence continuation in the English test fixture.

For real speaker naming and encrypted reload, run `scripts/verify-meeting-audio.mjs`
with `BLITZDIC_TEST_DIARIZE=1` and `BLITZDIC_TEST_RENAME=1`. It exercises both
bundled ASR engines unless `BLITZDIC_TEST_PRESET` selects one, names the detected
speaker in the last section and verifies both the original IDs and the separately
stored name after reopening the saved meeting. This requires source/packaged 0.3.9
or later; use `BLITZDIC_TEST_EXECUTABLE` for the packaged executable.

## Hold-shortcut development checks

Source 0.3.10-dev.0 adds `BLITZDIC_TEST_HOLD=1` to verify-hotkey.mjs. The resident
test helper holds only its own injected Ctrl+Shift+number chord until release;
it refuses to press keys unless the exact owned test editor is foreground or if
those keys were already pressed. It always releases its own keys at EOF/cleanup.
Use `BLITZDIC_TEST_EXTERNAL_INPUT=1` for actual manually supplied hold/release input.
The packaged native hold and toggle flows passed with both bundled engines on
2026-11-01 using Windows keydown/up injection and a synthetic microphone. This
does not replace hardware-keyboard, physical-microphone or clean-VM testing.

`node --test test/hold-shortcuts.test.js` covers repeat, early release, cancellation,
stale workers and shutdown with controlled promises. `scripts/test-hold-keys.py`
checks Windows accelerator parsing and simulated key-state transitions using only
the standard library; CI runs it on Windows. The frozen worker actions
`validate-hold-shortcuts` and `wait-shortcut-release` are bundled. A non-held chord
query proves packaging and API availability, not physical key delivery.

## Escape development checks

Source 0.3.10-dev.1 adds scoped Escape control. Escape stops a recording and
transcribes it; during ASR or rewriting it cancels the operation. The separate
`--escape-control` worker accepts JSON-line `{id, active}` commands and acknowledges
hook state. Only Escape is consumed while a workflow is active; other keys are
passed through without recording them. An owned Escape key-up is completed even
if the workflow ends while that key is held. Pipe closure/app shutdown removes
the hook. Hook callbacks enqueue events; stdin/stdout I/O runs on other threads.

`scripts/test-escape-control.py` covers repeat/preheld/key-up ownership and actual
native arm/disarm/EOF. Set `BLITZDIC_TEST_RUNTIME` to a frozen worker executable to
repeat the native lifecycle check there. Node tests additionally cover generations,
worker failure and shutdown. CI runs both sets.

Set `BLITZDIC_TEST_ESCAPE=1` for the guarded hotkey test to stop with native Escape
and verify that idle Escape reaches the external editor again. Combine it with
`BLITZDIC_TEST_HOLD=1` to press Escape while the helper still holds its shortcut.
`BLITZDIC_TEST_ESCAPE_CANCEL=1` adds an intentionally pending loopback rewrite and
cancels it with a second Escape; history and editor must stay empty/unchanged.
Use `BLITZDIC_TEST_ESCAPE_CANCEL_ASR=1` instead to cancel during actual local ASR.
`BLITZDIC_TEST_WAIT_FOR_FOCUS=1` optionally waits up to ten minutes for the exact
owned foreground editor. It does not relax any foreground or preheld-key guard.

## Attribution

Whisper Turbo German: primeLine fine-tune (Apache-2.0) of OpenAI Whisper
large-v3-turbo (MIT), converted to CTranslate2 int8 by
`scripts/setup-whisper-models.py`; faster-whisper runtime. The installer
preserves both license texts in `licenses/speech-models`.
Parakeet Ultra and Parakeet Medical DE: NVIDIA base model (CC-BY-4.0) with
Moondream (CC-BY-4.0), Mediform (Apache-2.0) or NeurologyAI (CC-BY-4.0) post-training. Neither is published
in sherpa-onnx layout; `scripts/setup-parakeet-models.py` puts their weights into
the sherpa-onnx export of Parakeet v3 by csukuangfj (CC-BY-4.0) and quantizes to
INT8. Runtime: sherpa-onnx / ONNX Runtime. Whisper large-v3-turbo German
(primeLine, Apache-2.0) is converted to CTranslate2 int8 at build time.
The installer build verifies the exact model files against the pinned
SHA-256 manifest, which is included as `Speech-model-provenance.json`.
Model source and license links:

- https://huggingface.co/openai/whisper-large-v3-turbo
- https://github.com/openai/whisper/blob/86098128c0b4f24f0e2aa2994de830614b474227/LICENSE
- https://www.apache.org/licenses/LICENSE-2.0.txt
- https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
- https://huggingface.co/moondream/parakeet-ultra
- https://huggingface.co/Mediform/parakeet-medical-de
- https://huggingface.co/NeurologyAI/neuro-parakeet-mlx
- https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3
- https://huggingface.co/primeline/whisper-large-v3-turbo-german
- https://creativecommons.org/licenses/by/4.0/
