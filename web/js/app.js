
"use strict";

/* =========================================
   CONFIGURAÇÕES
========================================= */

const CAMERA_IDEAL_WIDTH = 1920;
const CAMERA_IDEAL_HEIGHT = 1440;

const OUTPUT_MAX_WIDTH = 1280;
const OUTPUT_FPS = 15;

const MOTION_INTERVAL = 250;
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



/* =========================================
   INTERFACE
========================================= */

function setStatus(id, message) {
  const element = $(id);

  if (element) {
    element.textContent = message;
  }
}

function updateButtons() {
  $("startButton").disabled = monitoring;
  $("stopButton").disabled = !monitoring;
}

function setMonitoringBadge(active) {
  const badge = $("monitorBadge");

  badge.textContent = active ? "Monitorando" : "Desligado";
  badge.classList.toggle("active", active);
}

function setMotionIndicator(active) {
  $("motionIndicator").classList.toggle("show", active);
}

function setRecordingStatus(active) {
  setStatus(
    "recordingStatus",
    active ? "Gravando evento..." : "Aguardando movimento"
  );
}

/* =========================================
   BANCO DE DADOS INDEXEDDB
========================================= */

function openDatabase() {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = event => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains("recordings")) {
        const store = db.createObjectStore("recordings", {
          keyPath: "id",
          autoIncrement: true
        });

        store.createIndex("createdAt", "createdAt", {
          unique: false
        });
      }

      if (!db.objectStoreNames.contains("videoBlobs")) {
        db.createObjectStore("videoBlobs", {
          keyPath: "id"
        });
      }
    };

    request.onsuccess = () => {
      const db = request.result;

      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };

      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };

    request.onblocked = () => {
      console.warn("A abertura do banco foi bloqueada.");
    };
  });

  return dbPromise;
}

function getAllMetadata() {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        "recordings",
        "readonly"
      );

      const request = transaction
        .objectStore("recordings")
        .getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  });
}

function getStoredBlob(id) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        "videoBlobs",
        "readonly"
      );

      const request = transaction
        .objectStore("videoBlobs")
        .get(id);

      request.onsuccess = () => {
        resolve(request.result ? request.result.blob : null);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  });
}

function deleteStoredRecording(id) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        ["recordings", "videoBlobs"],
        "readwrite"
      );

      transaction.objectStore("recordings").delete(id);
      transaction.objectStore("videoBlobs").delete(id);

      transaction.oncomplete = () => resolve();

      transaction.onerror = () => {
        reject(transaction.error);
      };

      transaction.onabort = () => {
        reject(transaction.error || new Error("Exclusão cancelada."));
      };
    });
  });
}

function insertRecording(metadata, blob) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        ["recordings", "videoBlobs"],
        "readwrite"
      );

      const metadataStore = transaction.objectStore("recordings");
      const blobStore = transaction.objectStore("videoBlobs");

      const request = metadataStore.add(metadata);

      request.onsuccess = () => {
        const id = request.result;

        blobStore.add({
          id,
          blob
        });
      };

      transaction.oncomplete = () => {
        resolve();
      };

      transaction.onerror = () => {
        reject(transaction.error);
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
          new Error("Não foi possível salvar a gravação.")
        );
      };
    });
  });
}

/* =========================================
   ARMAZENAMENTO CIRCULAR
========================================= */

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 MB";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );

  const value = bytes / Math.pow(1024, index);

  return value.toFixed(index >= 2 ? 2 : 0) +
    " " + units[index];
}

async function getStoredUsage() {
  const recordings = await getAllMetadata();

  return recordings.reduce(
    (total, item) => total + (item.size || 0),
    0
  );
}

async function makeStorageRoom(incomingBytes) {
  if (incomingBytes > STORAGE_LIMIT_BYTES) {
    throw new Error(
      "Esta gravação sozinha ultrapassa o limite de 10 GB."
    );
  }

  let recordings = await getAllMetadata();

  recordings.sort(
    (a, b) => a.createdAt - b.createdAt
  );

  let usedBytes = recordings.reduce(
    (total, item) => total + (item.size || 0),
    0
  );

  while (
    usedBytes + incomingBytes > STORAGE_LIMIT_BYTES &&
    recordings.length > 0
  ) {
    const oldest = recordings.shift();

    await deleteStoredRecording(oldest.id);

    usedBytes -= oldest.size || 0;

    setStatus(
      "storageStatus",
      "Liberando espaço: removendo gravação antiga..."
    );
  }

  if (usedBytes + incomingBytes > STORAGE_LIMIT_BYTES) {
    throw new Error(
      "Não foi possível liberar espaço suficiente."
    );
  }
}

async function requestPersistentStorage() {
  if (!navigator.storage) {
    setStatus(
      "persistenceStatus",
      "Seu navegador não informa o estado do armazenamento persistente."
    );

    return false;
  }

  try {
    if (navigator.storage.persist) {
      const alreadyPersistent =
        await navigator.storage.persisted();

      const persistent = alreadyPersistent ||
        await navigator.storage.persist();

      setStatus(
        "persistenceStatus",
        persistent
          ? "Armazenamento persistente concedido pelo navegador."
          : "O navegador não concedeu armazenamento persistente. Os dados ainda podem ser removidos pelo sistema."
      );

      return persistent;
    }
  } catch (error) {
    console.warn("Não foi possível solicitar persistência:", error);
  }

  setStatus(
    "persistenceStatus",
    "Não foi possível confirmar a persistência do armazenamento."
  );

  return false;
}

async function updateStorageDisplay() {
  try {
    const usedBytes = await getStoredUsage();

    const percentage = Math.min(
      100,
      (usedBytes / STORAGE_LIMIT_BYTES) * 100
    );

    $("storageUsed").textContent =
      formatBytes(usedBytes) + " utilizados";

    $("storagePercent").textContent =
      percentage.toFixed(1) + "%";

    $("storageBarFill").style.width =
      percentage + "%";

    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();

      const quota = estimate.quota || 0;

      if (quota > 0 && quota < STORAGE_LIMIT_BYTES) {
        setStatus(
          "storageStatus",
          "O navegador informa uma cota de " +
          formatBytes(quota) +
          ". O limite de 10 GB depende do espaço e da cota efetivamente disponibilizados pelo Android."
        );
      } else {
        setStatus(
          "storageStatus",
          "Armazenamento local: " +
          formatBytes(usedBytes) +
          " de 10 GB utilizados."
        );
      }
    } else {
      setStatus(
        "storageStatus",
        "Armazenamento local: " +
        formatBytes(usedBytes) +
        " de 10 GB utilizados."
      );
    }
  } catch (error) {
    console.error(error);

    setStatus(
      "storageStatus",
      "Erro ao consultar armazenamento: " + error.message
    );
  }
}

/* =========================================
   SALVAMENTO DE GRAVAÇÕES
========================================= */

function getSupportedMimeType() {
  const types = [
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];

  for (const type of types) {
    if (
      window.MediaRecorder &&
      MediaRecorder.isTypeSupported(type)
    ) {
      return type;
    }
  }

  return "";
}

function createFileName(createdAt, mimeType) {
  const date = new Date(createdAt);

  const timestamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
    "_",
    String(date.getHours()).padStart(2, "0"),
    "-",
    String(date.getMinutes()).padStart(2, "0"),
    "-",
    String(date.getSeconds()).padStart(2, "0")
  ].join("");

  const extension = mimeType.includes("mp4")
    ? "mp4"
    : "webm";

  return "evento-" + timestamp + "." + extension;
}

function queueRecordingSave(blob, durationSeconds, createdAt) {
  saveQueue = saveQueue
    .then(() => saveRecording(blob, durationSeconds, createdAt))
    .catch(error => {
      console.error("Erro ao salvar gravação:", error);

      setStatus(
        "recordingStatus",
        "Erro ao salvar: " + error.message
      );
    });

  return saveQueue;
}

async function saveRecording(blob, durationSeconds, createdAt) {
  if (!blob || blob.size === 0) {
    return;
  }

  if (blob.size > STORAGE_LIMIT_BYTES) {
    throw new Error("O vídeo ultrapassou o limite de armazenamento.");
  }

  setStatus(
    "recordingStatus",
    "Preparando gravação para salvar..."
  );

  try {
    await makeStorageRoom(blob.size);

    const metadata = {
      name: createFileName(createdAt, blob.type),
      createdAt,
      duration: Math.max(0, Math.round(durationSeconds)),
      size: blob.size,
      type: blob.type
    };
      await insertRecording(metadata, blob);
      
      setStatus(
        "recordingStatus",
        "Evento salvo localmente: " + metadata.name
      );
   
      await refreshRecordings();
  } catch (error) {
    if (
      error.name === "QuotaExceededError" ||
      error.message?.toLowerCase().includes("quota")
    ) {
      throw new Error(
        "O navegador não disponibilizou espaço suficiente. A cota real do dispositivo pode ser menor que 10 GB."
      );
    }

    throw error;
  }
}

/* =========================================
   LISTAGEM E DOWNLOAD
========================================= */

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes === 0) {
    return remainingSeconds + " s";
  }

  return minutes + " min " +
    String(remainingSeconds).padStart(2, "0") +
    " s";
}

function downloadBlob(blob, fileName) {
  if (!blob || blob.size === 0) {
    throw new Error("Arquivo vazio ou indisponível.");
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = fileName;
  link.style.display = "none";

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60000);
}

async function downloadRecording(id, fileName) {
  try {
    const blob = await getStoredBlob(id);

    if (!blob) {
      throw new Error("Arquivo não encontrado no armazenamento.");
    }

    downloadBlob(blob, fileName);

  } catch (error) {
    console.error(error);

    alert(
      "Não foi possível baixar a gravação: " +
      error.message
    );
  }
}

async function downloadAllRecordings() {
  const button = $("downloadAllButton");

  try {
    button.disabled = true;
    button.textContent = "Preparando...";

    const recordings = await getAllMetadata();

    recordings.sort(
      (a, b) => a.createdAt - b.createdAt
    );

    if (recordings.length === 0) {
      alert("Não existem gravações para baixar.");
      return;
    }

    let downloaded = 0;

    for (const item of recordings) {
      const blob = await getStoredBlob(item.id);

      if (blob) {
        downloadBlob(blob, item.name);
        downloaded++;

        // Pequeno intervalo entre os downloads.
        await new Promise(resolve => {
          setTimeout(resolve, 1000);
        });
      }
    }

    alert(
      downloaded +
      " gravação(ões) enviada(s) para download."
    );

  } catch (error) {
    console.error(error);

    alert(
      "Erro ao baixar gravações: " +
      error.message
    );

  } finally {
    button.disabled = false;
    button.textContent = "Baixar todas";
  }
}

async function refreshRecordings() {
  try {
    const recordings = await getAllMetadata();

    recordings.sort(
      (a, b) => b.createdAt - a.createdAt
    );

    const list = $("recordingsList");

    list.innerHTML = "";

    if (recordings.length === 0) {
      const empty = document.createElement("li");

      empty.className = "empty";
      empty.textContent = "Nenhuma gravação salva.";

      list.appendChild(empty);
    }

    for (const item of recordings) {
      const li = document.createElement("li");
      li.className = "recording";

      const info = document.createElement("div");
      info.className = "recording-info";

      const title = document.createElement("strong");
      title.textContent = item.name;

      const details = document.createElement("small");

      details.textContent =
        new Date(item.createdAt).toLocaleString("pt-BR") +
        " · " +
        formatDuration(item.duration) +
        " · " +
        formatBytes(item.size);

      const link = document.createElement("a");

      link.href = "#";
      link.textContent = "Baixar";
      link.addEventListener("click", event => {
        event.preventDefault();

        downloadRecording(item.id, item.name);
      });

      info.appendChild(title);
      info.appendChild(details);

      li.appendChild(info);
      li.appendChild(link);

      list.appendChild(li);
    }

    setStatus(
      "recordingsCount",
      recordings.length +
      (recordings.length === 1
        ? " gravação salva."
        : " gravações salvas.")
    );

    await updateStorageDisplay();
  } catch (error) {
    console.error(error);

    setStatus(
      "recordingsCount",
      "Erro ao carregar gravações: " + error.message
    );
  }
}

/* =========================================
   CÂMERA E MICROFONE
========================================= */


async function loadCameras() {
  const select = $("cameraSelect");

  if (!select || !navigator.mediaDevices?.enumerateDevices) {
    return;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();

    availableCameras = devices.filter(
      device => device.kind === "videoinput"
    );

    const previousSelection = selectedCameraId;

    select.innerHTML = "";

    availableCameras.forEach((camera, index) => {
      const option = document.createElement("option");

      option.value = camera.deviceId;
      option.textContent =
        camera.label || `Câmera ${index + 1}`;

      select.appendChild(option);
    });

    if (
      previousSelection &&
      availableCameras.some(
        camera => camera.deviceId === previousSelection
      )
    ) {
      select.value = previousSelection;
    } else {
      selectedCameraId = "";
      select.value = "";
    }

  } catch (error) {
    console.error("Erro ao listar câmeras:", error);
  }
}


async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "Seu navegador não oferece suporte à câmera. Use HTTPS."
    );
  }

  const videoConstraints = {
    width: { ideal: CAMERA_IDEAL_WIDTH },
    height: { ideal: CAMERA_IDEAL_HEIGHT },
    frameRate: { ideal: OUTPUT_FPS, max: 20 }
  };

  if (selectedCameraId) {
    videoConstraints.deviceId = {
      exact: selectedCameraId
    };
  } else {
    videoConstraints.facingMode = {
      ideal: "environment"
    };
  }

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    },
    video: videoConstraints
  });

  video.srcObject = mediaStream;

  await video.play();

  // Aguarda a resolução real da câmera.
  if (!video.videoWidth || !video.videoHeight) {
    await new Promise(resolve => {
      video.addEventListener("loadedmetadata", resolve, {
        once: true
      });
    });
  }

  configureOutputCanvas();

  video.classList.add("visible");
  $("placeholder").classList.add("hidden");

  await loadCameras();

  drawOutputFrame();

  const settings = mediaStream.getVideoTracks()[0].getSettings();

  setStatus(
    "cameraStatus",
    `Câmera ativa: ${settings.width} × ${settings.height}. Gravação: ${outputCanvas.width} × ${outputCanvas.height}.`
  );
}



function stopCamera() {
  if (mediaStream) {
     if (outputAnimationFrame !== null) {
         cancelAnimationFrame(outputAnimationFrame);
         outputAnimationFrame = null;
      }
       mediaStream.getTracks().forEach(track => {
         track.stop();
       });

       mediaStream = null;
  }

  video.srcObject = null;
  video.classList.remove("visible");
  $("placeholder").classList.remove("hidden");

  setStatus("cameraStatus", "Câmera desligada.");
}

/* =========================================
   GRAVAÇÃO INDIVIDUAL POR EVENTO
========================================= */

function startRecording() {
  if (
    !monitoring ||
    recording ||
    eventFinalizing ||
    !mediaStream
  ) {
    return;
  }

  const mimeType = getSupportedMimeType();

  if (!mimeType) {
    setStatus(
      "recordingStatus",
      "Formato de gravação não suportado."
    );
    return;
  }

  const chunks = [];

  let recorder;

  try {
    recorder = new MediaRecorder(createRecordingStream(), {
      mimeType,
      videoBitsPerSecond: 1200000,
      audioBitsPerSecond: 64000
    });
  } catch (error) {
    console.error("Erro ao criar gravador:", error);

    setStatus(
      "recordingStatus",
      "Erro ao iniciar gravação."
    );
    return;
  }

  eventRecorder = recorder;
  eventChunks = chunks;

  recording = true;
  eventStartedAt = Date.now();
  lastMotionAt = Date.now();

  recorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.onerror = event => {
    console.error(
      "Erro no MediaRecorder:",
      event.error
    );

    setStatus(
      "recordingStatus",
      "Erro durante a gravação."
    );
  };

  recorder.onstop = () => {
    const finishedAt = Date.now();

    const durationSeconds =
      (finishedAt - eventStartedAt) / 1000;

    const createdAt = eventStartedAt;

    const blob = new Blob(chunks, {
      type: recorder.mimeType || mimeType
    });

    if (eventRecorder === recorder) {
      eventRecorder = null;
      eventChunks = [];
    }

    eventFinalizePromise = (async () => {
      try {
        if (blob.size === 0) {
          throw new Error(
            "O gravador não produziu um vídeo válido."
          );
        }

        await queueRecordingSave(
          blob,
          durationSeconds,
          createdAt
        );

      } catch (error) {
        console.error(
          "Erro ao finalizar vídeo:",
          error
        );

        setStatus(
          "recordingStatus",
          "Falha ao finalizar vídeo: " + error.message
        );

      } finally {
        eventFinalizing = false;

        // Se o movimento voltou durante a finalização,
        // começa outro evento automaticamente.
        if (monitoring && latestMotionDetected) {
          startRecording();
        } else if (monitoring) {
          setRecordingStatus(false);
        }
      }
    })();
  };

  try {
    recorder.start(CHUNK_INTERVAL_MS);

    setRecordingStatus(true);

    setStatus(
      "recordingStatus",
      "Gravando evento..."
    );

  } catch (error) {
    console.error(
      "Não foi possível iniciar a gravação:",
      error
    );

    recording = false;
    eventRecorder = null;
    eventChunks = [];

    setStatus(
      "recordingStatus",
      "Erro ao iniciar gravação."
    );
  }
}

function finishRecording() {
  if (
    !recording ||
    !eventRecorder ||
    eventRecorder.state === "inactive"
  ) {
    return;
  }

  const recorder = eventRecorder;

  recording = false;
  eventFinalizing = true;

  setStatus(
    "recordingStatus",
    "Finalizando vídeo..."
  );

  try {
    // O navegador entrega o último segmento antes
    // de disparar o evento stop.
    recorder.stop();

  } catch (error) {
    console.error(
      "Erro ao encerrar gravador:",
      error
    );

    eventFinalizing = false;
  }
}

/* =========================================
   DETECÇÃO DE MOVIMENTO
========================================= */

/* =========================================
   DETECÇÃO DE MOVIMENTO
========================================= */

function detectMotion() {
  if (!monitoring || !mediaStream) {
    return;
  }

  if (video.readyState < 2) {
    return;
  }

  try {
    canvasContext.drawImage(
      video,
      0,
      0,
      canvas.width,
      canvas.height
    );

    const frame = canvasContext.getImageData(
      0,
      0,
      canvas.width,
      canvas.height
    ).data;

    const gray = new Uint8Array(
      canvas.width * canvas.height
    );

    for (
      let i = 0, p = 0;
      i < frame.length;
      i += 4, p++
    ) {
      gray[p] =
        frame[i] * 0.299 +
        frame[i + 1] * 0.587 +
        frame[i + 2] * 0.114;
    }

    if (!previousFrame) {
      previousFrame = gray;
      return;
    }

    let difference = 0;
    let changedPixels = 0;

    for (let i = 0; i < gray.length; i++) {
      const delta = Math.abs(
        gray[i] - previousFrame[i]
      );

      difference += delta;

      if (delta > CHANGED_PIXEL_THRESHOLD) {
        changedPixels++;
      }
    }

    previousFrame = gray;

    const averageDifference =
      difference / gray.length;

    const changedPercentage =
      (changedPixels / gray.length) * 100;

    const movementDetected =
      averageDifference > MOTION_THRESHOLD &&
      changedPercentage > CHANGED_PERCENTAGE_THRESHOLD;

    latestMotionDetected = movementDetected;

    if (movementDetected) {
      lastMotionAt = Date.now();

      setMotionIndicator(true);

      setStatus(
        "motionStatus",
        "Movimento detectado!"
      );

      if (!recording && !eventFinalizing) {
        startRecording();
      }

      if (recording) {
        setStatus(
          "recordingStatus",
          "Gravando — movimento detectado."
        );
      }

    } else {
      setMotionIndicator(false);

      if (recording) {
        const inactiveSeconds =
          (Date.now() - lastMotionAt) / 1000;

        const remainingSeconds = Math.max(
          0,
          Math.ceil(
            INACTIVITY_SECONDS - inactiveSeconds
          )
        );

        if (remainingSeconds > 0) {
          setStatus(
            "recordingStatus",
            "Gravando — encerra em " +
            remainingSeconds +
            " segundo(s) sem movimento."
          );
        }

        if (inactiveSeconds >= INACTIVITY_SECONDS) {
          finishRecording();
        }

      } else if (!eventFinalizing) {
        setStatus(
          "motionStatus",
          "Monitorando ambiente."
        );

        setRecordingStatus(false);
      }
    }

  } catch (error) {
    console.error(
      "Erro na detecção de movimento:",
      error
    );
  }
}

/* =========================================
   INICIAR MONITORAMENTO
========================================= */

async function startMonitoring() {
  if (monitoring) {
    return;
  }

  try {
    setStatus(
      "cameraStatus",
      "Solicitando acesso à câmera e ao microfone..."
    );

    await openDatabase();
    await requestPersistentStorage();

    await startCamera();

    previousFrame = null;

    recording = false;
    eventFinalizing = false;
    latestMotionDetected = false;

    eventRecorder = null;
    eventChunks = [];

    startRecordingDetection();

  } catch (error) {
    console.error(error);

    monitoring = false;

    stopCamera();

    setMonitoringBadge(false);

    setStatus(
      "cameraStatus",
      "Erro ao iniciar: " + error.message
    );

    updateButtons();
  }
}

function startRecordingDetection() {
  monitoring = true;

  motionTimer = setInterval(
    detectMotion,
    MOTION_INTERVAL
  );

  setMonitoringBadge(true);

  setStatus(
    "motionStatus",
    "Monitorando ambiente."
  );

  setRecordingStatus(false);

  updateButtons();

  updateStorageDisplay();
}

/* =========================================
   PARAR MONITORAMENTO
========================================= */

async function stopRecorder() {
  const recorder = eventRecorder;

  if (
    recorder &&
    recorder.state !== "inactive"
  ) {
    recording = false;
    eventFinalizing = true;

    const stopped = new Promise(resolve => {
      recorder.addEventListener(
        "stop",
        resolve,
        { once: true }
      );
    });

    recorder.stop();

    await stopped;
  }

  // Espera o salvamento completo do último evento.
  await eventFinalizePromise;
}

async function stopMonitoring() {
  if (!monitoring) {
    return;
  }

  monitoring = false;
  latestMotionDetected = false;

  if (motionTimer) {
    clearInterval(motionTimer);
    motionTimer = null;
  }

  await stopRecorder();

  stopCamera();

  previousFrame = null;

  eventChunks = [];
  eventRecorder = null;

  recording = false;
  eventFinalizing = false;

  setMotionIndicator(false);
  setMonitoringBadge(false);

  setStatus(
    "motionStatus",
    "Detecção de movimento desligada."
  );

  setRecordingStatus(false);

  updateButtons();

  await updateStorageDisplay();
  await refreshRecordings();
}

/* =========================================
   INSTALAÇÃO DO PWA
========================================= */

window.addEventListener(
  "beforeinstallprompt",
  event => {
    event.preventDefault();

    deferredInstallPrompt = event;
    $("installButton").hidden = false;
  }
);

$("installButton").addEventListener(
  "click",
  async () => {
    if (!deferredInstallPrompt) {
      return;
    }

    deferredInstallPrompt.prompt();

    const choice = await deferredInstallPrompt.userChoice;

    if (choice.outcome === "accepted") {
      $("installButton").hidden = true;
    }

    deferredInstallPrompt = null;
  }
);

window.addEventListener("appinstalled", () => {
  $("installButton").hidden = true;
  deferredInstallPrompt = null;
});

/* =========================================
   EVENTOS DA INTERFACE
========================================= */


$("cameraSelect").addEventListener("change", event => {
  selectedCameraId = event.target.value;
});

$("downloadAllButton").addEventListener(
  "click",
  downloadAllRecordings
);

$("startButton").addEventListener(
  "click",
  startMonitoring
);

$("stopButton").addEventListener(
  "click",
  stopMonitoring
);

$("refreshButton").addEventListener(
  "click",
  refreshRecordings
);

/* =========================================
   INICIALIZAÇÃO
========================================= */

async function initializeApp() {
  updateButtons();

  setMonitoringBadge(false);

  try {
    await openDatabase();

    await loadCameras();

    await updateStorageDisplay();
    await refreshRecordings();

    setStatus(
      "cameraStatus",
      "Câmera desligada."
    );
  } catch (error) {
    console.error(error);

    setStatus(
      "storageStatus",
      "Não foi possível inicializar o armazenamento: " +
      error.message
    );
  }
}

document.addEventListener(
  "DOMContentLoaded",
  initializeApp
);
