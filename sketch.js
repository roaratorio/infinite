// ============================================================
// sketch.js
// Infinity melody (Nørgård s(n) + Arnold) + Rhythmic Infinity overlay
// + MIDI export toggle: Pitch only vs Pitch + infinity rhythm
// Arnold mode:
//   - Seed A must be a cell of 2–9 notes
//   - Output snaps to whole cells, not exceeding min(userLength, 1000)
// ============================================================

// ===== Utility: note/midi conversions =====
const NOTE_TO_SEMITONE = {
  'C':0, 'C#':1, 'Db':1, 'D':2, 'D#':3, 'Eb':3, 'E':4, 'Fb':4, 'E#':5, 'F':5,
  'F#':6, 'Gb':6, 'G':7, 'G#':8, 'Ab':8, 'A':9, 'A#':10, 'Bb':10, 'B':11,
  'Cb':11, 'B#':0
};

let followDuringPlay = true;
let followCooldownUntilMs = 0;

function noteToMidi(n) {
  if (typeof n === 'number') return Math.round(n);

  const s = String(n).trim();
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);

  // allow note name without octave (defaults to octave 4)
  const m1 = s.match(/^([A-Ga-g])([b#]?)$/);
  if (m1) {
    const name = (m1[1].toUpperCase()) + (m1[2] || '');
    const semi = NOTE_TO_SEMITONE[name];
    if (semi == null) return NaN;
    const octave = 4;
    return 12 * (octave + 1) + semi;
  }

  // note with octave
  const m2 = s.match(/^([A-Ga-g])([b#]?)(-?\d+)$/);
  if (!m2) return NaN;

  const name = (m2[1].toUpperCase()) + (m2[2] || '');
  const octave = parseInt(m2[3], 10);
  const semi = NOTE_TO_SEMITONE[name];
  if (semi == null) return NaN;

  return 12 * (octave + 1) + semi; // C4 = 60
}

function midiToNote(m) {
  m = Math.round(m);
  const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const pitch = ((m % 12) + 12) % 12;
  const octave = Math.floor(m / 12) - 1;
  return names[pitch] + octave;
}

function clampMidi(m) {
  return Math.max(24, Math.min(96, Math.round(m)));
}

function mod(a, m) { return ((a % m) + m) % m; }

// ===== Infinity series s(n) (Nørgård) =====
const sCache = new Map([[0,0]]);
function s(n){
  if (sCache.has(n)) return sCache.get(n);
  const v = (n % 2 === 0) ? -s(n >> 1) : s(n >> 1) + 1;
  sCache.set(n, v);
  return v;
}

// ===== Helpers =====
function parseSeedList(str){
  const raw = String(str)
    .split(/[, \t\r\n]+/)
    .map(t => t.trim())
    .filter(Boolean);

  const midis = raw.map(noteToMidi);
  if (midis.some(isNaN)) {
    throw new Error('Arnold mode: invalid pitch in seed (use G, G4, Bb3, or MIDI numbers).');
  }

  const out = midis.map(clampMidi);
  if (out.length < 2 || out.length > 9) {
    throw new Error('Arnold mode: seed cell must have 2–9 pitches.');
  }
  return out;
}

// ===== Arnold cell builder (interval pointer walks the concatenated row) =====
function buildArnoldCells(seedCell, numCells){
  const L = seedCell.length;
  if (L < 2) throw new Error('Arnold mode: seed cell needs ≥ 2 notes.');

  const altSign = i => (i % 2 === 0 ? -1 : +1); // -, +, -, + ...

  let row = seedCell.slice();
  const seedIntervals = [];
  for (let i = 0; i < L - 1; i++) seedIntervals.push(seedCell[i+1] - seedCell[i]);

  const cells = [ seedCell.slice() ];
  let p = 0;

  while (cells.length < numCells) {
    let I;
    if (p < seedIntervals.length) {
      I = seedIntervals[p];
    } else {
      // safe fallback when p outruns row growth
      if (p + 1 >= row.length) I = row[row.length - 1] - row[row.length - 2];
      else I = row[p+1] - row[p];
    }

    const prev = cells[cells.length - 1];
    const next = new Array(L);
    for (let i = 0; i < L; i++) next[i] = clampMidi(prev[i] + altSign(i) * I);

    cells.push(next);
    row = row.concat(next);
    p += 1;
  }

  return cells.flat();
}

// ===== Pitch mapping modes =====
function generateSequence(seedA, seedB, len, mode, opt={}){
  // Arnold mode: Seed A is a cell (2–9 pitches). Output snaps to whole cells <= min(len,1000).
if (String(mode).startsWith('arnold')) {
  const cell = parseSeedList(seedA);
  const seedLen = cell.length;

  const MAX_NOTES = 1000;
  const targetNotes = Math.max(1, Math.min(MAX_NOTES, len));

  // Whole-cell snap: how many full cells can we fit without exceeding targetNotes?
  const maxCellsByLength = Math.max(1, Math.floor(targetNotes / seedLen));

  // Auto-fill up to the length ceiling, but still respect a safe upper bound
  const safeCapCells = 256;

  // Use whichever is smaller: (cells required to fill length) vs safe cap
  // This ensures you get the full length (snapped) without having to manually raise "cells".
  const cellsUsed = Math.min(maxCellsByLength, safeCapCells);

  const seq = buildArnoldCells(cell, cellsUsed);
  return seq.map(clampMidi);
}


  // Non-Arnold modes: two single-note seeds
  const A = noteToMidi(seedA);
  const B = noteToMidi(seedB);

  if (isNaN(A) || isNaN(B)) {
    throw new Error(
      `Invalid seed pitch(es). SeedA="${seedA}" SeedB="${seedB}". ` +
      `Use C4, F#3, G, Bb or MIDI numbers. ` +
      `If Seed A is a list, switch Mapping Mode to Arnold.`
    );
  }

  const out = [];
  const cappedLen = Math.max(1, Math.min(1000, len));

  if (mode === 'diatonic') {
    // (kept from your original) diatonic in C major
    const CMajor = [0,2,4,5,7,9,11];
    for (let n=0; n<cappedLen; n++) {
      const val = s(n);
      const oct = Math.trunc(val / 7);
      const deg = ((val % 7) + 7) % 7;
      const m = (Math.floor(A/12)*12) + CMajor[deg] + 12*oct;
      out.push(clampMidi(m));
    }
  } else if (mode === 'mirror') {
    const step = Math.max(1, Math.abs(B - A));
    for (let n=0; n<cappedLen; n++) {
      const val = s(n);
      const m = val >= 0 ? A + Math.abs(val)*step : A - Math.abs(val)*step;
      out.push(clampMidi(m));
    }
  } else { // chromatic
    const delta = B - A;
    for (let n=0; n<cappedLen; n++) out.push(clampMidi(A + s(n)*delta));
  }
  return out;
}

// ============================================================
// Rhythmic Infinity
// d(i) = number of bit transitions in "0"+binary(i)
// a(i) = Fibonacci(d(i)+4)
// durBeats = a(i) * baseUnitBeats, baseUnitBeats = 1/durScale
// ============================================================

function dN(i) {
  const bits = i.toString(2);
  const s = "0" + bits;
  let t = 0;
  for (let k = 1; k < s.length; k++) if (s[k] !== s[k - 1]) t++;
  return t;
}

function fib(k) {
  if (k <= 0) return 0;
  if (k === 1) return 1;
  let a = 0, b = 1;
  for (let i = 2; i <= k; i++) {
    const n = a + b;
    a = b;
    b = n;
  }
  return b;
}

function aN(i) {
  return fib(dN(i) + 4);
}

function readTempoBPM(){
  const el = document.getElementById('tempo');
  const bpm = Math.max(30, Math.min(240, parseInt(el?.value, 10) || 96));
  if (el) el.value = bpm;
  return bpm;
}

function readDurScale(){
  const el = document.getElementById('durScale');
  const v = Math.max(1, Math.min(24, parseInt(el?.value, 10) || 8));
  if (el) el.value = v;
  return v;
}

function baseUnitBeatsFromDurScale(durScale){
  return 1 / durScale; // e.g. 8 => 1/8 beat
}

// ===== State =====
let pitches = [];       // MIDI pitches
let events = [];        // {i, midi, d, a, durBeats, startBeats}

let playing = false;
let synth = null;

let W = 900, H = 380, laneMin=36, laneMax=84;

// playback engine (variable durations)
let playIdx = 0;
let nextMs = 0;

// flash schedule stored in audio seconds (for simple highlight)
let flashes = []; // { index, startSec, endSec }
function scheduleFlashAtAudioTime(index, startAbsSec, durSec){
  flashes.push({ index, startSec: startAbsSec, endSec: startAbsSec + durSec });
}
function isCurrentlyFlashing(index){
  const nowSec = getAudioContext().currentTime;
  for (const f of flashes){
    if (f.index === index && nowSec >= f.startSec && nowSec <= f.endSec) return true;
  }
  return false;
}

// ===== p5 setup/draw =====
function setup(){
  const holder = document.getElementById('sketch-holder');
  const c = createCanvas(W, H);
  if (holder) c.parent(holder);

  frameRate(60);
  noLoop();

  // --- Core UI buttons ---
  select('#generate')?.mousePressed(() => {
    doGenerate({ silent:false });
    // if user regenerates while not playing, show updated view immediately
    if (!playing) redraw();
  });

  select('#play')?.mousePressed(async () => {
    await userStartAudio();
    await getAudioContext().resume?.();
    doPlay();
    loop();
  });

  select('#stop')?.mousePressed(() => {
    doStop();
    noLoop();
    redraw();
  });

  document.getElementById('exportMidi')?.addEventListener('click', exportMIDI);

  // --- Viewport controls: force redraw when user changes them ---
  const scrollEl  = document.getElementById('scroll');
  const winEl     = document.getElementById('windowBeats');
  const readoutEl = document.getElementById('scrollReadout');

  // Ensure the readout isn't blank on load
  if (readoutEl) readoutEl.textContent = '0%';

  // Slider: pause auto-follow briefly + redraw when not playing
  scrollEl?.addEventListener('input', () => {
    followCooldownUntilMs = millis() + 1500; // pause follow after user interaction
    if (!playing) redraw();                  // IMPORTANT: noLoop() means we must redraw manually
  });

  // Window size: redraw when not playing
  winEl?.addEventListener('input', () => {
    if (!playing) redraw();
  });
  winEl?.addEventListener('change', () => {
    if (!playing) redraw();
  });

  // --- Optional: follow checkbox toggle ---
  const followEl = document.getElementById('follow');
  if (followEl) {
    followDuringPlay = !!followEl.checked;
    followEl.addEventListener('change', () => {
      followDuringPlay = !!followEl.checked;
      if (!playing) redraw();
    });
  }

  // Optional: redraw on tempo/dur changes (nice UX)
  const tempoEl = document.getElementById('tempo');
  tempoEl?.addEventListener('input', () => { if (!playing) redraw(); });
  tempoEl?.addEventListener('change', () => { if (!playing) redraw(); });

  const durEl = document.getElementById('durScale');
  durEl?.addEventListener('input', () => { if (!playing) redraw(); });
  durEl?.addEventListener('change', () => { if (!playing) redraw(); });

  // Initial build + paint
  doGenerate({ silent:true });
  redraw();
}


function draw(){
  background(12);
  stroke(40); strokeWeight(1);

  for (let i=0; i<=16; i++){
    const x = map(i,0,16,20,width-20);
    line(x, 16, x, height-20);
  }
  for (let p=laneMin; p<=laneMax; p+=12){
    const y = map(p, laneMin, laneMax, height-24, 24);
    stroke(34); line(20, y, width-20, y);
  }

  noStroke(); fill(180); textSize(12);
  text('Time (rhythmic infinity) →', 22, 14);
  push(); translate(8, H/2); rotate(-HALF_PI); text('Pitch (MIDI)', 0, 0); pop();

  if (events.length === 0) return;

  // playback tick
  if (playing && millis() >= nextMs) {
    triggerSound(events[playIdx]);
    advance();
  }

  drawTimeScaledBars();
}

// ===== Generate =====
function doGenerate({silent=false} = {}){
  // reset playback so updates are obvious
  doStop();
  flashes = [];
  playing = false;

  const seedA = document.getElementById('seedA')?.value ?? 'C4';
  const seedB = document.getElementById('seedB')?.value ?? 'G4';
  const len   = Math.max(1, Math.min(1000, parseInt(document.getElementById('length')?.value, 10) || 16));
  const mode  = (document.getElementById('mode')?.value || 'chromatic').trim().toLowerCase();
  const cells = parseInt(document.getElementById('cells')?.value, 10) || 3;

  try {
    pitches = generateSequence(seedA, seedB, len, mode, { cells });
  } catch (err) {
    pitches = [];
    events = [];
    renderError(String(err?.message || err));
    redraw();
    return;
  }

  // In Arnold mode, snap length display to actual (whole-cell) output
  if (mode.startsWith('arnold')) {
    const lenEl = document.getElementById('length');
    if (lenEl) lenEl.value = pitches.length;
  }

  // build rhythmic infinity overlay
  const bpm = readTempoBPM();
  const durScale = readDurScale();
  const baseUnitBeats = baseUnitBeatsFromDurScale(durScale);

  events = [];
  let tBeats = 0;
  for (let i = 0; i < pitches.length; i++){
    const d = dN(i);
    const a = aN(i);
    const durBeats = a * baseUnitBeats;

    events.push({
      i,
      midi: pitches[i],
      d,
      a,
      durBeats,
      startBeats: tBeats
    });

    tBeats += durBeats;
  }

  playIdx = 0;
  nextMs = 0;

  refreshList(mode, bpm, baseUnitBeats);
  if (!silent) redraw();
}

// ===== Playback =====
function resetPlayback() {
  playIdx = 0;
  nextMs = millis() + 60;
}

function advance() {
  const bpm = readTempoBPM();
  const msPerBeat = 60000 / bpm;
  const durMs = events[playIdx].durBeats * msPerBeat;
  nextMs = millis() + Math.max(25, durMs);
  playIdx = (playIdx + 1) % events.length;
}

function triggerSound(ev) {
  if (!synth) {
    synth = new p5.MonoSynth();
    try { synth.setADSR(0.005, 0.03, 0.0, 0.04); } catch (e) {}
  }

  const bpm = readTempoBPM();
  const secPerBeat = 60 / bpm;
  const durSec = ev.durBeats * secPerBeat;
  const noteSec = Math.max(0.02, durSec * 0.92);

  const ctx = getAudioContext();
  const tAbs = ctx.currentTime + 0.002;
  const freq = midiToFreq(Math.round(ev.midi));

  const amp = constrain(0.55 + ev.d * 0.03, 0.55, 0.85);

  synth.play(freq, amp, 0, noteSec);
  scheduleFlashAtAudioTime(ev.i, tAbs, noteSec);
}

async function doPlay(){
  if (events.length === 0) return;
  if (playing) return;

  playing = true;

  const btnPlay = document.getElementById('play');
  if (btnPlay) btnPlay.disabled = true;

  resetPlayback();
  loop();

  // auto-stop after one pass
  const bpm = readTempoBPM();
  const secPerBeat = 60 / bpm;
  const totalBeats = events[events.length - 1].startBeats + events[events.length - 1].durBeats;
  const totalMs = totalBeats * secPerBeat * 1000 + 150;

  setTimeout(() => {
    playing = false;
    if (btnPlay) btnPlay.disabled = false;
    noLoop();
    redraw();
  }, totalMs);
}

function doStop(){
  playing = false;
  const btnPlay = document.getElementById('play');
  if (btnPlay) btnPlay.disabled = false;
  if (synth) { try { synth.dispose(); } catch(e){} synth = null; }
}

// ===== Visual =====
function drawTimeScaledBars(){
  if (!events.length) return;

  // Total timeline in beats (rhythmic infinity)
  const totalBeats = events[events.length - 1].startBeats + events[events.length - 1].durBeats;

  // UI
  const scrollEl  = document.getElementById('scroll');
  const readoutEl = document.getElementById('scrollReadout');
  const winEl     = document.getElementById('windowBeats');

  const scrollVal = Math.max(0, Math.min(1000, parseInt(scrollEl?.value, 10) || 0));
  const windowBeats = Math.max(2, Math.min(256, parseFloat(winEl?.value) || 32));

  // Viewport start/end in beats (LET because auto-follow may overwrite them)
  const maxStart = Math.max(0, totalBeats - windowBeats);
  let viewStart = (scrollVal / 1000) * maxStart;
  let viewEnd   = viewStart + windowBeats;

  // --- Auto-follow during playback (doesn't fight manual scroll) ---
  if (playing && followDuringPlay && millis() > followCooldownUntilMs) {
    const cur = events[playIdx];
    if (cur) {
      const curStart = cur.startBeats;
      const curEnd   = cur.startBeats + cur.durBeats;

      // Padding inside the window so the note isn't glued to the edge
      const pad = Math.min(2, windowBeats * 0.15);

      let desiredStart = viewStart;

      if (curStart < viewStart + pad) {
        desiredStart = curStart - pad;
      } else if (curEnd > viewEnd - pad) {
        desiredStart = curEnd + pad - windowBeats;
      }

      // Clamp
      desiredStart = Math.max(0, Math.min(maxStart, desiredStart));

      // Convert to slider units
      const newScroll = (maxStart <= 0) ? 0 : Math.round((desiredStart / maxStart) * 1000);

      // Update slider UI gently
      if (scrollEl && Math.abs(newScroll - scrollVal) > 2) {
        scrollEl.value = String(newScroll);
      }

      // Apply for this frame
      viewStart = desiredStart;
      viewEnd   = viewStart + windowBeats;
    }
  }

  // Readout (% along full timeline)
  if (readoutEl) {
    const pct = Math.round((viewStart / Math.max(0.0001, totalBeats)) * 100);
    readoutEl.textContent = `${pct}%`;
  }

  // X scale within the visible window
  const innerW = width - 40;
  const scaleX = innerW / windowBeats;

  // Draw only visible events (time-ordered)
  for (let i = 0; i < events.length; i++){
    const ev = events[i];
    const evStart = ev.startBeats;
    const evEnd   = ev.startBeats + ev.durBeats;

    if (evEnd < viewStart) continue;
    if (evStart > viewEnd) break;

    const y = map(ev.midi, laneMin, laneMax, height - 24, 24);
    const x = 20 + (evStart - viewStart) * scaleX + 2;
    const w = Math.max(4, ev.durBeats * scaleX - 4);
    const h = 14;

    const isCurrent = (i === playIdx);
    const flashing = isCurrentlyFlashing(ev.i);

    fill(flashing ? color(110, 231, 255) : color(90, 150, 230));
    rect(x, y - h/2, w, h, 6);

    // --- Improved label policy (less clutter, more informative) ---
    const prev = (i > 0) ? events[i - 1] : null;
    const pitchChanged = !prev || prev.midi !== ev.midi;

    // Label rules:
    // 1) Always label the currently sounding note
    // 2) Label when pitch changes (helps track melody)
    // 3) When stopped, add sparse landmark labels every 16 notes
    const shouldLabel =
      isCurrent ||
      pitchChanged ||
      (!playing && (i % 16 === 0)) ||
      (!playing && flashing);

    if (shouldLabel) {
      fill(isCurrent ? 255 : 230);
      textSize(isCurrent ? 11 : 10);
      textAlign(LEFT, BOTTOM);
      text(midiToNote(ev.midi), x + 4, y - 6);
    }
  }

  // Small HUD hint
  noStroke();
  fill(180);
  textSize(11);
  textAlign(RIGHT, TOP);
  text(`Window: ${windowBeats} beats`, width - 22, 18);
}




// ===== Notes list =====
function refreshList(mode, bpm, baseUnitBeats){
  const list = document.getElementById('noteList');
  if (!list) return;

  list.innerHTML = '';

  const head = document.createElement('span');
  head.className = 'note-tag';
  head.textContent = `mode=${mode} • notes=${events.length} • bpm=${bpm} • baseUnit=${baseUnitBeats.toFixed(4)} beats`;
  list.appendChild(head);

  const show = Math.min(120, events.length);
  for (let i = 0; i < show; i++){
    const ev = events[i];
    const tag = document.createElement('span');
    tag.className = 'note-tag';
    tag.textContent = `${i+1}. ${midiToNote(ev.midi)} | d=${ev.d} a=${ev.a} dur=${ev.durBeats.toFixed(3)}b`;
    list.appendChild(tag);
  }

  if (events.length > show) {
    const more = document.createElement('span');
    more.className = 'note-tag';
    more.style.opacity = '0.7';
    more.textContent = `… (${events.length - show} more not shown)`;
    list.appendChild(more);
  }
}

function renderError(msg){
  const list = document.getElementById('noteList');
  if (!list) return;
  list.innerHTML = '';
  const div = document.createElement('div');
  div.style.color = '#ffb3b3';
  div.style.padding = '6px 0';
  div.textContent = msg;
  list.appendChild(div);
}

// ============================================================
// MIDI export with toggle
// exportMode:
//   - "pitch": even durations (baseUnitBeats)
//   - "pitchRhythm": rhythmic infinity durations
// ============================================================

function exportMIDI(){
  doGenerate({silent:true}); // ensure fresh

  if (!events.length) {
    alert('Nothing to export.');
    return;
  }

  const exportMode = (document.getElementById('exportMode')?.value || 'pitchRhythm').trim();
  const bpm = readTempoBPM();
  const ppq = 480;

  let mono;
  if (exportMode === 'pitch') {
    const baseUnitBeats = baseUnitBeatsFromDurScale(readDurScale());
    mono = pitches.map(m => ({ midi: m, durBeats: baseUnitBeats }));
  } else {
    mono = events.map(ev => ({ midi: ev.midi, durBeats: ev.durBeats }));
  }

  const bytes = buildMIDIFromMonoEvents(mono, { bpm, ppq });
const noteCount = (exportMode === 'pitch') ? pitches.length : events.length;
const fname = exportMode === 'pitch'
  ? `infinity_pitch_only_${noteCount}notes_${bpm}bpm.mid`
  : `infinity_pitch_plus_rhythm_${noteCount}notes_${bpm}bpm.mid`;


  downloadMIDI(bytes, fname);
}

// ---- MIDI writer (Format 0, single track) ----
function writeVarLenTo(arr, v) {
  let buffer = v & 0x7F;
  const bytes = [];
  while ((v >>= 7)) {
    buffer <<= 8;
    buffer |= ((v & 0x7F) | 0x80);
  }
  while (true) {
    bytes.push(buffer & 0xFF);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  arr.push(...bytes);
}

function buildMIDIFromMonoEvents(monoEvents, opts = {}) {
  const bpm = opts.bpm ?? 96;
  const ppq = opts.ppq ?? 480;
  const mpq = Math.round(60000000 / bpm);

  const track = [];

  // Tempo meta
  writeVarLenTo(track, 0);
  track.push(0xFF, 0x51, 0x03, (mpq >> 16) & 0xFF, (mpq >> 8) & 0xFF, mpq & 0xFF);

  // Time signature meta (4/4)
  writeVarLenTo(track, 0);
  track.push(0xFF, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);

  const velOn = 96;
  const velOff = 64;

  for (const ev of monoEvents) {
    const midi = clampMidi(ev.midi) & 0x7F;
    const durTicks = Math.max(1, Math.round((ev.durBeats || 0.25) * ppq));

    writeVarLenTo(track, 0);
    track.push(0x90, midi, velOn);

    writeVarLenTo(track, durTicks);
    track.push(0x80, midi, velOff);
  }

  // End of track
  writeVarLenTo(track, 0);
  track.push(0xFF, 0x2F, 0x00);

  const header = [
    0x4D,0x54,0x68,0x64,
    0x00,0x00,0x00,0x06,
    0x00,0x00,       // format 0
    0x00,0x01,       // 1 track
    (ppq >> 8) & 0xFF, ppq & 0xFF
  ];

  const len = track.length;
  const trackHeader = [
    0x4D,0x54,0x72,0x6B,
    (len >> 24) & 0xFF,
    (len >> 16) & 0xFF,
    (len >> 8) & 0xFF,
    len & 0xFF
  ];

  return new Uint8Array([...header, ...trackHeader, ...track]);
}

function downloadMIDI(uint8, filename) {
  const blob = new Blob([uint8], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'export.mid';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
}
