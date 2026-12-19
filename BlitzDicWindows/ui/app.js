import { Recorder } from '../src/recorder.js';
import { parseAppModes } from '../src/app-modes.js';
import { parseWebsiteModes } from '../src/website-modes.js';
import { accelerator, checkRecordedShortcut, formatParts, formatShortcut, keyFromEvent, modifiersFromEvent, parseShortcut, planShortcuts } from '../src/shortcuts.js';
import { meetingSpeakers, namedMeetingTranscript, normalizeSpeakerNames, speakerSectionHeading } from '../src/meeting-speakers.js';
const $ = id => document.getElementById(id);
const api = window.blitz;
let settings, catalog, busy = false, lastOriginal = '';
let meetingBusy = false;
let dictationSourceEnded = false, meetingSourceEnded = false;
let speakerOptions = {enabled: false, speakerCount: -1};
let speakerModelsAvailable = false;
let heldGesture = null;
let dictationStartup = null, meetingStartup = null;
const cancelStartup = () => {
  if (dictationStartup) dictationStartup.cancelled = true;
  if (meetingStartup) meetingStartup.cancelled = true;
  dictationStartup = null; meetingStartup = null;
};
const status = text => { $('status').textContent = text; };
const errorText = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error|AbortError): /, '');
const attempt = fn => async () => {
  try { await fn(); }
  catch (error) {
    const message = errorText(error);
    status(error.name === 'AbortError' || /\bAbortError:/.test(error.message) || message === 'Spracherkennung abgebrochen.' ? 'Abgebrochen.' : message);
  }
};
let speakerDraft = {source: '', names: [], rendered: ''};
let loadedMeetingId = null;
const summaryWarning = document.createElement('p'); summaryWarning.id = 'meeting-summary-warning'; summaryWarning.hidden = true;
summaryWarning.textContent = 'Diese Zusammenfassung verwendet frühere Sprechernamen. Sie bleibt erhalten; bitte bei Bedarf neu zusammenfassen.';
$('meeting-result').parentElement.before(summaryWarning);
$('meeting-result').setAttribute('aria-describedby', 'meeting-summary-warning');
const speakerEditor = document.createElement('div'); speakerEditor.id = 'meeting-speaker-editor'; speakerEditor.hidden = true;
const speakerTitle = document.createElement('h3'); speakerTitle.textContent = 'Sprechernamen';
const speakerNote = document.createElement('p');
speakerNote.textContent = 'Namen manuell zuordnen. Gleiche IDs in verschiedenen Aufnahmeabschnitten sind unabhängig. Leeres Feld stellt die Sprecher-ID wieder her. Manuelle Transkriptänderungen übernehmen den sichtbaren Text und setzen die Zuordnungen zurück.';
const speakerFields = document.createElement('div'); speakerFields.id = 'meeting-speaker-fields';
const speakerApply = document.createElement('button'); speakerApply.id = 'meeting-speaker-apply'; speakerApply.textContent = 'Namen übernehmen';
speakerEditor.append(speakerTitle, speakerNote, speakerFields, speakerApply);
$('meeting-transcript').parentElement.after(speakerEditor);
function speakerControls() {
  const slots = meetingSpeakers(speakerDraft.source); speakerFields.replaceChildren(); speakerEditor.hidden = !slots.length;
  const groups = new Map();
  for (const {section, speaker} of slots) {
    if (!groups.has(section)) {
      const group = document.createElement('fieldset'), legend = document.createElement('legend');
      group.disabled = meetingBusy;
      legend.textContent = section ? `Aufnahmeabschnitt ${section}` : 'Transkript'; group.append(legend);
      groups.set(section, group); speakerFields.append(group);
    }
    const label = document.createElement('label'); label.textContent = `Sprecher ${speaker}`;
    const input = document.createElement('input'); input.maxLength = 80; input.placeholder = 'Name (optional)';
    input.dataset.section = section; input.dataset.speaker = speaker;
    input.value = speakerDraft.names.find(item => item.section === section && item.speaker === speaker)?.name ?? '';
    label.append(input); groups.get(section).append(label);
  }
}
function setMeetingDraft(source, names = [], savedId = null) {
  const normalized = normalizeSpeakerNames(source, names), rendered = namedMeetingTranscript(source, normalized);
  speakerDraft = {source, names: normalized, rendered}; loadedMeetingId = savedId;
  speakerApply.textContent = savedId ? 'Namen übernehmen und speichern' : 'Namen übernehmen';
  $('meeting-transcript').value = rendered; speakerControls();
}
function setMeetingSummary(entry) {
  $('meeting-result').value = entry.summary ?? ''; summaryWarning.hidden = entry.summaryStale !== true;
}
function currentMeetingDraft() {
  if ($('meeting-transcript').value !== speakerDraft.rendered) setMeetingDraft($('meeting-transcript').value);
  return speakerDraft;
}
function meetingEditingUI(locked) {
  $('meeting-transcript').readOnly = locked; $('meeting-title').disabled = locked;
  speakerApply.disabled = locked;
  speakerFields.querySelectorAll('fieldset').forEach(group => {group.disabled = locked;});
}
$('meeting-transcript').addEventListener('change', attempt(async () => {
  currentMeetingDraft(); setMeetingSummary({});
}));
speakerApply.onclick = attempt(async () => {
  if (meetingBusy) return;
  const draft = currentMeetingDraft();
  const names = [...speakerFields.querySelectorAll('input')].filter(input => input.value.trim()).map(input => ({
    section: Number(input.dataset.section), speaker: Number(input.dataset.speaker), name: input.value,
  }));
  if (loadedMeetingId) {
    meetingBusy = true; meetingEditingUI(true);
    try {
      const entry = await api['meeting-rename'](loadedMeetingId, draft.source, names);
      setMeetingDraft(entry.transcript, entry.speakerNames ?? [], entry.id); setMeetingSummary(entry);
      await refreshMeetings(); status('Sprechernamen im gespeicherten Meeting aktualisiert.');
    } finally {meetingBusy = false; meetingEditingUI(false);}
  } else {
    setMeetingDraft(draft.source, names); setMeetingSummary({});
    status('Sprechernamen übernommen. Zum Speichern „Transkript lokal speichern“ oder „Zusammenfassen und speichern“ wählen.');
  }
});
let lastLevelSent = 0;
function level(value) {
  const now = performance.now();
  if (now - lastLevelSent < 80) return;
  lastLevelSent = now;
  api['recording-level'](value).catch(() => {});
}
const recorder = new Recorder({ onLevel: value => { $('level').value = value; level(value); }, onLimit: () => $('record').click(),
  onEnded: () => {dictationSourceEnded = true; $('record').click();} });
const meetingRecorder = new Recorder({onLevel: value => { $('meeting-level').value = value; level(value); }, onLimit: () => $('meeting-record').click(),
  onEnded: () => {meetingSourceEnded = true; $('meeting-record').click();}});
let livePreview = null, liveDisplayEpoch = 0, meetingCaptureEpoch = 0;
function previewLiveDestination() {
  if (!settings || livePreview) return;
  const config = settings.provider;
  let destination = 'Verbindung noch nicht eingerichtet';
  try {destination = new URL(config.baseURL || (config.location !== 'lan' && catalog[config.provider]?.baseURL)).host;} catch {}
  const location = {local:'dieser PC',lan:'Netzwerk-PC',api:'externe API'}[config.location] || 'nicht eingerichtet';
  $('meeting-live-destination').textContent = `Gewählte Verarbeitung: ${location} · ${destination} · ${config.model || 'kein Modell gewählt'}`;
}
$('meeting-live-enabled').onchange = previewLiveDestination;
function showLive(state) {
  $('meeting-live-notes').value = state.notes || '';
  $('meeting-live-recap').value = state.catchUp || '';
  $('meeting-live-recap-label').hidden = !state.catchUp;
  $('meeting-live-copy').disabled = !state.notes;
  $('meeting-live-destination').textContent = `Verarbeitung dieses Abschnitts: ${({local:'dieser PC',lan:'Netzwerk-PC',api:'externe API'})[state.location]} · ${state.destination} · ${state.model}`;
  $('meeting-live-status').textContent = state.problem || (state.updatedAt ? `Aktualisiert: ${new Date(state.updatedAt).toLocaleTimeString()} · ${state.model}` : 'Erste Notizen nach etwa zweieinhalb Minuten.');
}
function liveControls() {
  const available = !!livePreview?.id && !livePreview.busy;
  $('meeting-live-refresh').disabled = !available;
  $('meeting-live-catchup').disabled = !available;
}
async function startLiveNotes() {
  if (!$('meeting-live-enabled').checked) return;
  const token = {id:null,cursor:0,busy:false,echoFilter:speakerOptions.echoFilter===true,display:++liveDisplayEpoch}; livePreview = token;
  $('meeting-live-notes').value = ''; $('meeting-live-recap-label').hidden = true; $('meeting-live-copy').disabled = true;
  token.started = api['meeting-live-start'](token.echoFilter);
  try {
    const state = await token.started;
    if (livePreview !== token) return;
    token.id = state.id; showLive(state);
    token.timer = setInterval(() => updateLiveNotes().catch(error => {if (livePreview === token) $('meeting-live-status').textContent = error.message;}), 150000); liveControls();
  } catch (error) {
    if (livePreview === token) {livePreview = null; $('meeting-live-status').textContent = `Live-Notizen nicht verfügbar: ${error.message}`; liveControls();}
  }
}
async function stopLiveNotes() {
  const token = livePreview; livePreview = null; liveControls();
  $('meeting-live-enabled').checked = false;
  if (!token) return;
  clearInterval(token.timer);
  try {
    const started = await token.started;
    const state = await api['meeting-live-stop'](started.id); if (liveDisplayEpoch === token.display) showLive(state);
  } catch (error) {if (liveDisplayEpoch === token.display) $('meeting-live-status').textContent = `Live-Notizen beendet: ${error.message}`;}
}
async function updateLiveNotes() {
  const token = livePreview;
  if (!token?.id || token.busy || !['recording','limit'].includes(meetingRecorder.state)) return;
  const chunk = meetingRecorder.snapshotSince(token.cursor,{separate:token.echoFilter});
  if (!chunk) {$('meeting-live-status').textContent = 'Für Live-Notizen mindestens zwei Sekunden aufnehmen.';return;}
  token.busy = true; liveControls(); $('meeting-live-status').textContent = 'Live-Notizen werden aktualisiert …';
  try {
    const state = await api['meeting-live-update'](token.id,chunk.audio,{dropped:chunk.dropped});
    if (livePreview !== token) return;
    if (state.consumed) token.cursor = chunk.cursor;
    showLive(state);
  } catch (error) {if (livePreview === token) $('meeting-live-status').textContent = `Live-Notizen gerade nicht möglich: ${error.message}`;}
  finally {token.busy = false;liveControls();}
}
$('meeting-live-refresh').onclick = attempt(updateLiveNotes);
$('meeting-live-catchup').onclick = attempt(async () => {
  const token = livePreview; if (!token?.id || token.busy) return;
  token.busy = true; liveControls();
  try {const state = await api['meeting-live-catchup'](token.id);if (livePreview === token) showLive(state);}
  catch (error) {if (livePreview === token) $('meeting-live-status').textContent = error.message;}
  finally {token.busy = false;liveControls();}
});
$('meeting-live-copy').onclick = attempt(async () => {await api.copy($('meeting-live-notes').value);status('Live-Notizen kopiert.');});
function meetingEchoUI() {
  const both = $('meeting-source').value === 'both';
  $('meeting-echo-option').hidden = !both; $('meeting-echo-hint').hidden = !both;
  $('meeting-speaker-count-label').textContent = both && $('meeting-echo').checked ? 'Sprecherzahl im Systemaudio' : 'Sprecherzahl';
}
$('meeting-source').onchange = meetingEchoUI; $('meeting-echo').onchange = meetingEchoUI;
function meetingRecordingUI(active, processing = false) {
  meetingEditingUI(meetingBusy);
  $('meeting-live-enabled').disabled = active || meetingBusy;
  $('meeting-source').disabled = active || meetingBusy; $('meeting-echo').disabled = active || meetingBusy;
  api['recording-state'](active, processing, 'meeting').then(result => {if (result?.warning) status(result.warning);}).catch(error => status(error.message));
  $('meeting-record').textContent = active ? 'Aufnahme beenden und transkribieren' : 'Meeting aufnehmen';
  $('meeting-level').hidden = !active;
  $('meeting-cancel').hidden = !active && !meetingBusy;
  $('meeting-diarize').disabled = active || meetingBusy || !speakerModelsAvailable;
  $('meeting-speaker-count').disabled = active || meetingBusy || !speakerModelsAvailable;
}
$('meeting-record').onclick = attempt(async () => {
  if (busy || meetingBusy || dictationStartup || meetingStartup || recorder.state !== 'idle' || meetingRecorder.state === 'starting') return;
  if (['recording', 'limit'].includes(meetingRecorder.state)) {
    const generation = ++meetingCaptureEpoch;
    const wav = meetingRecorder.stop(); meetingBusy = true; meetingRecordingUI(false, true);
    try {
      await stopLiveNotes();
      if (generation !== meetingCaptureEpoch) return;
      const entry = await api['meeting-audio'](wav, speakerOptions);
      if (generation !== meetingCaptureEpoch) return;
      const draft = currentMeetingDraft();
      // Every recording starts a section, including recordings without diarization.
      // An old section's alias must never spill into later unlabelled audio.
      const text = `${speakerSectionHeading}\n${entry.original}`;
      const combined = [draft.source, text].filter(value => value.trim()).join('\n\n');
      const display = [draft.rendered, text].filter(value => value.trim()).join('\n\n');
      if (combined.length > 500000 || display.length > 500000) {
        // Keep every recognized word available even when the save limit is exceeded.
        $('meeting-transcript').value = display;
        speakerEditor.hidden = true; setMeetingSummary({});
        status('Transkript vollständig vorhanden, aber über 500.000 Zeichen. Vor weiterem Aufnehmen oder Speichern kürzen oder aufteilen.');
        return;
      }
      setMeetingDraft(combined, draft.names);
      setMeetingSummary({});
      const corrected = new Set((entry.corrections ?? []).map(change => `${change.from} → ${change.to}`)).size;
      status((entry.warning ? entry.warning + ' ' : '') + 'Meeting lokal transkribiert. ' +
        (corrected ? `${corrected} automatische Anpassung${corrected === 1 ? '' : 'en'}, bitte im Transkript prüfen. ` : '') + (meetingSourceEnded ? 'Die Audioquelle wurde beendet; der vorhandene Abschnitt wurde verarbeitet.' : 'Die Zusammenfassung kann jetzt gestartet werden.'));
    } finally { meetingBusy = false; meetingRecordingUI(false); }
  } else {
    if ($('meeting-transcript').value.length > 500000) throw new Error('Transkript vor weiterem Aufnehmen auf höchstens 500.000 Zeichen kürzen oder aufteilen.');
    meetingSourceEnded = false;
    const source = $('meeting-source').value;
    speakerOptions = {enabled: $('meeting-diarize').checked, speakerCount: Number($('meeting-speaker-count').value), echoFilter: source === 'both' && $('meeting-echo').checked};
    $('meeting-source').disabled = true; $('meeting-echo').disabled = true;
    $('meeting-cancel').hidden = false; status('Mikrofon wird gestartet …');
    const startup = {cancelled: false}; meetingStartup = startup;
    try {
      await api['recording-starting']('meeting');
      if (startup.cancelled) return;
      if (!await meetingRecorder.start(settings.speech.microphone, {source})) return;
    }
    catch (error) {
      if (startup.cancelled) return;
      await api.cancel(); meetingRecordingUI(false); throw error;
    }
    finally {if (meetingStartup === startup) meetingStartup = null;}
    meetingRecordingUI(true); status('Meeting-Aufnahme läuft …'); startLiveNotes();
    if (source !== 'system') await refreshMicrophones();
  }
});
function recordingUI(active, processing = false) {
  api['recording-state'](active, processing).then(result => {if (result?.warning) status(result.warning);}).catch(error => status(error.message));
  $('record').textContent = active ? 'Aufnahme beenden' : 'Aufnahme starten';
  $('recording-label').textContent = active ? 'Ich höre zu …' : 'Bereit für dein Diktat.';
  $('level').hidden = !active; $('cancel').hidden = !active && !busy;
}
async function save() { await api.settings(settings); }
// Settings field that records the pressed keys instead of typed text, so the shortcut is exactly
// what Windows reports on this PC. Keys that Windows hands to BlitzDic itself as a shortcut (its
// own ones, or Alt + Leertaste) are forwarded by the main process while the field is recording.
let recordingShortcut = null;
api.onShortcutCaptured(key => recordingShortcut?.forwarded(key));
function shortcutField(mode, title) {
  const label = document.createElement('label'); label.textContent = title;
  const input = document.createElement('input');
  input.id = `shortcut-${mode}`; input.className = 'shortcut-field'; input.readOnly = true;
  input.title = 'Ins Feld klicken und die gewünschten Tasten drücken.';
  const show = () => { input.value = formatShortcut(settings.shortcuts[mode]); };
  let pressed = null;
  const reset = () => { pressed = {modifiers: new Set(), keys: []}; input.value = 'Tasten drücken …'; };
  const add = (modifiers, keys) => {
    for (const modifier of modifiers) pressed.modifiers.add(modifier);
    for (const key of keys) if (!pressed.keys.includes(key) && pressed.keys.length < 2) pressed.keys.push(key);
    input.value = `${formatParts([...pressed.modifiers], pressed.keys)}${pressed.keys.length < 2 ? ' + …' : ''}`;
  };
  const field = {forwarded(key) { if (!pressed) return; const {modifiers, keys} = parseShortcut(key); add(modifiers, keys); }};
  input.addEventListener('focus', async () => {
    reset(); recordingShortcut = field;
    try {
      const {unavailable} = await api['shortcut-capture'](true);
      if (unavailable.length && recordingShortcut === field)
        status(`${unavailable.map(formatShortcut).join(', ')} ist gerade von einem anderen Programm belegt und kann nicht aufgenommen werden.`);
    } catch {}
  });
  input.addEventListener('blur', () => {
    pressed = null; show();
    if (recordingShortcut === field) { recordingShortcut = null; api['shortcut-capture'](false).catch(() => {}); }
  });
  input.addEventListener('keydown', event => {
    if (!pressed) return;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'Tab' && plain) return; // Keyboard navigation keeps working.
    event.preventDefault(); event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') { input.blur(); return; }
    if (plain && !event.shiftKey && ['Backspace', 'Delete'].includes(event.key) && !pressed.keys.length) { commit(''); return; }
    try { const key = keyFromEvent(event); add(modifiersFromEvent(event), key ? [key] : []); }
    catch (error) { status(error.message); }
  });
  input.addEventListener('keyup', event => {
    if (!pressed) return;
    event.preventDefault();
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return; // Keys are still held.
    if (pressed.keys.length) { commit(accelerator([...pressed.modifiers], ...pressed.keys)); return; }
    if (pressed.modifiers.size) { status('Zusätzlich zu Strg, Alt oder Win eine Taste drücken.'); reset(); }
  });
  async function commit(value) {
    try {
      if (value) {
        const parsed = parseShortcut(value);
        checkRecordedShortcut(parsed);
        value = accelerator(parsed.modifiers, ...parsed.keys);
        const before = planShortcuts(settings.shortcuts).problems;
        const added = planShortcuts({...settings.shortcuts, [mode]: value}).problems.filter(problem => !before.includes(problem));
        if (added.length) throw new Error(added[0]);
      }
    } catch (error) { status(error.message); reset(); return; }
    pressed = null;
    settings.shortcuts = {...settings.shortcuts, [mode]: value};
    try {
      await save();
      status(value ? `Tastenkürzel gespeichert: ${formatShortcut(value)}` : `Kein Tastenkürzel mehr für ${title}.`);
    } catch (error) {
      // Saved but not available (e.g. taken by another program), or rejected: show what is stored.
      try { settings.shortcuts = (await api.load()).settings.shortcuts; } catch {}
      status(errorText(error));
    }
    input.blur(); show();
  }
  show(); label.append(input);
  return label;
}
async function refreshMicrophones() {
  let devices;
  try { devices = await navigator.mediaDevices.enumerateDevices(); }
  catch { return; }
  const picker = $('microphone');
  const selected = settings.speech.microphone || '';
  picker.replaceChildren(new Option('Standardmikrofon', ''));
  for (const device of devices) {
    if (device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default') {
      picker.add(new Option(device.label || 'Mikrofon', device.deviceId));
    }
  }
  if (selected && !Array.from(picker.options).some(option => option.value === selected)) {
    picker.add(new Option('Gespeichertes Mikrofon (nicht in der Geräteliste)', selected));
  }
  picker.value = selected;
}
// Unique "heard → written" pairs, so a reader can check each automatic change.
function correctionSummary(corrections = []) {
  const pairs = [...new Set(corrections.map(change => `${change.from} → ${change.to}`))];
  if (!pairs.length) return '';
  const shown = pairs.slice(0, 12).join(' · ');
  return `Automatisch angepasst, bitte prüfen: ${shown}${pairs.length > 12 ? ` und ${pairs.length - 12} weitere` : ''}`;
}
async function result(entry) {
  if (!entry) return;
  lastOriginal = entry.original;
  $('result').value = entry.text; status(entry.warning || 'Transkription abgeschlossen.');
  const summary = correctionSummary(entry.corrections);
  $('corrections').textContent = summary; $('corrections').hidden = !summary;
  await refreshHistory();
}
async function refreshHistory() {
  const data = await api.load(); $('history-list').replaceChildren();
  if (!data.history.length) $('history-list').textContent = 'Noch keine Einträge.';
  for (const item of data.history) {
    const article = document.createElement('article');
    const time = document.createElement('small'); time.textContent = new Date(item.createdAt).toLocaleString('de-DE');
    const text = document.createElement('p'); text.textContent = item.text;
    const copy = document.createElement('button'); copy.textContent = 'Kopieren'; copy.onclick = attempt(() => api.copy(item.text));
    article.append(time, text, copy); $('history-list').append(article);
  }
}
async function refreshMeetings() {
  const entries = await api.meetings(); $('meeting-list').replaceChildren();
  if (!entries.length) $('meeting-list').textContent = 'Noch keine Meetings.';
  for (const entry of entries) {
    const button = document.createElement('button');
    button.textContent = `${entry.title} · ${new Date(entry.createdAt).toLocaleString('de-DE')}`;
    button.onclick = attempt(async () => {
      if (meetingBusy || meetingRecorder.state !== 'idle') return;
      setMeetingDraft(entry.transcript, entry.speakerNames ?? [], entry.id);
      $('meeting-title').value = entry.title; setMeetingSummary(entry);
    });
    $('meeting-list').append(button);
  }
}
$('meeting-from-dictation').onclick = attempt(async () => {
  if (meetingBusy || meetingRecorder.state !== 'idle') return;
  setMeetingDraft(lastOriginal || $('result').value); setMeetingSummary({});
});
$('meeting-save').onclick = attempt(async () => {
  if (meetingBusy || busy || meetingRecorder.state !== 'idle') return;
  const draft = currentMeetingDraft();
  meetingBusy = true; $('meeting-save').disabled = true;
  meetingEditingUI(true);
  try {
    const entry = await api['meeting-save'](draft.source, $('meeting-title').value, draft.names);
    setMeetingDraft(entry.transcript, entry.speakerNames ?? [], entry.id); setMeetingSummary(entry);
    await refreshMeetings(); status('Transkript lokal verschlüsselt gespeichert.');
  } finally {meetingBusy = false; $('meeting-save').disabled = false; meetingEditingUI(false);}
});
$('meeting-summarize').onclick = attempt(async () => {
  if (meetingBusy || busy || recorder.state !== 'idle' || meetingRecorder.state !== 'idle') return;
  const draft = currentMeetingDraft();
  meetingBusy = true;
  $('meeting-summarize').disabled = true; $('meeting-cancel').hidden = false;
  setMeetingSummary({});
  status('Meeting wird zusammengefasst …');
  meetingEditingUI(true);
  try {
    const entry = await api['meeting-summary'](draft.source, $('meeting-title').value, draft.names);
    setMeetingDraft(entry.transcript, entry.speakerNames ?? [], entry.id); setMeetingSummary(entry);
    await refreshMeetings(); status('Meeting verschlüsselt gespeichert.');
  } finally { meetingBusy = false; $('meeting-summarize').disabled = false; $('meeting-cancel').hidden = true; meetingEditingUI(false); }
});
$('meeting-cancel').onclick = attempt(async () => { meetingCaptureEpoch++; cancelStartup(); meetingRecorder.cancel(); await stopLiveNotes(); await api.cancel(); meetingRecordingUI(false); status('Abgebrochen.'); });
$('meeting-copy').onclick = attempt(async () => { await api.copy($('meeting-result').value); status('Zusammenfassung kopiert.'); });
$('meetings-clear').onclick = attempt(async () => {
  if (confirm('Alle gespeicherten Meetings leeren?')) { await api['meetings-clear'](); await refreshMeetings(); }
});
const providerConfig = () => Object.fromEntries(['provider', 'location', 'baseURL', 'model', 'apiKey'].map(id => [id, $(id).value]));
document.querySelectorAll('nav button').forEach(button => button.onclick = () => {
  document.querySelectorAll('main > section').forEach(section => { section.hidden = section.id !== button.dataset.page; });
  document.querySelectorAll('nav button').forEach(b => {
    b.classList.toggle('selected', b === button);
    if (b === button) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
});
$('record').onclick = attempt(async () => {
  if (busy || meetingBusy || dictationStartup || meetingStartup || meetingRecorder.state !== 'idle' || recorder.state === 'starting') return;
  if (['recording', 'limit'].includes(recorder.state)) {
    heldGesture = null;
    const wav = recorder.stop(); recordingUI(false, true);
    const entry = await api.audio(wav, $('mode').value);
    if (dictationSourceEnded) entry.warning = [entry.warning, 'Die Audioquelle wurde beendet; der vorhandene Abschnitt wurde verarbeitet.'].filter(Boolean).join('\n');
    await result(entry);
  } else {
    dictationSourceEnded = false;
    $('cancel').hidden = false; status('Mikrofon wird gestartet …');
    const startingGesture = heldGesture;
    const startup = {cancelled: false}; dictationStartup = startup;
    try {
      await api['recording-starting']();
      if (startup.cancelled) return;
      if (!await recorder.start(settings.speech.microphone, {beforeCapture: async () => {startup.outputWarning = (await api['prepare-output']())?.warning;}})) return;
    } catch (error) {
      if (startup.cancelled) return;
      if (heldGesture === startingGesture) heldGesture = null;
      await api.cancel(); recordingUI(false); throw error;
    }
    finally {if (dictationStartup === startup) dictationStartup = null;}
    recordingUI(true); status(startup.outputWarning || '');
    await refreshMicrophones();
  }
});
$('import').onclick = attempt(async () => { if (!busy && !meetingBusy && meetingRecorder.state === 'idle' && recorder.state === 'idle') await result(await api.import($('mode').value)); });
$('cancel').onclick = attempt(async () => { meetingCaptureEpoch++; cancelStartup(); heldGesture = null; recorder.cancel(); meetingRecorder.cancel(); await stopLiveNotes(); await api.cancel(); recordingUI(false); meetingRecordingUI(false); status('Abgebrochen.'); });
$('copy').onclick = attempt(async () => { await api.copy($('result').value); status('Text kopiert.'); });
$('microphone').onchange = attempt(async () => {
  settings.speech.microphone = $('microphone').value;
  await save();
});
$('mode').onchange = attempt(async () => { settings.mode = $('mode').value; await save(); });
$('speech-language').onchange = attempt(async () => {
  // The view first: a failed shortcut registration rejects save() although the settings are stored.
  settings.speech.language = $('speech-language').value; updateLocation();
  await save(); status('Diktatsprache gespeichert.');
});
$('speech-profile').onchange = attempt(async () => {
  settings.speech.medicalProfile = $('speech-profile').value; updateLocation();
  await save(); status('Fachgebiet gespeichert.');
});
$('speech-model').onchange = attempt(async () => { settings.speech.preset = $('speech-model').value; updateLocation(); await save(); await updateDownload(); });
// What each preset is, shown under the selection so models can be compared knowingly.
const modelHints = {
  'parakeet-ultra-hotwords': 'Parakeet Ultra mit Fachbegriffliste: eigene Begriffe aus Einstellungen und bei „Medizinisches Deutsch“ häufige allgemeinmedizinische Diagnosen und Präparate werden bei der Erkennung bevorzugt (sherpa-onnx, Beam-Suche). Etwas langsamer als ohne Liste.',
  'parakeet-ultra': 'Parakeet Ultra ohne Fachbegriffliste (gleiches Modell, schnellste Variante).',
  'parakeet-medical-de': 'Parakeet v3, von Mediform auf deutsche medizinische Sprache nachtrainiert (117 h Audio). Laut Mediform 11 % statt 26 % Wortfehler auf deren Testset; unabhängig nicht geprüft.',
  'parakeet-neuro-de': 'Parakeet v3, von NeurologyAI auf deutsche neurologische Diktate nachtrainiert. Laut Hersteller 1 % Wortfehler auf dessen eigenem Datensatz; unabhängig nicht geprüft.',
  'whisper-turbo-de': 'Whisper large-v3-turbo, von primeLine auf Deutsch nachtrainiert. Mit Kontexthinweis für das Fachgebiet. Genau, aber auf dem Prozessor deutlich langsamer als Parakeet (mehrere Sekunden pro Satz).',
};
const presetLabels = { 'parakeet-ultra-hotwords': 'Parakeet Ultra mit Fachbegriffliste', 'parakeet-ultra': 'Parakeet Ultra', 'parakeet-medical-de': 'Parakeet Medizin DE', 'parakeet-neuro-de': 'Parakeet Neurologie DE',
  'whisper-turbo-de': 'Whisper Turbo Deutsch', custom: 'Eigenes Modell' };
let packaged = false, downloadable = new Set();
async function updateDownload() {
  const preset = $('speech-model').value;
  $('speech-model-hint').textContent = modelHints[preset] ?? '';
  if (preset === 'custom') return;
  if (!packaged) { $('download').hidden = false; return; }
  // In the installed app only models that are not bundled can be downloaded.
  const needed = downloadable.has(preset) && !(await api['model-installed'](preset));
  $('download').hidden = !needed;
  $('model-download-info').textContent = needed ? 'Dieses Modell ist nicht im Installer enthalten. Internet wird nur für den Download benötigt; die Spracherkennung arbeitet anschließend lokal.' :
    downloadable.has(preset) ? 'Das Modell ist heruntergeladen. Die Spracherkennung arbeitet lokal.' : 'Dieses Modell ist bereits enthalten. Die lokale Spracherkennung benötigt keine Internetverbindung und keine zusätzliche Installation.';
}
function updateLocation() {
  const whisper = settings.speech.preset.startsWith('whisper') || (settings.speech.preset === 'custom' && (settings.speech.engine || 'whisper') === 'whisper');
  const language = {de: 'Deutsch', en: 'Englisch', 'de-medical': 'Medizinisches Deutsch'}[settings.speech.language] || 'Medizinisches Deutsch';
  const medical = settings.speech.language === 'de-medical';
  const profile = settings.speech.medicalProfile === 'allgemeinmedizin';
  $('speech-profile-label').hidden = !medical;
  const dictionary = medical && settings.termCorrection !== false ? ' Fachbegriffe werden danach mit dem medizinischen Wörterbuch korrigiert, Dosierungen einheitlich geschrieben und beides unter dem Text angezeigt.' : '';
  // Parakeet chooses the language itself; the choice still selects the correction dictionary.
  $('speech-language-hint').textContent = whisper ? (medical ?
    `Sprache fest auf Deutsch. ${profile ? 'Ein allgemeinmedizinischer Kontexthinweis mit häufigen Diagnosen und Präparaten' : 'Ein medizinischer Kontexthinweis'} und eigene Begriffe aus Einstellungen unterstützen Whisper.${dictionary} Kein separat medizinisch trainiertes Modell; Fachbegriffe, Zahlen und Einheiten prüfen.` :
    `Sprache fest auf ${language}; keine automatische Sprachauswahl.`) :
    (medical ? `Parakeet erkennt die Sprache selbst.${dictionary} ${settings.speech.preset === 'parakeet-ultra-hotwords' ? 'Das Fachgebiet liefert hier die Fachbegriffliste.' : 'Das Fachgebiet wirkt nur bei Whisper und bei Parakeet mit Fachbegriffliste.'} ${['parakeet-medical-de', 'parakeet-neuro-de'].includes(settings.speech.preset) ? 'Medizinisch nachtrainiertes Modell' : 'Kein medizinisch trainiertes Modell'}; Fachbegriffe, Zahlen und Einheiten prüfen.` :
      'Parakeet erkennt die Sprache selbst. Diese Auswahl bestimmt nur, ob das medizinische Wörterbuch zur Nachkorrektur verwendet wird (bei „Medizinisches Deutsch“).');
  $('processing-location').textContent = `Spracherkennung: ${presetLabels[settings.speech.preset] ?? 'Eigenes Modell'} · ${whisper ? language : `Sprache automatisch${medical ? ' · Medizinisches Wörterbuch' : ''}`} · Lokal auf diesem Computer.`;
}
$('download').onclick = attempt(async () => {
  $('download').disabled = true; status('Modell wird heruntergeladen …');
  try { await api.download($('speech-model').value); status('Modell ist bereit.'); } finally { $('download').disabled = false; await updateDownload(); }
});
function updateServerPlaceholder() {
  const provider = catalog[$('provider').value];
  const port = $('provider').value === 'ollama' ? 11434 : 1234;
  $('baseURL').placeholder = $('location').value === 'lan'
    ? (provider?.local ? `http://ki-pc:${port}` : 'http://ki-pc:8080/v1')
    : (provider?.baseURL || 'https://api.example.com/v1');
}
$('location').onchange = () => {
  const provider = catalog[$('provider').value];
  if ($('location').value === 'lan' && $('baseURL').value === provider?.baseURL) $('baseURL').value = '';
  $('model-list').replaceChildren();
  updateServerPlaceholder();
};
$('provider').onchange = () => {
  const provider = catalog[$('provider').value];
  const keepNetwork = $('location').value === 'lan' && provider.local;
  $('location').value = keepNetwork ? 'lan' : provider.local ? 'local' : 'api';
  $('baseURL').value = keepNetwork ? '' : provider.baseURL;
  $('model').value = ''; $('apiKey').value = ''; $('model-list').replaceChildren();
  updateServerPlaceholder();
};
$('save-provider').onclick = attempt(async () => { settings.provider = providerConfig(); await save(); previewLiveDestination(); status('Verbindung gespeichert.'); });
$('discover').onclick = attempt(async () => {
  const models = await api.models(providerConfig()); $('model-list').replaceChildren(...models.map(id => new Option(id, id))); status(`${models.length} Modelle gefunden. Modellname auswählen oder eingeben.`);
});
$('test').onclick = attempt(async () => { status('Verbindung wird geprüft …'); await api.connection(providerConfig()); status('Verbindung funktioniert.'); });
$('save-settings').onclick = attempt(async () => {
  settings.startWithWindows = $('start-with-windows').checked;
  settings.historyEnabled = $('history-enabled').checked;
  settings.recordingIndicator = $('recording-indicator-enabled').checked;
  settings.muteOutputWhileRecording = $('mute-output-enabled').checked;
  settings.termCorrection = $('term-correction').checked;
  settings.modeSettings.customTerms = $('terms').value.split('\n').map(s => s.trim()).filter(Boolean);
  settings.modeSettings.systemPrompt = $('instruction').value; await save(); updateLocation(); status('Einstellungen gespeichert.');
});
$('clear-history').onclick = attempt(async () => { if (confirm('Gesamten Verlauf leeren?')) { await api['history-clear'](); await refreshHistory(); } });
api.onState(state => {
  busy = state !== 'idle'; $('record').disabled = busy; $('import').disabled = busy;
  $('cancel').hidden = !busy && recorder.state === 'idle';
  if (busy) status({ transcribing: 'Sprache wird erkannt …', rewriting: 'Text wird überarbeitet …', saving: 'Verlauf wird gespeichert …' }[state]);
});
api.onShortcut(mode => {
  if (busy || meetingBusy || dictationStartup || meetingStartup || meetingRecorder.state !== 'idle' || !settings || recorder.state === 'starting') return;
  if (recorder.state === 'idle') { $('mode').value = mode; shortcutStarted = Date.now(); }
  $('record').click();
});
// Last key of a sequence such as Alt + Leertaste + 1: the dictation that just started uses that mode.
// It can arrive before the recording has visibly started, so a recent shortcut start counts too.
let shortcutStarted = 0;
api.onShortcutMode(mode => {
  if (recorder.state === 'idle' && !dictationStartup && Date.now() - shortcutStarted > 3000) return;
  $('mode').value = mode;
  status(`Schreibmodus für dieses Diktat: ${$('mode').selectedOptions[0]?.textContent ?? mode}`);
});
api.onShortcutError(text => status(`Tastenkürzel nicht verfügbar: ${text}`));
api.onCancelRecording(() => $('cancel').click());
const shortHold = () => status('Kürzel vor Aufnahmebereitschaft losgelassen. Zum Diktieren länger halten.');
api.onHoldTooShort(shortHold);
api.onHoldStart(({token, mode}) => {
  if (busy || meetingBusy || dictationStartup || meetingStartup || !settings || recorder.state !== 'idle' || meetingRecorder.state !== 'idle') {
    api['hold-rejected'](token).catch(() => {}); return;
  }
  heldGesture = token; $('mode').value = mode; shortcutStarted = Date.now(); $('record').click();
});
api.onHoldStop(token => {
  if (heldGesture !== token) return;
  heldGesture = null;
  if (dictationStartup || recorder.state === 'starting') {
    cancelStartup();
    recorder.cancel(); api.cancel().catch(() => {}); recordingUI(false); shortHold();
  } else if (['recording', 'limit'].includes(recorder.state)) $('record').click();
});
api.onHoldFailed(({token, message}) => {
  if (heldGesture === token) {cancelStartup(); heldGesture = null; recorder.cancel(); recordingUI(false);}
  else if (heldGesture !== null || recorder.state !== 'idle') return;
  status(`Haltemodus nicht verfügbar: ${message}`);
});
api.onStopRecording(() => {
  if (['recording', 'limit'].includes(meetingRecorder.state)) $('meeting-record').click();
  else if (['recording', 'limit'].includes(recorder.state)) $('record').click();
});
try {
  const data = await api.load(); settings = data.settings; catalog = data.providers;
  const aboutTitle = document.createElement('h2'); aboutTitle.textContent = 'Über BlitzDic';
  const aboutText = document.createElement('p'); aboutText.id = 'app-version';
  aboutText.textContent = `Version ${data.version} · Windows 11. Diese App verwendet FFmpeg-Bibliotheken unter LGPL v2.1 oder später. Lizenztexte und der zugehörige FFmpeg-Quellcode sind im Windows-Paket enthalten.`;
  const licensesButton = document.createElement('button'); licensesButton.id = 'licenses-open';
  licensesButton.textContent = 'Lizenzen und Quellcode öffnen';
  licensesButton.onclick = attempt(() => api['licenses-open']());
  $('settings').append(aboutTitle, aboutText, licensesButton);
  const updateNote = document.createElement('p');
  updateNote.textContent = 'Die Versionsprüfung fragt öffentlich zugängliche GitHub-Veröffentlichungen nur auf Knopfdruck ab. Es wird nichts automatisch heruntergeladen oder installiert.';
  const updateActions = document.createElement('div'); updateActions.className = 'actions';
  const updateCheck = document.createElement('button'); updateCheck.id = 'release-check'; updateCheck.textContent = 'Auf neue Version prüfen';
  const releasesOpen = document.createElement('button'); releasesOpen.id = 'releases-open'; releasesOpen.textContent = 'Veröffentlichungen öffnen';
  const updateStatus = document.createElement('p'); updateStatus.id = 'release-status'; updateStatus.setAttribute('role', 'status');
  updateCheck.onclick = async () => {
    updateCheck.disabled = true; updateStatus.textContent = 'Veröffentlichungen werden geprüft …';
    try {
      const result = await api['release-check']();
      updateStatus.textContent = {
        unpublished: 'Keine öffentlich zugängliche Veröffentlichung gefunden. Bei einem privaten Repository bitte „Veröffentlichungen öffnen“ nutzen.',
        'no-windows-installer': `Für ${result.version} gibt es noch keinen passenden Windows-Installer.`,
        available: `Version ${result.version} ist verfügbar. Du kannst sie unter Veröffentlichungen herunterladen.`,
        current: `Keine neuere stabile Windows-Version gefunden. Letzte Veröffentlichung: ${result.version}.`,
      }[result.state] || 'Veröffentlichung konnte nicht geprüft werden.';
    } catch (error) {updateStatus.textContent = errorText(error);}
    finally {updateCheck.disabled = false;}
  };
  releasesOpen.onclick = attempt(() => api['releases-open']());
  updateActions.append(updateCheck, releasesOpen);
  const supportTitle = document.createElement('h3'); supportTitle.textContent = 'Problem melden';
  const supportNote = document.createElement('p'); supportNote.textContent = 'Der Bericht enthält nur App-Version und Windows-Plattform sowie Felder für deine Fehlerbeschreibung. Keine Einstellungen, Diktate oder Schlüssel. Prüfe den Text vor dem Weitergeben.';
  const supportPreview = document.createElement('textarea'); supportPreview.id = 'support-report'; supportPreview.readOnly = true; supportPreview.hidden = true;
  supportPreview.setAttribute('aria-label', 'Supportinformationen zur Prüfung');
  const supportPrepare = document.createElement('button'); supportPrepare.id = 'support-prepare'; supportPrepare.textContent = 'Supportinformationen anzeigen';
  const supportCopy = document.createElement('button'); supportCopy.id = 'support-copy'; supportCopy.textContent = 'Supportinformationen kopieren'; supportCopy.hidden = true;
  supportPrepare.onclick = attempt(async () => {supportPreview.value = await api['support-info'](); supportPreview.hidden = false; supportCopy.hidden = false;});
  supportCopy.onclick = attempt(async () => {await api.copy(supportPreview.value); status('Supportinformationen kopiert. Es wurde nichts versendet.');});
  $('settings').append(updateNote, updateActions, updateStatus, supportTitle, supportNote, supportPrepare, supportPreview, supportCopy);
  speakerModelsAvailable = data.speakerModelsAvailable;
  $('meeting-speaker-count').replaceChildren(new Option('Automatisch (experimentell)', '-1'),
    ...Array.from({length: 20}, (_, index) => new Option(String(index + 1), String(index + 1))));
  $('meeting-diarize').disabled = !speakerModelsAvailable;
  $('meeting-speaker-count').disabled = !speakerModelsAvailable;
  $('meeting-speaker-availability').textContent = speakerModelsAvailable ? 'Lokale Sprecherzuordnungsmodelle sind vorhanden.' : 'Dieses Paket enthält noch keine Sprecherzuordnungsmodelle.';
  const originalButton = document.createElement('button'); originalButton.textContent = 'Wortgenaues Transkript';
  originalButton.onclick = () => { if (lastOriginal) { $('result').value = lastOriginal; status('Ursprüngliches Transkript wiederhergestellt.'); } };
  $('copy').before(originalButton);
  const replacementHeading = document.createElement('h3'); replacementHeading.textContent = 'Feste Ersetzungen';
  const replacementLabel = document.createElement('label'); replacementLabel.textContent = 'Eine Regel pro Zeile: gesprochen => geschrieben';
  const replacements = document.createElement('textarea');
  replacements.value = (settings.modeSettings.replacements || []).map(r => `${r.spoken} => ${r.written}`).join('\n');
  replacementLabel.append(replacements);
  const replacementSave = document.createElement('button'); replacementSave.textContent = 'Ersetzungen speichern';
  replacementSave.onclick = attempt(async () => {
    const rules = replacements.value.split('\n').filter(line => line.trim()).map(line => {
      const split = line.indexOf('=>');
      if (split < 1 || !line.slice(0, split).trim()) throw new Error('Jede Ersetzung braucht das Format: gesprochen => geschrieben');
      return { spoken: line.slice(0, split).trim(), written: line.slice(split + 2).trim() };
    });
    settings.modeSettings.replacements = rules; await save(); status('Ersetzungen gespeichert.');
  });
  $('settings').append(replacementHeading, replacementLabel, replacementSave);
  const appTitle = document.createElement('h3'); appTitle.textContent = 'Schreibmodus pro Programm';
  const appNote = document.createElement('p'); appNote.textContent = 'Gilt beim Start über das Wortgenau-Tastenkürzel (standardmäßig Alt + Leertaste). Die anderen Modus-Tastenkürzel behalten ihre feste Wahl. Eine Regel pro Zeile, zum Beispiel: winword.exe => clean. Modi: verbatim, clean, calm, emoji.';
  const appRules = document.createElement('textarea'); appRules.id = 'app-mode-rules';
  appRules.setAttribute('aria-label', 'Programmregeln für Schreibmodi');
  appRules.value = (settings.appModes || []).map(rule => `${rule.executable} => ${rule.mode}`).join('\n');
  const appSave = document.createElement('button'); appSave.id = 'save-app-modes'; appSave.textContent = 'Programmregeln speichern';
  appSave.onclick = attempt(async () => {
    const rules = parseAppModes(appRules.value); settings.appModes = rules;
    await save(); status('Programmregeln gespeichert.');
  });
  $('settings').append(appTitle, appNote, appRules, appSave);
  const websiteTitle = document.createElement('h3'); websiteTitle.textContent = 'Schreibmodus pro Website';
  const websiteNote = document.createElement('p');
  websiteNote.textContent = 'Gilt für das Wortgenau-Kürzel. Die spezifischste Website-Regel hat Vorrang vor der Programmregel; eine Domain umfasst ihre Unterdomains. Andere Modus-Kürzel behalten ihre Auswahl. Eine Regel pro Zeile: mail.beispiel.de => clean. Modi: verbatim, clean, calm, emoji. Gespeichert wird nur der Hostname, keine vollständige Adresse. Ohne eingerichtetes LLM bleibt der Text wortgenau.';
  const websiteRules = document.createElement('textarea'); websiteRules.id = 'website-mode-rules';
  websiteRules.setAttribute('aria-label', 'Website-Regeln für Schreibmodi');
  websiteRules.value = (settings.websiteModes || []).map(rule => `${rule.host} => ${rule.mode}`).join('\n');
  const websiteSave = document.createElement('button'); websiteSave.id = 'save-website-modes'; websiteSave.textContent = 'Website-Regeln speichern';
  websiteSave.onclick = attempt(async () => {
    const rules = parseWebsiteModes(websiteRules.value);
    settings.websiteModes = rules; await save();
    websiteRules.value = rules.map(rule => `${rule.host} => ${rule.mode}`).join('\n');
    status('Website-Regeln gespeichert.');
  });
  $('settings').append(websiteTitle, websiteNote, websiteRules, websiteSave);
  const shortcutsTitle = document.createElement('h3'); shortcutsTitle.textContent = 'Globale Tastenkürzel';
  const shortcutsNote = document.createElement('p'); shortcutsNote.textContent = 'Einmal drücken startet, erneut drücken beendet die Aufnahme. Beim Schließen bleibt BlitzDic im Infobereich aktiv.';
  $('settings').append(shortcutsTitle, shortcutsNote);
  const escapeNote = document.createElement('p');
  escapeNote.textContent = 'Escape beendet eine laufende Aufnahme und transkribiert sie. Während der Verarbeitung bricht Escape den Vorgang ab. Außerhalb eines Vorgangs bleibt Escape für andere Programme verfügbar.';
  $('settings').append(escapeNote);
  const behaviorLabel = document.createElement('label'); behaviorLabel.textContent = 'Kürzelbedienung';
  const behavior = document.createElement('select'); behavior.id = 'shortcut-behavior';
  behavior.add(new Option('Drücken: starten / erneut drücken: beenden', 'toggle'));
  behavior.add(new Option('Halten: aufnehmen / loslassen: beenden', 'hold'));
  behavior.value = settings.shortcutBehavior ?? 'toggle';
  const behaviorNote = () => {shortcutsNote.textContent = behavior.value === 'hold' ?
    'Kürzel halten, bis die Aufnahmeanzeige erscheint, dann sprechen. Loslassen beendet die Aufnahme. Die Knöpfe und der Infobereich bleiben unabhängig davon Start-/Stopp-Schalter.' :
    'Einmal drücken startet, erneut drücken beendet die Aufnahme. Beim Schließen bleibt BlitzDic im Infobereich aktiv.';};
  behaviorNote(); behaviorLabel.append(behavior); $('settings').append(behaviorLabel);
  behavior.onchange = attempt(async () => {
    behavior.disabled = true;
    settings.shortcutBehavior = behavior.value;
    try {await save();}
    catch (error) {
      try {settings.shortcutBehavior = (await api.load()).settings.shortcutBehavior ?? 'toggle'; behavior.value = settings.shortcutBehavior;}
      finally {behaviorNote(); behavior.disabled = false;}
      throw error;
    }
    behavior.disabled = false; behaviorNote(); status('Kürzelbedienung gespeichert.');
  });
  const shortcutHint = document.createElement('p'); shortcutHint.id = 'shortcut-hint';
  shortcutHint.textContent = 'Zum Ändern ins Feld klicken und die Tasten drücken. Für eine Tastenfolge wie Alt + Leertaste + 1 die Alt-Taste halten und Leertaste und 1 nacheinander drücken; Alt + Leertaste startet dabei Wortgenau, die Zahl wählt den Schreibmodus. Rücktaste entfernt ein Kürzel, Escape bricht ab.';
  $('settings').append(shortcutHint);
  for (const [mode, title] of Object.entries({verbatim:'Wortgenau',clean:'Überarbeiten',calm:'Ruhig formulieren',emoji:'Mit Emojis'}))
    $('settings').append(shortcutField(mode, title));
  $('speech-model').add(new Option('Eigenes kompatibles Modell', 'custom'));
  const customBox = document.createElement('div');
  const engineLabel = document.createElement('label'); engineLabel.textContent = 'Modellformat';
  const engine = document.createElement('select');
  engine.add(new Option('Whisper / CTranslate2', 'whisper'));
  engine.add(new Option('Parakeet TDT / ONNX INT8', 'parakeet'));
  engine.value = settings.speech.engine || 'whisper'; engineLabel.append(engine);
  const directory = document.createElement('p'); directory.textContent = settings.speech.modelDirectory || 'Noch kein Modellordner gewählt.';
  const choose = document.createElement('button'); choose.textContent = 'Modellordner auswählen';
  choose.onclick = attempt(async () => {
    const path = await api['model-directory'](); if (!path) return;
    settings.speech.modelDirectory = path; settings.speech.engine = engine.value;
    await save(); directory.textContent = path; status('Eigenes Modell gespeichert.');
  });
  engine.onchange = attempt(async () => { settings.speech.engine = engine.value; await save(); updateLocation(); });
  const note = document.createElement('p'); note.textContent = 'Weitere Modelle werden nicht vorbelegt. Verwende einen vollständigen lokalen Modellordner im gewählten Format. Andere Architekturen benötigen einen eigenen Adapter.';
  customBox.append(engineLabel, directory, choose, note); $('models').append(customBox);
  const customVisibility = () => { customBox.hidden = $('speech-model').value !== 'custom'; $('download').hidden = !customBox.hidden; };
  $('speech-model').addEventListener('change', customVisibility);
  packaged = data.modelsBundled === true;
  downloadable = new Set((data.speechPresets ?? []).filter(p => p.download).map(p => p.id));
  for (const [id, provider] of Object.entries(catalog)) $('provider').add(new Option(provider.label, id));
  for (const id of ['provider', 'location', 'baseURL', 'model', 'apiKey']) $(id).value = settings.provider[id] || '';
  updateServerPlaceholder();
  $('mode').value = settings.mode; $('speech-model').value = settings.speech.preset;
  $('speech-language').value = settings.speech.language;
  $('speech-profile').value = settings.speech.medicalProfile ?? '';
  customVisibility(); await updateDownload();
  $('start-with-windows').checked = settings.startWithWindows !== false;
  if (!data.autostart?.available) $('start-with-windows-hint').textContent += ' Wirkt nur im installierten Programm.';
  else if (data.autostart.deactivated && settings.startWithWindows !== false)
    $('start-with-windows-hint').textContent += ' Derzeit in Windows deaktiviert (Task-Manager → Autostart). Zum Einschalten dort aktivieren oder hier aus- und wieder einschalten und jeweils speichern.';
  $('history-enabled').checked = settings.historyEnabled;
  $('recording-indicator-enabled').checked = settings.recordingIndicator !== false;
  $('mute-output-enabled').checked = settings.muteOutputWhileRecording === true;
  $('term-correction').checked = settings.termCorrection !== false;
  $('terms').value = settings.modeSettings.customTerms.join('\n'); $('instruction').value = settings.modeSettings.systemPrompt || '';
  updateLocation(); previewLiveDestination(); await refreshHistory(); await refreshMeetings();
  navigator.mediaDevices?.addEventListener('devicechange', refreshMicrophones);
  await refreshMicrophones();
} catch (error) { status(error.message); }
