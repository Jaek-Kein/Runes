/* Time recedes across the page. Each ridge is one slice of the score's
   log-frequency spectrum. The narrow lines follow individual partials. */
(() => {
  const canvas = document.querySelector("#spectrum");
  const context = canvas.getContext("2d");
  const width = 840, height = 600, segments = 225, slices = 165;
  const frequency = x => 55 * 2 ** (x * 5.2);

  function paint() {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(bounds.width * scale));
    canvas.height = Math.max(1, Math.round(bounds.height * scale));
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    const paper = context.createLinearGradient(0, 0, width, height);
    paper.addColorStop(0, "#edb87c");
    paper.addColorStop(.44, "#de9761");
    paper.addColorStop(1, "#ae623e");
    context.fillStyle = paper;
    context.fillRect(0, 0, width, height);
    context.save();
    context.beginPath();
    context.rect(0, 65, width, height - 132);
    context.clip();

    // Overlay a print-like coordinate grid behind the measured field.
    context.strokeStyle = "rgba(74,42,24,.15)";
    context.lineWidth = .75;
    context.setLineDash([1, 6]);
    context.beginPath();
    for (let x = 38; x < width; x += 32) { context.moveTo(x, 62); context.lineTo(x, height - 66); }
    for (let y = 74; y < height - 67; y += 32) { context.moveTo(22, y); context.lineTo(width - 22, y); }
    context.stroke();
    context.setLineDash([]);

    // Draw rear slices first so the filled leading edge occludes hidden lines.
    for (let row = 0; row < slices; row++) {
      const z = row / (slices - 1);
      const bins = AftertoneSound.partialsAt((.009 + z * .983) * AftertoneSound.duration)
        .map(partial => ({ position: Math.log2(partial.frequency / frequency(0)) / 5.2, gain: partial.gain }));
      const ridge = new Path2D();
      let first, last;
      const depth = 194 + z * 270;
      for (let index = 0; index <= segments; index++) {
        const u = index / segments;
        const x = 96 + 635 * u + (1 - z) * 78 - z * 65;
        let energy = 0;
        for (const bin of bins) {
          const distance = (u - bin.position) / .046;
          if (Math.abs(distance) < 4) energy += bin.gain * Math.exp(-distance * distance / 2);
        }
        const rise = 181 * (1 - Math.exp(-energy * 18));
        const y = depth + (u - .5) * 94 - rise;
        if (index === 0) { ridge.moveTo(x, y); first = x; }
        else ridge.lineTo(x, y);
        last = x;
      }
      const fill = new Path2D(ridge);
      fill.lineTo(last, depth + 47);
      fill.lineTo(first, depth - 47);
      fill.closePath();
      context.fillStyle = "#332a21";
      context.fill(fill);
      context.strokeStyle = row % 5 === 0 ? "#fff2cd" : "#eac490";
      context.lineWidth = row % 5 === 0 ? 1.32 : .85;
      context.stroke(ridge);
    }
    context.restore();
    // A seeded grain remains fixed between renders and across device sizes.
    let seed = 70523;
    const random = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
    context.fillStyle = "rgba(62,36,21,.20)";
    for (let i = 0; i < 16500; i++) context.fillRect(random() * width, random() * height, .9, .7);
  }
  new ResizeObserver(paint).observe(canvas);
})();
