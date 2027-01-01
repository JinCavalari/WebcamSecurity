"use strict";

/* =========================================
   ESTADO
========================================= */

let availableCameras = [];
let selectedCameraId = "";

let mediaStream = null;
let previewStream = null;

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

/* =========================================
   ELEMENTOS DE VÍDEO
========================================= */

// Vídeo visível na interface: recebe o canvas de saída.
const video = $("preview");

// Vídeo interno: recebe diretamente a câmera.
const cameraVideo = document.createElement("video");

cameraVideo.autoplay = true;
cameraVideo.muted = true;
cameraVideo.playsInline = true;

// Canvas pequeno para análise de movimento.
const canvas = document.createElement("canvas");
const canvasContext = canvas.getContext("2d", {
   willReadFrequently: true
});

canvas.width = 160;
canvas.height = 120;

// Canvas utilizado tanto no preview quanto na gravação.
const outputCanvas = document.createElement("canvas");
const outputContext = outputCanvas.getContext("2d");

let outputAnimationFrame = null;