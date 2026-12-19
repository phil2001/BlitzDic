# Systemvoraussetzungen für lokale Spracherkennung

Stand: 05.11.2026. Gilt für die aktuellen BlitzDic-Vorgaben und den getesteten
CPU-Betrieb. Die Windows-App befindet sich noch in Entwicklung.

Die vollständige Windows-Ausgabe bündelt Parakeet Ultra (mit und ohne
Fachbegriffliste, eine gemeinsame Modelldatei), Parakeet Medizin DE (Mediform), Parakeet Neurologie DE (NeurologyAI),
Whisper large-v3-turbo Deutsch (primeLine, int8) und die Sprachlaufzeit im
Installer. Whisper Small ist nicht mehr enthalten. Nach Installation ist kein
Modelldownload und keine separate Python-Installation nötig. Die Downloadangaben
unten betreffen die Entwicklungsumgebung; Endnutzer laden einmal den vollständigen
Installer. Die vier Modelldateien belegen unkomprimiert etwa 2,9 GB zusätzlich zu
App und Laufzeiten (Stand 15.12.2026, Installergröße noch nicht gemessen; NSIS
erlaubt etwa 2 GB). Whisper Turbo brauchte auf einem 4-Kern-Testsystem etwa
5 Sekunden pro kurzem Satz, Parakeet unter 1 Sekunde. Externe LLM-Anbieter für Schreibmodi werden separat eingerichtet.

Für die Ordinations-Arbeitsplätze ist ein vollständiger Installer vorgesehen,
der auch die benötigten C++-Laufzeitdateien mitliefert. Visual Studio, Python,
CUDA und LM Studio sind dort für die lokale Spracherkennung nicht als zusätzliche
Installationen vorgesehen. Visual Studio Community wird nur in der
Entwicklungsumgebung verwendet. Ein Test auf einem frischen Windows-11-PC ohne
Entwicklertools steht noch aus; die bisherigen Tests ersetzen diesen nicht.
Ein optionaler gemeinsamer LLM-Server wird auf dem dafür vorgesehenen Netzwerk-PC
eingerichtet und in BlitzDic über seine Adresse konfiguriert.

| Voraussetzung | OpenAI Whisper | Parakeet Ultra (NVIDIA / Moondream) |
|---|---|---|
| Vorkonfiguriertes Modell | Whisper large-v3-turbo Deutsch (primeLine), faster-whisper INT8 | Parakeet Ultra 0.6B, sherpa-onnx INT8 |
| Betriebssystem dieser Ausgabe | Windows 11, x64 | Windows 11, x64 |
| Prozessor | Intel-/AMD-x64-Prozessor mit x86-64-v2; moderner Mehrkernprozessor empfohlen | Intel-/AMD-x64-Prozessor mit x86-64-v2; moderner Mehrkernprozessor empfohlen |
| RAM-Empfehlung für den gesamten PC | 16 GB | 16 GB |
| Verbindliche RAM-Mindestgrenze | Noch nicht auf kleinen PCs ermittelt | Noch nicht auf kleinen PCs ermittelt |
| NVIDIA-Grafikkarte / CUDA | Nicht erforderlich im aktuellen CPU-Betrieb | Nicht erforderlich im aktuellen CPU-Betrieb |
| Reine installierte Modelldateien | 819.055.893 Byte, etwa 820 MB (Linux-Build gemessen) | 670.479.254 Byte, etwa 670 MB (frühere onnx-asr-Fassung) |
| Internet | Einmalig für den Installerdownload; danach lokale Transkription ohne Modelldownload offline | Einmalig für den Installerdownload; danach lokale Transkription ohne Modelldownload offline |
| Audio | Mikrofon mit Windows-Zugriffserlaubnis oder Audiodatei | Mikrofon mit Windows-Zugriffserlaubnis oder Audiodatei |

**Dauerhaft geladenes Modell:** Damit ein Diktat nicht auf das Laden des Modells
wartet, hält BlitzDic das gewählte Modell ständig in einem bereiten Sprachprozess.
Die installierte App startet dazu standardmäßig mit Windows im Infobereich
(abschaltbar unter Einstellungen). Gemessen im Leerlauf: Whisper 360 MB, Parakeet
746 MB tatsächlich belegter Arbeitsspeicher (reserviert 2,7 bzw. 1,1 GB, siehe
unten). Bei 16 GB ist das eingeplant.

**Standardmodell und Fachbegriff-Korrektur:** Neue Installationen verwenden
Parakeet Ultra mit der Diktatsprache „Medizinisches Deutsch“. Fast richtig
erkannte Fachbegriffe („Apexaban“) werden danach mit einem mitgelieferten
medizinischen Wörterbuch und den eigenen Begriffen korrigiert und unter dem Text
angezeigt. Als Schutz vor Fehlkorrekturen wird ein Wort nur geändert, wenn auch
die Rechtschreibprüfung von Windows es als falsch meldet. Dafür muss in Windows
Deutsch mit Rechtschreibprüfung installiert sein; bei deutschem Windows ist das
der Fall, sonst unter Einstellungen → Zeit und Sprache → Sprache und Region
Deutsch hinzufügen. Fehlt sie, bleibt der Text unverändert und BlitzDic weist
darauf hin. Messung siehe unten.

**Planungsempfehlung:** Für App, Laufzeiten, beide Modelle und Downloadreserve
zunächst mindestens 5 GB freien SSD-Speicher vorsehen. Für 0.3.10-dev.9 wurden
1,15 GB für den Installer und 1,86 GB für die entpackte App einschließlich der
Modelle gemessen. Die Empfehlung enthält Reserve für die Installation. Aufnahmen, weitere Modelle und
der Verlauf benötigen zusätzlichen Platz. Die RAM-Empfehlung ist eine
Projekt-Empfehlung, keine offizielle Mindestanforderung von NVIDIA oder OpenAI.
8-GB-PCs wurden bisher nicht verifiziert; 32 GB sind nicht als Pflicht anzusehen.

Die enthaltene NumPy-Version 2.5.4 meldet `X86_V2` als CPU-Basis, unter anderem
SSE4.2 und POPCNT. Der dazugehörige OpenBLAS-Build wurde bytegleich mit dem
offiziellen Lieferpaket abgeglichen; Nachweis unter
`licenses/native/numpy-openblas/provenance.json`. Diese Angabe beschreibt die
Numerikkomponente und ersetzt keine Tests sämtlicher CPU-/Treiberkombinationen.

## Was bereits getestet wurde

Beide Modelle haben einen kurzen synthetischen englischen Audiosatz auf einem
Intel Core Ultra 7 265 mit 20 logischen Prozessoren, x64 und rund 31 GiB vom
Betriebssystem gemeldetem RAM erfolgreich erkannt. Dabei lief die Erkennung
explizit auf der CPU: Whisper mit INT8 und Parakeet mit CPUExecutionProvider.
Der Test belegt keinen Mindest-RAM-Bedarf und garantiert keine bestimmte
Geschwindigkeit auf anderen PCs.

Auch ein kurzer synthetischer deutscher Satz wurde mit beiden tatsächlich im
Windows-Paket enthaltenen Modellen und dessen Sprachlaufzeit erfolgreich geprüft:
Umlaute, „Anna prüft die Unterlagen“, „morgen um 9 Uhr“, ein Budget von 2.500 Euro
und die offene Lieferung nach Berlin blieben erhalten. Whisper erkannte die
Sprache als Deutsch. Das ist ein Funktionstest, kein allgemeiner Genauigkeitsnachweis.
Mit der installierten Entwicklungsversion wurden auch lange synthetische deutsche
Aufnahmen geprüft. Beim physischen Mikrofontest meldete der Benutzer nach mehreren
abweichenden Ergebnissen mit Parakeet und explizit gewähltem Realtek-USB-Mikrofon
den korrekten Satz „Die Besprechung beginnt um neun Uhr, Anna prüft die Unterlagen.“
Dieses letzte Ergebnis wurde vom Benutzer zurückgemeldet und nicht unabhängig
aus der App ausgelesen. Dialekte und medizinisches Fachvokabular bleiben zu prüfen.

### Gemessener Speicherbedarf und Laufzeit

Die folgenden Messungen stammen noch von Whisper Small, das inzwischen durch
Whisper Turbo Deutsch ersetzt ist; für Turbo fehlen Windows-Messungen.
Der Worker aus 0.3.10-dev.9 verarbeitete eine synthetische englische WAV-Datei
von 105,2 Sekunden. Der Test lief unter Windows 11 Pro (Build 26200) auf dem
oben genannten PC mit 31,4 GiB sichtbarem RAM. Je Modell startete ein eigener
Prozess. Die Messzeit umfasst den Start und das Laden des Modells. Alle sechs
Abschnitte wurden anhand ihrer Textmarker erkannt.

| Modell | Verarbeitung | Maximaler physischer Speicher des Workers | Höchster gemessener privater Speicher des Workers |
|---|---:|---:|---:|
| Whisper Small | 15,38 s | 1.006 MiB | 3.586 MiB |
| Parakeet Ultra | 16,28 s | 1.047 MiB | 1.700 MiB |

Der physische Speicher entspricht dem Windows-Wert `PeakWorkingSet64`.
Der private Speicher (`PrivateMemorySize64`) wurde alle 100 ms abgefragt und
kann auch nicht im RAM befindlichen Speicher umfassen. Die Tabelle enthält
Einzelmessungen des Sprachprozesses. Der Bedarf von Windows, der BlitzDic-Oberfläche,
eines zusätzlichen LLM und von paralleler Aufnahme ist darin nicht enthalten.
Die Messung begründet keine RAM-Mindestanforderung für andere PCs.

### Messung mit vorgeladenem Modell (20.11.2026)

Laptop mit Intel Core Ultra 5 125U (12 Kerne, davon 2 Performance-Kerne,
14 logische Prozessoren), 31,5 GB RAM, Windows 11, Netzbetrieb. Entwicklungs-
Laufzeit mit den gesperrten Paketversionen; CTranslate2 aus PyPI, nicht der im
Installer verwendete Ruy-Build (dort war Whisper zuletzt rund ein Viertel
langsamer). Synthetische deutsche Diktate der Windows-Stimme Hedda, 9,8 s und
66,5 s, Profil „Medizinisches Deutsch“. Zeit von der Anfrage bis zum Text,
Median aus drei Läufen nach einem verworfenen Aufwärmlauf.

| Modell, Diktat | Vorher: Prozess startet und lädt, 4 Threads bzw. alle Kerne | Nachher: vorgeladen, höchstens 8 Threads |
|---|---:|---:|
| Whisper, 9,8 s | 9,9 s | 3,6 s |
| Whisper, 66,5 s | 25,6 s | 13,7 s |
| Parakeet, 9,8 s | 15,1 s | 1,5 s |
| Parakeet, 66,5 s | 22,5 s | 7,7 s |

Gegenprobe mit vorgeladenem Modell, 66,5 s: Whisper 21,7 s mit 4 Threads
(bisheriger Standard) gegen 13,7 s mit 8; Parakeet 10,5 s mit allen 12 Kernen
(bisheriger Standard) gegen 7,6 s mit 4 und 7,7 s mit 8 Threads. Daraus folgt die
Obergrenze von 8 Threads für beide Modelle. PCs mit höchstens 8 Kernen nutzen
weiterhin alle physischen Kerne.

Leerlauf des vorgeladenen Sprachprozesses: Whisper 360 MB physischer Speicher
(`WorkingSet64`), 2.674 MB reserviert (`PrivateMemorySize64`); Parakeet 746 MB
bzw. 1.143 MB. Reservierter Speicher zählt gegen die Auslagerungsgrenze, belegt
aber nicht zwingend RAM. Einzelmessungen auf einem PC, keine Zusicherung für
andere Rechner.

### Fachbegriffe: Erkennung und Korrektur (20.11.2026)

Gleicher PC. 14 synthetische medizinische Diktatsätze (Windows-Stimme Hedda) mit
52 Fachbegriffen, etwa „Cholezystolithiasis“, „Pollakisurie“ und „Empagliflozin“.
Gezählt wird, ob ein Begriff richtig geschrieben im Text steht.

| Variante | Begriffe richtig | Wortfehlerrate |
|---|---:|---:|
| Whisper, „Medizinisches Deutsch“ (Kontexthinweis) | 50 % | 24,7 % |
| Whisper mit 150 Fachbegriffen als Hinweisliste | 63 % | 18,2 % |
| Parakeet Ultra | 69 % | 16,2 % |
| Whisper, „Medizinisches Deutsch“ + Korrektur | 77 % | 14,9 % |
| **Parakeet Ultra + Korrektur (neuer Standard)** | **83 %** | **12,3 %** |

Alle 22 Korrekturen der beiden Korrektur-Zeilen waren richtig. Die Nachkorrektur
dauerte höchstens 0,1 s. Eine lange Hinweisliste für Whisper verlängert die
Erkennung dagegen um 44–74 %. Whisper berücksichtigt davon nur die ersten rund
40 Begriffe; Hinweisliste und Einleitung dürfen zusammen eine feste Länge nicht
überschreiten, sonst bricht Whisper ab. Die App übergibt daher weiterhin
höchstens 20 eigene Begriffe als Hinweis.

Fehlkorrekturen wurden an 424.000 Wörtern korrekt geschriebener deutscher
Wikipedia-Artikel gemessen (85 Artikel, überwiegend medizinische). Ohne die
Windows-Rechtschreibprüfung als Wächter hätte die Korrektur 1.434-mal
eingegriffen, etwa „Infektion“ → „Inspektion“. Mit Wächter und den übrigen
Regeln waren es 16 Eingriffe: 7 echte Tippfehler der Artikel richtig korrigiert,
6 englische Wörter eingedeutscht und 3 seltene Wörter falsch geändert
(„Cypermethrin“ → „Permethrin“), also etwa einer auf 140.000 Wörter.

Einschränkungen: synthetische Stimme statt echter Diktate, kleiner Satzumfang,
die getesteten Begriffe stehen im Wörterbuch. Mit echten Diktaten können die
Werte niedriger liegen. Unverändert bleiben Begriffe, die zu weit
danebenliegen („Polakisouri“) oder mit dem Nachbarwort verschmolzen sind
(„Unterbauchdruktulent“). Korrekturen deshalb unter dem Text prüfen.

## Grafikkarten, ARM und andere Modellgrößen

Eine NVIDIA-GPU ist trotz des Namens Parakeet keine Voraussetzung für diese
ONNX-Ausgabe. GPU-Beschleunigung ist derzeit in BlitzDic nicht aktiviert.
Die zugrunde liegenden Bibliotheken bieten GPU-Varianten; deren passende
Treiber, CUDA-/cuDNN-Versionen beziehungsweise DirectML-Laufzeit müssten für
eine spätere GPU-Ausgabe separat geprüft werden. Deshalb gibt es hier noch
keine zugesicherte GPU-/VRAM-Mindestanforderung.

Diese Ausgabe ist für x64 eingerichtet. Windows-on-ARM ist für BlitzDic noch
nicht getestet. Die Werte für Whisper Small gelten nicht automatisch für
Whisper Medium, Large oder Turbo; andere Modelle können erheblich mehr Speicher
und Rechenleistung benötigen.

## Zusätzliches lokales LLM für Schreibmodi

Whisper und Parakeet erkennen Sprache. Ein zusätzliches LLM in Ollama oder
LM Studio formuliert den Text um und hat eigene, modellabhängige RAM-/VRAM-
Anforderungen. Diese sind in den obigen Empfehlungen nicht eingerechnet.
Bei einem LLM auf einem Netzwerk-PC oder über eine API entsteht dieser
zusätzliche Modell-Speicherbedarf auf dem Server. Die lokale Spracherkennung
benötigt auf dem Arbeitsplatz weiterhin ihre oben beschriebene Ausstattung.

## Quellen und Abgrenzung

- [Whisper Small: Modellformat und Herkunft](https://huggingface.co/Systran/faster-whisper-small)
- [faster-whisper: CPU-INT8, GPU-Abhängigkeiten und Benchmarks](https://github.com/SYSTRAN/faster-whisper)
- [Parakeet Ultra: Moondream-Nachtraining des NVIDIA-Modells](https://huggingface.co/moondream/parakeet-ultra)
- [Verwendete ONNX-Konvertierung: Varianten und Kompatibilität](https://huggingface.co/Masterx/parakeet-tdt-0.6b-ultra-onnx)
- [onnx-asr: Windows-Unterstützung und CPU-/GPU-Laufzeiten](https://istupakov.github.io/onnx-asr/installation/)

Dateigrößen und Testrechner stammen aus lokalen Messungen. RAM- und
SSD-Planungsempfehlungen sind eigene vorläufige Richtwerte. Die genannten
Quellen liefern keine einheitliche verbindliche Mindestkonfiguration für die
hier kombinierte BlitzDic-Anwendung.
