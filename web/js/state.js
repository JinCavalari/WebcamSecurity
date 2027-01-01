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
