"use strict";

console.log("Webcam Security - v1.0.1");

/* =========================================
   CONFIGURAÇÕES
========================================= */


const CAMERA_IDEAL_WIDTH = 1280;
const CAMERA_IDEAL_HEIGHT = 720;

const OUTPUT_MAX_WIDTH = 854;
const OUTPUT_FPS = 10;

const MOTION_INTERVAL = 400;
const MOTION_THRESHOLD = 2.5;
const CHANGED_PIXEL_THRESHOLD = 18;
const CHANGED_PERCENTAGE_THRESHOLD = 0.8;

const INACTIVITY_SECONDS = 3;

const STORAGE_LIMIT_GB = 10;
const STORAGE_LIMIT_BYTES =
  STORAGE_LIMIT_GB * 1024 * 1024 * 1024;

const CHUNK_INTERVAL_MS = 1000;

const DB_NAME = "webcam-security-db";
const DB_VERSION = 1;

const $ = id => document.getElementById(id);
