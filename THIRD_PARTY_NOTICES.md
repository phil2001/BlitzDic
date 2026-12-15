# Drittanbieter und Modellherkunft

BlitzDic basiert auf MIT-lizenziertem Code der Blitztext contributors.
Copyright-Hinweise bleiben in LICENSE erhalten; die Git-Historie dokumentiert
übernommene Schreibmodi und Anbieterprotokolle.

## In der Windows-Ausgabe verwendete Sprachmodelle

- OpenAI Whisper Small, MIT: https://github.com/openai/whisper
- CTranslate2-Konvertierung von Systran, MIT:
  https://huggingface.co/Systran/faster-whisper-small
- Die von Systran referenzierte Transformers-Ausgabe von Whisper Small
  ist auf der Modellseite als Apache-2.0 gekennzeichnet.
  https://huggingface.co/openai/whisper-small
- NVIDIA Parakeet TDT 0.6B v3 als Grundlage, CC-BY-4.0:
  https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
- Moondream Parakeet Ultra, Nachtraining, CC-BY-4.0:
  https://huggingface.co/moondream/parakeet-ultra
- Mediform Parakeet Medical DE, medizinisches Nachtraining, Apache-2.0:
  https://huggingface.co/Mediform/parakeet-medical-de
- sherpa-onnx-Export von Parakeet v3 (k2-fsa, csukuangfj), CC-BY-4.0, als Vorlage
  für Ultra und Mediform: https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3
- MLX-Ausgaben, nur zum Zuordnen der Gewichte beim Erstellen verwendet:
  https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3 und
  https://huggingface.co/selcukkubur/parakeet-ultra-mlx
- CC-BY-4.0: https://creativecommons.org/licenses/by/4.0/
- Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0

Parakeet Ultra und Parakeet Medizin DE werden beim Erstellen der App mit
`BlitzDicWindows/scripts/setup-parakeet-models.py` umgewandelt: Die Gewichte der
genannten Modelle ersetzen die Gewichte des sherpa-onnx-Exports, anschließend
INT8-Quantisierung. Die Gewichte selbst bleiben unverändert. Whisper Small wird
unverändert gebündelt.

## Auf Wunsch heruntergeladenes Sprachmodell

- primeLine Whisper large-v3-turbo German, Apache-2.0:
  https://huggingface.co/primeline/whisper-large-v3-turbo-german
- CTranslate2-Konvertierung von jimmymeister, Apache-2.0:
  https://huggingface.co/jimmymeister/whisper-large-v3-turbo-german-ct2

Es ist nicht im Installer enthalten und wird erst nach Klick auf „Modell
herunterladen“ von Hugging Face geladen (festgelegter Stand, SHA-256 geprüft).

Es besteht keine behauptete Unterstützung oder Empfehlung durch die genannten
Herausgeber.

## Medizinisches Wörterbuch der Fachbegriff-Korrektur

`BlitzDicWindows/src/medical-terms-de-generated.txt` ist eine Liste einzelner Wörter, erzeugt mit
`BlitzDicWindows/scripts/build-medical-lexicon.py`. Kodes, Gliederung und Texte der Werke sind
nicht enthalten. Quellen:

- ICD-10-GM Version 2026 und OPS Version 2027, Systematische Verzeichnisse, herausgegeben vom
  Bundesinstitut für Arzneimittel und Medizinprodukte (BfArM) im Auftrag des Bundesministeriums
  für Gesundheit unter Beteiligung der Arbeitsgruppe ICD des Kuratoriums für Fragen der
  Klassifikation im Gesundheitswesen (KKG). Die ICD-10-GM beruht auf der ICD-10 der WHO
  (© Weltgesundheitsorganisation 1992) und der ICD-10-AM (© Commonwealth of Australia 1998).
  https://www.bfarm.de
- Deutscher MeSH 2026, © ZB MED – Informationszentrum Lebenswissenschaften, CC-BY-4.0;
  verwendet werden nur die deutschen Bezeichnungen, als Wortliste.
  https://www.zbmed.de/open-science/terminologien/deutscher-mesh
- Article 57 product data (Stand 05.11.2026), © European Medicines Agency; Produktnamen und
  Wirkstoffe der in Österreich und EU-weit zugelassenen Arzneimittel, als Wortliste.
  https://www.ema.europa.eu
- Produktnamen sind Marken ihrer Inhaber. Es besteht keine behauptete Unterstützung oder
  Empfehlung durch die genannten Herausgeber.

## Windows-Laufzeiten

Electron, faster-whisper, CTranslate2, onnx-asr, ONNX Runtime, PyAV/FFmpeg
und deren Abhängigkeiten haben eigene Lizenzbedingungen. SoundFile/libsndfile
wurde bis 0.3.5 verwendet und entfällt ab 0.3.6; interne WAV-Dateien benötigen
diese Bibliothek nicht mehr.
Die Versionen stehen in package-lock.json und speech/requirements.lock.txt.
scripts/collect-licenses.py sammelt die mitgelieferten Paket-Lizenztexte, Python-
und Chromium-Hinweise sowie die versionsgebundenen Ergänzungen unter
BlitzDicWindows/licenses/upstream. Das Build-Inventar dokumentiert Herkunft und
Prüfsummen. Eingebettete native Bibliotheken und deren Quellcodepflichten müssen
vor der fertigen Veröffentlichung zusätzlich geprüft werden.

Die Electron-Laufzeit enthält eine eigene FFmpeg-DLL zusätzlich zu derjenigen
der Spracherkennung. Die gebündelten Quellarchive unter
`licenses/native/electron-45.2.1/source` enthalten die festgelegten Electron-
und Chromium-FFmpeg-Quellstände mit Bauhinweisen, Patchreihe und LGPL-Text.
Die Windows-DLLs und die ausführbaren Abschnitte des App-Programms werden beim
Bau gegen das offizielle Electron-Lieferarchiv geprüft; die für Branding und
ASAR-Integrität geänderten Programmressourcen sind dabei gesondert ausgewiesen.
Die Quellen dienen der Nachvollziehbarkeit und Ausübung der Bibliotheksrechte.
Anwender benötigen dafür keine weitere Installation auf ihren Arbeitsplätzen.
Die Microsoft-Datei `d3dcompiler_47.dll` ist außerdem separat dem originalen
SDK-Redist-Paket zugeordnet. Die SDK-Bedingungen liegen unter
`licenses/native/windows-sdk-10.0.28000.2270` und werden neben MIT und Visual C++
V14 auf der Setup-Lizenzseite benannt. Das SDK selbst wird auf den
Arbeitsplätzen nicht benötigt.

Ab Windows 0.3.5 verwendet die Paketierung das private PyAV-Wheel
16.0.1+blitzdic.1 mit FFmpeg 8.0.3, dynamisch unter LGPL v2.1 oder später,
ohne aktivierte GPL-/Nonfree-Komponenten. Die ausführbaren PyAV-Codeabschnitte
bleiben unverändert; DLL-Importnamen und Paketmetadaten sind angepasst.
Der korrespondierende FFmpeg-Quellcode, Build-Skript, Konfiguration, Lizenztexte
und Hash-Manifest sind im Paket unter den Python-Paket-Lizenzen enthalten.
GCC-/CRT-/winpthread-Laufzeittexte liegen dort ebenfalls. Über Einstellungen
lassen sich Lizenzen und Quellcode öffnen. Andere native Abhängigkeiten bleiben
Gegenstand der laufenden Prüfung.

Ab 0.3.10-dev.11 verwenden die bereitgestellten Windows-Pakete einen eigenen
CTranslate2-Build mit Ruy. Er enthält die Hinweise für CTranslate2, Ruy,
cpu_features, spdlog, cpuinfo und clog. Die Importtabellen dieses Builds wurden
auf Intel-OpenMP-, MKL-, oneDNN- und vcomp-DLL-Abhängigkeiten geprüft.

Für ältere Pakete wurde die Intel-OpenMP-DLL bytegleich mit intel-openmp
2025.3.0 abgeglichen. Die Hinweise unter `licenses/native/intel-openmp`
und `licenses/native/onednn-3.1.1` dokumentieren diese frühere Untersuchung.
NumPys OpenBLAS-Lieferdatei wurde bytegleich mit scipy-openblas64 0.3.34.106.0
abgeglichen. Die NumPy-Pakethinweise enthalten die OpenBLAS-/LAPACK-Lizenztexte.
Die Prüfung der verbleibenden nativen Weitergabebedingungen ist weiterhin offen.

## Speaker auxiliary models in Windows 0.3

The package now also includes pyannote segmentation-3.0 (CNRS, MIT) and
NVIDIA NeMo TitaNet-Small (the original NGC card refers to the NeMo Toolkit
license; the v1.19.0 Apache-2.0 text is included). Both ONNX conversions are
published by sherpa-onnx and distributed unchanged by BlitzDic. Dedicated
attribution, source links and complete texts are in
BlitzDicWindows/licenses/diarization and the installed resources/licenses/diarization.
Pinned source URLs and SHA-256 fingerprints are in speech/diarization-models.json.
The sherpa-onnx/core runtime is Apache-2.0; its version-bound notice is collected
with the remaining Python dependencies. General native-library review remains open.
