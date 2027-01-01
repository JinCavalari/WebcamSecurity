"use strict";

/* =========================================
   ESTADO
========================================= */

let availableCameras = [];
let selectedCameraId = "";

let mediaStream = null;
let mediaRecorder = null;

let lastMotionAt = 0;
let eventStartedAt = 0;

let eventRecorder = null;
let eventChunks = [];

let eventFinalizing = false;
let eventFinalizePromise = Promise.resolve();

let latestMotionDetected = false;

let monitoring = false;
let recording = false;
let motionTimer = null;

let previousFrame = null;

let saveQueue = Promise.resolve();
let dbPromise = null;

let deferredInstallPrompt = null;

const video = $("preview");

const canvas = document.createElement("canvas");
const canvasContext = canvas.getContext("2d", {
  willReadFrequently: true
});

canvas.width = 160;
canvas.height = 120;



const outputCanvas = document.createElement("canvas");
const outputContext = outputCanvas.getContext("2d");

let outputAnimationFrame = null;

function configureOutputCanvas() {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;

  if (!sourceWidth || !sourceHeight) {
    throw new Error("Não foi possível identificar a resolução da câmera.");
  }

  // Reduz a imagem proporcionalmente, sem esticar nem cortar.
  const scale = Math.min(
    1,
    OUTPUT_MAX_WIDTH / sourceWidth
  );

  outputCanvas.width = Math.round(sourceWidth * scale);
  outputCanvas.height = Math.round(sourceHeight * scale);

  console.log("Resolução original:", sourceWidth, "x", sourceHeight);
  console.log(
    "Resolução de gravação:",
    outputCanvas.width,
    "x",
    outputCanvas.height
  );
}

function drawTimestamp() {
  const now = new Date();

  const date = now.toLocaleDateString("pt-BR");
  const time = now.toLocaleTimeString("pt-BR", {
    hour12: false
  });

  const text = `${date} ${time}`;

  const fontSize = Math.max(
    16,
    Math.round(outputCanvas.width * 0.018)
  );

  outputContext.font = `bold ${fontSize}px Arial`;

  const textWidth = outputContext.measureText(text).width;

  const padding = Math.round(fontSize * 0.5);
  const boxHeight = fontSize + padding * 2;

  const x = padding;
  const y = outputCanvas.height - padding;

  outputContext.fillStyle = "rgba(0, 0, 0, 0.65)";

  outputContext.fillRect(
    5,
    outputCanvas.height - boxHeight - 5,
    textWidth + padding * 2,
    boxHeight
  );

  outputContext.fillStyle = "#ffffff";

  outputContext.fillText(
    text,
    x + padding,
    y - padding
  );
}

function drawOutputFrame() {
  // Agenda o próximo quadro antes de tentar desenhar.
  // Assim, uma falha temporária não interrompe a atualização.
  outputAnimationFrame =
    requestAnimationFrame(drawOutputFrame);

  if (
    !mediaStream ||
    video.readyState < 2 ||
    !video.videoWidth ||
    !video.videoHeight ||
    !outputCanvas.width ||
    !outputCanvas.height
  ) {
    return;
  }

  try {
    outputContext.drawImage(
      video,
      0,
      0,
      outputCanvas.width,
      outputCanvas.height
    );

    drawTimestamp();

  } catch (error) {
    console.warn("Falha ao atualizar quadro:", error);
  }
}

function createRecordingStream() {
  const videoStream = outputCanvas.captureStream(OUTPUT_FPS);

  const tracks = [
    ...videoStream.getVideoTracks(),
    ...mediaStream.getAudioTracks()
  ];

  return new MediaStream(tracks);
}