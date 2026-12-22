// @ts-nocheck
/*
 * Copied verbatim from our fork of fretfall/player, schardosin/player, branch
 * feat/drums at ebe155e (v0.5.0 plus drum parts), src/player.js
 * (https://github.com/schardosin/player/blob/ebe155e/src/player.js):
 * `partStaff`, `drumStaff`/`partOf`/`drumMidi`,
 * `GP`/`words`/`curve`/`HARMONICS`/`ACCENTS`/`ORNAMENTS`/`OTTAVAS`/`KEYS`/`jump`, `songFromScore`.
 * MIT License, Copyright (c) 2026 Angelo Dini — see LICENSE.fretfall in this folder.
 *
 * Changes: alphaTab comes from weblooper's own @coderline/alphatab import (not a
 * global), `songFromScore` is exported, and the player's module-level `builtCache`
 * is dropped. `prepareScore` / `buildArrangement` below are weblooper's.
 */
import * as alphaTab from '@coderline/alphatab'
import { tempoMap, tickToMs, markRepeats, annotate, markArpeggios, drumPiece, drumLanes, gp7Drum } from '@fretfall/player/music.js'
import { suggestPositions } from '@fretfall/player/fingering.js'

// ---- copied from fretfall src/player.js (schardosin/player feat/drums, ebe155e) ----
const partStaff = (track) =>
    track.staves.find((s) => s.isStringed && !s.isPercussion);
// A drum track has no strings: its part is read from its percussion staff, a lane for each drum it plays (see songFromScore)
const drumStaff = (track) => track.staves.find((s) => s.isPercussion);
const partOf = (track) => partStaff(track) ?? drumStaff(track);
// The General MIDI drum note a percussion note plays: the track's own articulation for it (Guitar Pro 6 and on, alphaTex),
// else Guitar Pro 7's numbering, which the note keeps when the track lists none, else the fret, where Guitar Pro 3 to 5
// keep it
function drumMidi(nt, track) {
    const own = track.percussionArticulations?.[nt.percussionArticulation]?.outputMidiNumber;
    if (own > 0) return own;
    if (nt.percussionArticulation >= 0) return gp7Drum(nt.percussionArticulation);
    return nt.fret > 0 ? nt.fret : nt.realValue;
}

// alphaTab score → the song model the highway draws, as a page's formats hand it over too (see fretfall.addFormat):
// seconds, string 0 = lowest, with Guitar Pro's notation named the way the highway draws it
const GP = alphaTab.model;
const words = (name = "") =>
    name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase(); // "AmiTriplet" → "ami triplet"
const curve = (points) =>
    points?.length
        ? points.map((p) => [p.offset / 60, p.value / 4])
        : null; // [share of the note, steps]
const HARMONICS = [
    null,
    "natural",
    "artificial",
    "pinch",
    "tap",
    "semi",
    "feedback",
];
const ACCENTS = [null, "accent", "heavy", "tenuto"];
const ORNAMENTS = [
    null,
    "inverted turn",
    "turn",
    "upper mordent",
    "lower mordent",
];
const OTTAVAS = ["15ma", "8va", null, "8vb", "15mb"];
const KEYS = {
    major: [
        "C♭",
        "G♭",
        "D♭",
        "A♭",
        "E♭",
        "B♭",
        "F",
        "C",
        "G",
        "D",
        "A",
        "E",
        "B",
        "F♯",
        "C♯",
    ],
    minor: [
        "A♭",
        "E♭",
        "B♭",
        "F",
        "C",
        "G",
        "D",
        "A",
        "E",
        "B",
        "F♯",
        "C♯",
        "G♯",
        "D♯",
        "A♯",
    ],
};
const jump = (direction) =>
    GP.Direction[direction]
        .replace(/^(Target|Jump)/, "")
        .replace("DaCapo", "D.C.")
        .replace("DalSegnoSegno", "D.S.S.")
        .replace("DalSegno", "D.S.")
        .replace(/^DaDoubleCoda$/, "To double coda")
        .replace(/^DaCoda$/, "To coda")
        .replace("SegnoSegno", "Segno segno")
        .replace("DoubleCoda", "Double coda")
        .replace(/Al(.*)$/, " al $1")
        .replace(" al Double", " al double");

export function songFromScore(score, cache) {
    const tempo = tempoMap(
        cache.masterBars.flatMap((mb) => mb.tempoChanges),
        score.tempo,
    );
    const sec = (tick) => tickToMs(tempo, tick) / 1000;
    const arrangements = score.tracks
        .filter(partOf)
        .map((track) => {
            const staff = partOf(track),
                drums = !partStaff(track), // a drum part: a lane for each piece of the kit it plays, see below
                pieces = new Set(),
                notes = [],
                chords = [],
                anchors = [],
                phrases = [],
                beats = [],
                sections = [],
                handShapes = [],
                lastOnString = {};
            const markers = [],
                hairpins = [],
                rhythm = [],
                meters = [],
                keys = [],
                capos = staff.capo && !drums ? [{ time: 0, fret: staff.capo }] : [], // the file's own capo is simply one from the start
                passes = {};
            let meter = "4/4",
                key = "0:0",
                bpm = score.tempo,
                feel = 0,
                ottava = null,
                swell = null;
            for (const mb of cache.masterBars) {
                const master = mb.masterBar,
                    bar = staff.bars[master.index],
                    start = sec(mb.start),
                    end = sec(mb.end),
                    perBeat =
                        (mb.end - mb.start) /
                        master.timeSignatureNumerator;
                for (
                    let i = 0;
                    i < master.timeSignatureNumerator;
                    i++
                )
                    beats.push({
                        time: sec(mb.start + i * perBeat),
                        measure: i ? -1 : master.index + 1, // counted from 1
                    });
                if (master.section)
                    sections.push({
                        time: start,
                        name: master.section.text,
                    });

                // What the bar line says: meter, key, tempo, feel, repeats, endings, jumps
                const mark = (text, time = start) =>
                    markers.push({ time, text });
                const pass = (passes[master.index] =
                    (passes[master.index] ?? 0) + 1);
                const barMeter = `${master.timeSignatureNumerator}/${master.timeSignatureDenominator}`;
                if (barMeter !== meter) mark((meter = barMeter));
                if (meters.at(-1)?.text !== barMeter)
                    meters.push({ time: start, text: barMeter }); // the tab staff's own head, the first bar's included
                const barKey = `${bar.keySignature}:${bar.keySignatureType}`,
                    mode = bar.keySignatureType ? "minor" : "major";
                if (keys.at(-1)?.fifths !== bar.keySignature) keys.push({ time: start, fifths: bar.keySignature }); // the staff's signature
                if (barKey !== key) {
                    mark(
                        `${KEYS[mode][bar.keySignature + 7]} ${mode}`,
                    );
                    key = barKey;
                }
                for (const change of mb.tempoChanges) {
                    // every bar repeats its tempo: mark only a change
                    if (
                        Math.round(change.tempo) === Math.round(bpm)
                    )
                        continue;
                    bpm = change.tempo;
                    mark(
                        `♩ = ${Math.round(bpm)}`,
                        sec(change.tick),
                    );
                }
                if (master.tripletFeel !== feel) {
                    mark(
                        master.tripletFeel
                            ? `${words(GP.TripletFeel[master.tripletFeel])} feel`
                            : "straight",
                    );
                    feel = master.tripletFeel;
                }
                if (master.isRepeatStart)
                    mark(`repeat · pass ${pass}`);
                if (master.repeatCount > 0)
                    mark(`repeat ×${master.repeatCount}`, end);
                if (master.alternateEndings)
                    mark(
                        `ending ${[0, 1, 2, 3, 4, 5, 6, 7]
                            .filter(
                                (i) =>
                                    master.alternateEndings &
                                    (1 << i),
                            )
                            .map((i) => i + 1)
                            .join(", ")}`,
                    );
                for (const direction of master.directions ?? [])
                    mark(jump(direction));
                if (master.isFreeTime) mark("free time");

                const inBar = [];
                bar.voices.forEach((voice, v) => {
                    for (const beat of voice.beats) {
                        const t0 = sec(
                                mb.start + beat.playbackStart,
                            ),
                            t1 = sec(
                                mb.start +
                                    beat.playbackStart +
                                    beat.playbackDuration,
                            );
                        if (!v) {
                            // beat-wide marks from the first voice only: free text, ottava, crescendo hairpins, and the
                            // rhythm the tab view writes over the staff: the beat's written value, its dots, whether it
                            // is a rest. ponytail: the first voice's rhythm alone, as one lane can only carry one
                            if (
                                beat.graceType ===
                                GP.GraceType.None
                            )
                                rhythm.push({
                                    time: t0,
                                    value: beat.duration, // 1 whole, 2 half, 4 quarter, 8 eighth, and on down
                                    dots: beat.dots,
                                    rest: beat.isRest,
                                    tuplet: beat.hasTuplet
                                        ? beat.tupletNumerator
                                        : 0,
                                });
                            if (beat.text) {
                                mark(beat.text, t0);
                                const capo =
                                    /^\s*capo\s*(\d+|off)\s*$/i.exec(
                                        beat.text,
                                    ); // as a tab writes it over the staff
                                if (capo && !drums)
                                    capos.push({
                                        time: t0,
                                        fret: /off/i.test(capo[1])
                                            ? 0
                                            : +capo[1],
                                    });
                            }
                            if (OTTAVAS[beat.ottava] !== ottava) {
                                ottava = OTTAVAS[beat.ottava];
                                mark(ottava ?? "loco", t0);
                            }
                            const kind = [null, "cresc", "dim"][
                                beat.crescendo
                            ];
                            if (swell && swell.kind !== kind)
                                swell = null;
                            if (kind && !swell)
                                hairpins.push(
                                    (swell = {
                                        time: t0,
                                        endTime: t1,
                                        kind,
                                    }),
                                );
                            if (swell) swell.endTime = t1;
                        }
                        let chord = null;
                        if (beat.notes.length > 1 && !drums) {
                            // the same chord back to back is one held shape; its repeats show as outlines
                            const frets = Array(
                                    staff.tuning.length,
                                ).fill(-1),
                                fingers = [...frets];
                            for (const x of beat.notes)
                                [
                                    frets[x.string - 1],
                                    fingers[x.string - 1],
                                ] = [
                                    x.fret,
                                    Math.max(-1, x.leftHandFinger),
                                ];
                            const held = handShapes.at(-1),
                                repeat =
                                    !!held &&
                                    held.frets.join() ===
                                        frets.join() &&
                                    Math.abs(held.endTime - t0) <
                                        0.01;
                            const barred = beat.barreShape
                                ? beat.notes
                                      .filter(
                                          (x) =>
                                              x.fret ===
                                              beat.barreFret,
                                      )
                                      .map((x) => x.string - 1)
                                : [];
                            chord =
                                chords.push({
                                    time: t0,
                                    name: beat.chord?.name ?? "",
                                    notes: [],
                                    frets,
                                    fingers,
                                    highDensity: repeat,
                                    palmMute: beat.notes.every(
                                        (x) => x.isPalmMute,
                                    ),
                                    fretHandMute: beat.notes.every(
                                        (x) => x.isDead,
                                    ),
                                    accent: ACCENTS[
                                        Math.max(
                                            ...beat.notes.map(
                                                (x) =>
                                                    x.accentuated ===
                                                    GP
                                                        .AccentuationType
                                                        .Tenuto
                                                        ? 0
                                                        : x.accentuated,
                                            ),
                                        )
                                    ], // pressed harder: accented or heavy
                                    strum:
                                        [
                                            null,
                                            "up",
                                            "down",
                                            null,
                                            null,
                                        ][beat.brushType] ??
                                        [null, "up", "down"][
                                            beat.pickStroke
                                        ] ??
                                        null,
                                    roll:
                                        [
                                            null,
                                            null,
                                            null,
                                            "up",
                                            "down",
                                        ][beat.brushType] ?? null,
                                    barre: barred.length
                                        ? {
                                              fret: beat.barreFret,
                                              from: Math.min(
                                                  ...barred,
                                              ),
                                              to: Math.max(
                                                  ...barred,
                                              ),
                                              half:
                                                  beat.barreShape ===
                                                  GP.BarreShape
                                                      .Half,
                                          }
                                        : undefined,
                                }) - 1;
                            if (repeat) held.endTime = t1;
                            else
                                handShapes.push({
                                    startTime: t0,
                                    endTime: t1,
                                    name: chords[chord].name,
                                    frets,
                                    fingers,
                                });
                        }
                        for (const nt of beat.notes) {
                            if (drums) {
                                // A hit: where it falls and how hard. It is played, not held; its lane is set once the
                                // part's kit is known
                                if (nt.isTieDestination || nt.isDead) continue;
                                const piece = drumPiece(drumMidi(nt, track));
                                pieces.add(piece);
                                const hit = { time: t0, sustain: 0, string: 0, fret: 0, chord: null, piece, ghost: nt.isGhost, accent: ACCENTS[nt.accentuated] ?? null };
                                notes.push(hit);
                                inBar.push(hit);
                                continue;
                            }
                            const tied =
                                nt.isTieDestination &&
                                lastOnString[nt.string];
                            if (tied) {
                                tied.sustain = t1 - tied.time;
                                continue;
                            }
                            const origin = nt.hammerPullOrigin,
                                harmonic =
                                    HARMONICS[nt.harmonicType];
                            const note = {
                                time: t0,
                                sustain:
                                    nt.slideTarget ||
                                    nt.hasBend ||
                                    t1 - t0 >= 0.4
                                        ? t1 - t0
                                        : 0,
                                string: nt.string - 1,
                                fret: nt.fret,
                                chord,
                                hammerOn:
                                    !!origin &&
                                    nt.fret > origin.fret,
                                pullOff:
                                    !!origin &&
                                    nt.fret < origin.fret,
                                slideTo:
                                    nt.slideTarget &&
                                    (nt.fret || nt.slideTarget.fret) // from an open string to another is no slide
                                        ? nt.slideTarget.fret
                                        : null,
                                slideUnpitchTo: null,
                                slideIn:
                                    [null, "below", "above"][
                                        nt.slideInType
                                    ] ?? null,
                                slideOut:
                                    [
                                        null,
                                        null,
                                        null,
                                        "up",
                                        "down",
                                        "down",
                                        "up",
                                    ][nt.slideOutType] ?? null,
                                bend: nt.hasBend
                                    ? (nt.maxBendPoint?.value ??
                                          0) / 4
                                    : 0,
                                bendCurve: nt.hasBend
                                    ? curve(nt.bendPoints)
                                    : null,
                                whammy: curve(beat.whammyBarPoints),
                                harmonic:
                                    !!harmonic &&
                                    harmonic !== "pinch",
                                harmonicPinch: harmonic === "pinch",
                                harmonicType: harmonic,
                                palmMute: nt.isPalmMute,
                                mute: nt.isDead || beat.deadSlapped,
                                ghost: nt.isGhost,
                                staccato: nt.isStaccato,
                                letRing: nt.isLetRing,
                                accent:
                                    ACCENTS[nt.accentuated] ?? null,
                                dynamic: words(
                                    GP.DynamicValue[nt.dynamics],
                                ),
                                vibrato:
                                    nt.vibrato > 0 ||
                                    beat.vibrato > 0,
                                vibratoWide:
                                    nt.vibrato ===
                                        GP.VibratoType.Wide ||
                                    beat.vibrato ===
                                        GP.VibratoType.Wide,
                                trill:
                                    nt.trillValue >= 0
                                        ? nt.trillValue
                                        : null,
                                ornament:
                                    ORNAMENTS[nt.ornament] ?? null,
                                grace:
                                    beat.graceType !==
                                    GP.GraceType.None,
                                tremolo: beat.isTremolo,
                                tap: beat.tap,
                                tapLeft: nt.isLeftHandTapped,
                                slap: beat.slap,
                                pop: beat.pop,
                                golpe:
                                    [null, "thumb", "finger"][
                                        beat.golpe
                                    ] ?? null,
                                rasgueado: beat.rasgueado
                                    ? words(
                                          GP.Rasgueado[
                                              beat.rasgueado
                                          ],
                                      )
                                    : null,
                                fade:
                                    [
                                        null,
                                        "fade in",
                                        "fade out",
                                        "swell",
                                    ][beat.fade] ?? null,
                                wah:
                                    [null, "open", "closed"][
                                        beat.wahPedal
                                    ] ?? null,
                                fermata: !!beat.fermata,
                                pick:
                                    beat.notes.length > 1
                                        ? null
                                        : ([null, "up", "down"][
                                              beat.pickStroke
                                          ] ?? null),
                                showString: nt.showStringNumber,
                                finger:
                                    nt.leftHandFinger >= 0
                                        ? nt.leftHandFinger
                                        : null,
                                rightFinger:
                                    "pimac"[nt.rightHandFinger] ??
                                    null,
                            };
                            notes.push(
                                (lastOnString[nt.string] = note),
                            );
                            inBar.push(note);
                        }
                    }
                });
                phrases.push({
                    time: start,
                    endTime: end,
                    name: "",
                    maxDifficulty: inBar.length,
                });
            }
            const lanes = drums ? drumLanes(pieces) : null,
                kick = pieces.has("kick");
            if (drums)
                for (const x of notes) {
                    // the kick plays across the whole kit: the lane after the last
                    x.kick = x.piece === "kick";
                    x.string = x.kick ? lanes.length : lanes.findIndex((l) => l.piece === x.piece);
                    x.fret = x.kick ? 0 : x.string + 1;
                }
            notes.sort(
                (a, b) => a.time - b.time || a.string - b.string,
            );
            notes.forEach(
                (x, i) =>
                    x.chord !== null &&
                    chords[x.chord].notes.push(i),
            );
            if (staff.capo && !drums) {
                // Guitar Pro counts a capo'd chart's frets from the capo. Everything here is where the finger goes on the
                // board instead, so lift them onto it before the hand positions are worked out from them
                const up = (fret) =>
                    fret > 0 ? fret + staff.capo : fret; // an open string stays open: the capo is fretting it
                for (const x of notes) {
                    x.fret = up(x.fret);
                    if (x.slideTo !== null) x.slideTo = up(x.slideTo);
                    if (x.slideUnpitchTo !== null)
                        x.slideUnpitchTo = up(x.slideUnpitchTo);
                    if (typeof x.trill === "number")
                        x.trill = up(x.trill);
                }
                for (const c of chords) {
                    c.frets = c.frets.map(up);
                    if (c.barre) c.barre.fret = up(c.barre.fret);
                }
                for (const h of handShapes) h.frets = h.frets.map(up);
            }
            const name = (
                track.name || `Track ${track.index + 1}`
            ).replace(/\s+-\s+.*$/, ""); // "Farin Gitarre - Electric Guitar (clean)" → "Farin Gitarre"
            if (drums) {
                // the kit never moves: the hand is everywhere at once, so one position frames it all the song long
                const end = Math.max(notes.at(-1)?.time ?? 0, beats.at(-1)?.time ?? 0) + 1;
                anchors.push({ time: 0, endTime: end, fret: 1, width: Math.max(1, lanes.length) });
                return {
                    name,
                    program: track.playbackInfo.program,
                    drums: true,
                    lanes,
                    kick,
                    strings: lanes.length + (kick ? 1 : 0),
                    open: [],
                    notes,
                    chords,
                    anchors,
                    phrases,
                    sections,
                    beats,
                    handShapes,
                    markers,
                    hairpins,
                    rhythm,
                    meters,
                    keys,
                    capos,
                    track,
                };
            }
            const suggested = suggestPositions(notes); // Guitar Pro files rarely say where the hand goes or which finger presses
            anchors.push(...suggested.anchors);
            for (const x of notes)
                x.finger ??= suggested.fingers.get(x) ?? null;
            for (const c of chords)
                for (const j of c.notes)
                    if (
                        c.fingers[notes[j].string] < 0 &&
                        notes[j].finger !== null
                    )
                        c.fingers[notes[j].string] =
                            notes[j].finger;
            return {
                name,
                program: track.playbackInfo.program,
                strings: staff.tuning.length,
                open: [...staff.tuning].reverse(),
                notes,
                chords,
                anchors,
                phrases,
                sections,
                beats,
                handShapes,
                markers,
                hairpins,
                rhythm,
                meters,
                keys,
                capos,
                track,
            };
        });
    // Lyrics from the first staff that has any, a syllable a beat: usually a vocal line, which gets no part of its
    // own. They read like this: "-" joins a syllable to the next, a "+" at its end ends the line.
    const lyrics = [];
    for (const staff of score.tracks.flatMap((track) => [
        ...track.staves,
        ...(track.unplayed ?? []), // a tab's notation staff, which is where MuseScore writes the words
    ])) {
        for (const mb of cache.masterBars)
            for (const beat of staff.bars[
                mb.masterBar.index
            ].voices.flatMap((voice) => voice.beats)) {
                if (!beat.lyrics?.[0]) continue;
                const time = sec(mb.start + beat.playbackStart);
                lyrics.push({
                    time,
                    length:
                        sec(
                            mb.start +
                                beat.playbackStart +
                                beat.playbackDuration,
                        ) - time,
                    text: beat.lyrics[0],
                });
            }
        if (lyrics.length) break;
    }
    lyrics.sort((a, b) => a.time - b.time); // sung in more voices than one: in the order they're heard
    for (const a of arrangements) a.lyrics = lyrics; // the notation page writes them under its systems
    return {
        title: score.title,
        artist: score.artist,
        bpm: score.tempo,
        length: sec(cache.masterBars.at(-1)?.end ?? 0),
        arrangements,
        lyrics,
        tempo,
    };
}

// ---- end of copied code ----

/**
 * fretfall's player moves a tab track's non-stringed staves (the notation copy)
 * to `track.unplayed` on load, where songFromScore looks for lyrics. Do the same
 * without touching `track.staves`, so weblooper's alphaTab score is unchanged.
 */
export function prepareScore(score) {
  for (const track of score.tracks) {
    if (!partStaff(track)) continue
    track.unplayed = track.staves.filter((s) => !s.isStringed)
  }
  return score
}

/**
 * The highway model ("arrangement") for one track, prepared the way fretfall's
 * setSong does. `lookup` is buildTickLookup(score) from ../score-extract (same
 * shape as alphaTab's api.tickCache). A drum track gets a drum arrangement
 * (`drums: true`, a lane per piece it plays). Null when the track has neither a
 * stringed nor a percussion staff, or the model can't be built.
 */
export function buildArrangement(score, lookup, trackIndex) {
  try {
    prepareScore(score)
    const song = songFromScore(score, lookup)
    const arrangement = song.arrangements.find((a) => a.track.index === trackIndex)
    if (!arrangement) return null
    if (!arrangement.drums) {
      // as fretfall's setSong: hits have no chords to repeat, no strings to tie or hold down
      markRepeats(arrangement.notes, arrangement.chords)
      annotate(arrangement.notes, arrangement.chords)
      markArpeggios(arrangement.notes, arrangement.handShapes ?? [])
    }
    return { arrangement, song: { length: song.length, bpm: song.bpm } }
  } catch (err) {
    console.warn('[tabs] fretfall model failed', err)
    return null
  }
}
