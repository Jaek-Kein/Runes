const previewButton = document.querySelector("#preview-button");
const previewLabel = document.querySelector("#preview-label");
const nowPlaying = document.querySelector("#now-playing");
const audioError = document.querySelector("#audio-error");
const idleLabel = previewLabel.textContent;
let stopSound;

// # £startPreview.entry id=preview.start feature=preview
function startPreview() {
  if (stopSound) {
    stopSound();
    return;
  }
  audioError.textContent = "";
  try {
    stopSound = playTone();
    previewButton.setAttribute("aria-pressed", "true");
    previewLabel.textContent = previewButton.dataset.stopLabel;
    showTrack();
  } catch {
    audioError.textContent = audioError.dataset.message;
  }
}

// # £playTone.func id=preview.play feature=preview
function playTone() {
  return AftertoneSound.start(() => {
    stopSound = undefined;
    previewButton.setAttribute("aria-pressed", "false");
    previewLabel.textContent = idleLabel;
    nowPlaying.hidden = true;
  });
}

// # £showTrack.func id=preview.show-track feature=preview
function showTrack() {
  document.querySelector("#track-title").textContent = nowPlaying.dataset.track;
  nowPlaying.hidden = false;
}

previewButton.addEventListener("click", startPreview);
