/* The oscillator bank and the cover share this score and its gain envelopes. */
window.AftertoneSound = (() => {
  const duration = 12;
  const chords = [
    [50, 57, 61, 66], [43, 55, 59, 66],
    [47, 54, 57, 62], [45, 52, 57, 61],
  ];
  const harmonics = [1, .31, .16, .065];
  const notes = chords.flatMap((chord, bar) => chord.map((pitch, voice) => {
    const start = bar * 3 + voice * .17;
    return {
      frequency: 440 * 2 ** ((pitch - 69) / 12),
      gain: .052 - voice * .005,
      start, peak: start + .34 + voice * .16,
      end: Math.min(start + 3.75, duration),
    };
  }));

  function partialsAt(seconds) {
    const spectrum = [];
    for (const note of notes) {
      if (seconds <= note.start || seconds >= note.end) continue;
      const phase = seconds <= note.peak
        ? (seconds - note.start) / (note.peak - note.start)
        : (note.end - seconds) / (note.end - note.peak);
      for (const [index, gain] of harmonics.entries()) {
        spectrum.push({ frequency: note.frequency * (index + 1), gain: note.gain * gain * phase });
      }
    }
    return spectrum;
  }

  function start(onEnded) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const context = new Audio();
    const master = context.createGain();
    master.gain.value = .8;
    master.connect(context.destination);
    const zero = context.currentTime + .015;
    for (const note of notes) {
      harmonics.forEach((level, index) => {
        const oscillator = context.createOscillator();
        oscillator.frequency.value = note.frequency * (index + 1);
        const envelope = context.createGain();
        envelope.gain.setValueAtTime(0, zero + note.start);
        envelope.gain.linearRampToValueAtTime(note.gain * level, zero + note.peak);
        envelope.gain.linearRampToValueAtTime(0, zero + note.end);
        oscillator.connect(envelope).connect(master);
        oscillator.start(zero + note.start);
        oscillator.stop(zero + note.end);
      });
    }
    let finished = false;
    function stop() {
      if (finished) return;
      finished = true;
      const now = context.currentTime;
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + .045);
      window.setTimeout(() => context.close().catch(() => {}), 65);
      onEnded();
    }
    const end = context.createConstantSource();
    end.offset.value = 0;
    end.connect(master);
    end.onended = stop;
    end.start(zero);
    end.stop(zero + duration);
    if (context.state === "suspended") context.resume().catch(stop);
    return stop;
  }

  return { duration, partialsAt, start };
})();
