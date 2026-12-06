const form = document.querySelector("#inks");
const poster = document.querySelector("#poster");
const statusLine = document.querySelector("#status");
const ctx = poster.getContext("2d");

// # £selectedInk.func id=gyeop.selected-ink feature=poster
function selectedInk() {
  const radio = form.querySelector("input:checked");
  const label = radio.labels[0];
  const swatch = getComputedStyle(label.querySelector(".sample"));
  return {
    slug: radio.value,
    name: label.textContent.trim(),
    first: swatch.getPropertyValue("--first").trim(),
    second: swatch.getPropertyValue("--second").trim(),
  };
}

// # £drawPlate.func id=gyeop.draw-plate feature=poster
function drawPlate(x, y, rotation, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.strokeStyle = color;
  ctx.lineWidth = 10;
  for (let ring = 0; ring < 17; ring++) {
    const scale = 1 - ring * 0.05;
    ctx.beginPath();
    for (let step = 0; step <= 360; step++) {
      const angle = step * Math.PI / 180;
      const radius = (348 + 67 * Math.cos(5 * angle)) * scale;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;
      if (step === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

// # £renderPoster.entry id=gyeop.render-poster feature=poster
function renderPoster() {
  const ink = selectedInk();
  ctx.fillStyle = "#fff8e7";
  ctx.fillRect(0, 0, poster.width, poster.height);
  ctx.fillStyle = "#25261e";
  ctx.textAlign = "left";
  ctx.font = "bold 31px Arial, sans-serif";
  ctx.fillText("GYEOP PRESS", 76, 102);
  ctx.textAlign = "right";
  ctx.font = "30px Georgia, serif";
  ctx.fillText("Duotone studies", 1124, 102);
  ctx.fillRect(76, 131, 1048, 3);

  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  drawPlate(533, 620, -0.22, ink.first);
  drawPlate(667, 620, 0.42, ink.second);
  ctx.restore();

  ctx.textAlign = "left";
  ctx.font = "bold 216px Arial, sans-serif";
  ctx.fillText("Overlap.", 66, 1282);
  ctx.fillRect(76, 1334, 1048, 3);
  ctx.font = "35px 'Malgun Gothic', sans-serif";
  ctx.fillText(ink.name, 76, 1416);
  ctx.textAlign = "right";
  ctx.font = "italic 36px Georgia, serif";
  ctx.fillText("Color in layers", 1124, 1416);
  poster.setAttribute("aria-label", ink.name + " 잉크로 인쇄한 겹꽃 포스터");
  statusLine.textContent = "";
}

// # £downloadPoster.entry id=gyeop.download-poster feature=poster
function downloadPoster() {
  const filename = "gyeop-" + selectedInk().slug + ".png";
  poster.toBlob(blob => {
    if (!blob) {
      statusLine.textContent = "PNG를 만들지 못했어요. 다시 시도해 주세요.";
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = filename;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    statusLine.textContent = filename + " 다운로드를 시작했어요.";
  }, "image/png");
}

form.addEventListener("change", renderPoster);
document.querySelector("#save").addEventListener("click", downloadPoster);
renderPoster();
