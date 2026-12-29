
"use strict";

/* =========================================
   CONFIGURAÇÕES
========================================= */
const FOLDER_NAME = "Gravacoes";

const VIDEO_WIDTH = 640;
const VIDEO_HEIGHT = 480;

const MOTION_INTERVAL = 500;
const MOTION_THRESHOLD = 18;
const INACTIVITY_SECONDS = 12;
const MAX_RECORDING_MINUTES = 5;

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

let APP_FOLDER_ID = null;
let RECORDINGS_FOLDER_ID = null;

const $ = (id) => document.getElementById(id);

let msalInstance = null;
let account = null;
let accessToken = null;

let mediaStream = null;
let mediaRecorder = null;
let recordingChunks = [];

let monitoring = false;
let recording = false;
let motionTimer = null;
let recordingStartedAt = 0;
let lastMotionAt = 0;
let uploadInProgress = false;

let previousFrame = null;
let canvas = document.createElement("canvas");
let canvasContext = canvas.getContext("2d", {
  willReadFrequently: true
});

canvas.width = 160;
canvas.height = 120;

const video = $("preview");

/* =========================================
   INTERFACE
========================================= */

function setStatus(id, message) {
  const element = $(id);
  if (element) element.textContent = message;
}

function updateButtons() {
  $("loginButton").disabled = !!account;
  $("logoutButton").disabled = !account;
  $("startButton").disabled = !account || monitoring;
  $("stopButton").disabled = !monitoring;
  $("refreshButton").disabled = !account;
}

/* =========================================
   MICROSOFT AUTHENTICATION
========================================= */

function getClientId() {
  return localStorage.getItem("onedrive_client_id") || "";
}

async function initializeMicrosoft() {
  const clientId = getClientId();

  $("clientId").value = clientId;

  if (!clientId) {
    setStatus("accountStatus", "Informe o Client ID da Microsoft.");
    updateButtons();
    return;
  }

  try {
    msalInstance = new msal.PublicClientApplication({
      auth: {
        clientId,
        authority: "https://login.microsoftonline.com/consumers",
        redirectUri: window.location.origin + window.location.pathname
      },
      cache: {
        cacheLocation: "localStorage"
      }
    });

    await msalInstance.initialize();

    const response = await msalInstance.handleRedirectPromise();

    if (response && response.account) {
      account = response.account;
      msalInstance.setActiveAccount(account);
    } else {
      const accounts = msalInstance.getAllAccounts();

      if (accounts.length > 0) {
        account = accounts[0];
        msalInstance.setActiveAccount(account);
      }
    }

    if (account) {
      setStatus(
        "accountStatus",
        "Conectado: " + account.username
      );

      await getAccessToken();
      await ensureFolder();
      await loadRecordings();
    } else {
      setStatus("accountStatus", "OneDrive desconectado.");
    }
  } catch (error) {
    console.error(error);
    setStatus(
      "accountStatus",
      "Erro ao inicializar Microsoft: " + error.message
    );
  }

  updateButtons();
}

async function login() {
  if (!msalInstance) {
    alert("Salve primeiro o Client ID da Microsoft.");
    return;
  }

  try {
    const response = await msalInstance.loginPopup({
      scopes: ["Files.ReadWrite.AppFolder"]
    });

    account = response.account;
    msalInstance.setActiveAccount(account);

    await getAccessToken();
    await ensureFolder();

    setStatus(
      "accountStatus",
      "Conectado: " + account.username
    );

    await loadRecordings();
    updateButtons();
  } catch (error) {
    console.error(error);
    alert("Não foi possível entrar: " + error.message);
  }
}

async function logout() {
  if (monitoring) {
    await stopMonitoring();
  }

  if (msalInstance && account) {
    await msalInstance.logoutPopup({
      account
    });
  }

  account = null;
  accessToken = null;

  setStatus("accountStatus", "OneDrive desconectado.");
  setStatus("storageStatus", "Conecte sua conta Microsoft.");

  $("recordingsList").innerHTML = "";

  updateButtons();
}

async function getAccessToken() {
  if (!account || !msalInstance) {
    throw new Error("Conta Microsoft não conectada.");
  }

  try {
    const response = await msalInstance.acquireTokenSilent({
      scopes: ["Files.ReadWrite"],
      account
    });

    accessToken = response.accessToken;
    return accessToken;
  } catch (error) {
    if (error instanceof msal.InteractionRequiredAuthError) {
      const response = await msalInstance.acquireTokenPopup({
        scopes: ["Files.ReadWrite"],
        account
      });

      accessToken = response.accessToken;
      return accessToken;
    }

    throw error;
  }
}

/* =========================================
   MICROSOFT GRAPH
========================================= */

async function graphRequest(url, options = {}) {
  const token = await getAccessToken();

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: "Bearer " + token,
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(
      "Microsoft Graph: " +
      response.status +
      " - " +
      detail
    );
  }

  if (response.status === 204) return null;

  return response.json();
}

/* =========================================
   PASTA DO ONEDRIVE
========================================= */

async function ensureFolder() {
  // Obtém a pasta exclusiva deste aplicativo.
  const appFolder = await graphRequest(
    GRAPH_BASE + "/me/drive/special/approot"
  );

  APP_FOLDER_ID = appFolder.id;

  // Procura a subpasta de gravações.
  const children = await graphRequest(
    GRAPH_BASE +
    "/me/drive/items/" +
    encodeURIComponent(APP_FOLDER_ID) +
    "/children"
  );

  const existing = (children.value || []).find(
    item => item.name === FOLDER_NAME && item.folder
  );

  if (existing) {
    RECORDINGS_FOLDER_ID = existing.id;
    return;
  }

  // Cria a subpasta se ainda não existir.
  const created = await graphRequest(
    GRAPH_BASE +
    "/me/drive/items/" +
    encodeURIComponent(APP_FOLDER_ID) +
    "/children",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        name: FOLDER_NAME,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail"
      })
    }
  );

  RECORDINGS_FOLDER_ID = created.id;
}

/* =========================================
   CÂMERA E MICROFONE
========================================= */

async function startCamera() {
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: {
      width: { ideal: VIDEO_WIDTH },
      height: { ideal: VIDEO_HEIGHT },
      frameRate: { ideal: 15, max: 20 },
      facingMode: "environment"
    }
  });

  video.srcObject = mediaStream;
  await video.play();

  setStatus("cameraStatus", "Câmera e microfone ativos.");
}

function stopCamera() {
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }

  video.srcObject = null;

  setStatus("cameraStatus", "Câmera desligada.");
}

/* =========================================
   DETECÇÃO DE MOVIMENTO
========================================= */

function detectMotion() {
  if (!monitoring || !mediaStream) return;

  if (video.readyState < 2) return;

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

  for (let i = 0, p = 0; i < frame.length; i += 4, p++) {
    gray[p] = (
      frame[i] * 0.299 +
      frame[i + 1] * 0.587 +
      frame[i + 2] * 0.114
    );
  }

  if (!previousFrame) {
    previousFrame = gray;
    return;
  }

  let difference = 0;
  let changedPixels = 0;

  for (let i = 0; i < gray.length; i++) {
    const delta = Math.abs(gray[i] - previousFrame[i]);

    difference += delta;

    if (delta > 25) {
      changedPixels++;
    }
  }

  previousFrame = gray;

  const averageDifference = difference / gray.length;
  const changedPercentage =
    (changedPixels / gray.length) * 100;

  const movementDetected =
    averageDifference > MOTION_THRESHOLD &&
    changedPercentage > 2;

  if (movementDetected) {
    lastMotionAt = Date.now();

    setStatus(
      "motionStatus",
      "Movimento detectado."
    );

    if (!recording) {
      startRecording();
    }
  } else if (!recording) {
    setStatus(
      "motionStatus",
      "Monitorando ambiente."
    );
  }

  if (recording) {
    const inactiveSeconds =
      (Date.now() - lastMotionAt) / 1000;

    const recordingMinutes =
      (Date.now() - recordingStartedAt) / 60000;

    if (
      inactiveSeconds >= INACTIVITY_SECONDS ||
      recordingMinutes >= MAX_RECORDING_MINUTES
    ) {
      stopRecording();
    }
  }
}

/* =========================================
   GRAVAÇÃO DE ÁUDIO E VÍDEO
========================================= */

function getSupportedMimeType() {
  const types = [
    "video/mp4",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];

  for (const type of types) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }

  return "";
}

function startRecording() {
  if (!mediaStream || recording || uploadInProgress) return;

  try {
    const mimeType = getSupportedMimeType();

    if (!mimeType) {
      throw new Error("Formato de gravação não suportado.");
    }

    recordingChunks = [];

    mediaRecorder = new MediaRecorder(mediaStream, {
      mimeType,
      videoBitsPerSecond: 650000,
      audioBitsPerSecond: 64000
    });

    mediaRecorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        recordingChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      const blob = new Blob(recordingChunks, {
        type: mediaRecorder.mimeType
      });

      recordingChunks = [];

      if (blob.size > 0) {
        await uploadRecording(blob);
      }
    };

    mediaRecorder.start(1000);

    recording = true;
    recordingStartedAt = Date.now();
    lastMotionAt = Date.now();

    setStatus(
      "recordingStatus",
      "Gravando áudio e vídeo..."
    );
  } catch (error) {
    console.error(error);
    setStatus(
      "recordingStatus",
      "Erro na gravação: " + error.message
    );
  }
}

function stopRecording() {
  if (!recording || !mediaRecorder) return;

  recording = false;

  if (mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
  }

  setStatus(
    "recordingStatus",
    "Gravação encerrada. Enviando ao OneDrive..."
  );
}

/* =========================================
   ENVIO AO ONEDRIVE
========================================= */

function getFileExtension(mimeType) {
  if (mimeType.includes("mp4")) return "mp4";
  return "webm";
}

function createFileName(mimeType) {
  const date = new Date();

  const timestamp = date
    .toISOString()
    .replace(/:/g, "-")
    .replace(/\./g, "-");

  return "gravacao-" + timestamp +
    "." + getFileExtension(mimeType);
}

async function uploadRecording(blob) {
  if (!account) {
    setStatus(
      "recordingStatus",
      "Upload cancelado: OneDrive desconectado."
    );
    return;
  }

  uploadInProgress = true;

  try {
    await ensureFolder();

    const fileName = createFileName(blob.type);

    if (blob.size <= 4 * 1024 * 1024) {
      await uploadSmallFile(blob, fileName);
    } else {
      await uploadLargeFile(blob, fileName);
    }

    setStatus(
      "recordingStatus",
      "Gravação enviada: " + fileName
    );

    await loadRecordings();
  } catch (error) {
    console.error(error);

    setStatus(
      "recordingStatus",
      "Falha no envio: " + error.message
    );
  } finally {
    uploadInProgress = false;
  }
}

async function uploadSmallFile(blob, fileName) {
  if (!RECORDINGS_FOLDER_ID) {
    throw new Error("Pasta de gravações não inicializada.");
  }

  const token = await getAccessToken();

  const url =
    GRAPH_BASE +
    "/me/drive/items/" +
    encodeURIComponent(RECORDINGS_FOLDER_ID) +
    ":/" +
    encodeURIComponent(fileName) +
    ":/content";

  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": blob.type
    },
    body: blob
  });

  if (!response.ok) {
    throw new Error("Erro no upload: " + response.status);
  }

  return response.json();
}

async function uploadLargeFile(blob, fileName) {
  if (!RECORDINGS_FOLDER_ID) {
    throw new Error("Pasta de gravações não inicializada.");
  }

  const session = await graphRequest(
    GRAPH_BASE +
    "/me/drive/items/" +
    encodeURIComponent(RECORDINGS_FOLDER_ID) +
    ":/" +
    encodeURIComponent(fileName) +
    ":/createUploadSession",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        item: {
          "@microsoft.graph.conflictBehavior": "rename"
        }
      })
    }
  );

  const uploadUrl = session.uploadUrl;
  const chunkSize = 5 * 1024 * 1024;

  let offset = 0;

  while (offset < blob.size) {
    const end = Math.min(
      offset + chunkSize,
      blob.size
    );

    const chunk = blob.slice(offset, end);

    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Length": String(chunk.size),
        "Content-Range":
          `bytes ${offset}-${end - 1}/${blob.size}`
      },
      body: chunk
    });

    if (!response.ok && response.status !== 202) {
      throw new Error(
        "Falha no envio de uma parte: " + response.status
      );
    }

    offset = end;

    setStatus(
      "recordingStatus",
      "Enviando: " +
      Math.round((offset / blob.size) * 100) +
      "%"
    );

    if (response.status === 200 || response.status === 201) {
      return response.json();
    }
  }
}

/* =========================================
   LISTAGEM
========================================= */

async function getAllFiles() {
  if (!RECORDINGS_FOLDER_ID) {
    await ensureFolder();
  }

  let nextUrl =
    GRAPH_BASE +
    "/me/drive/items/" +
    encodeURIComponent(RECORDINGS_FOLDER_ID) +
    "/children?$top=100";

  const files = [];

  while (nextUrl) {
    const result = await graphRequest(nextUrl);

    files.push(...(result.value || []));

    nextUrl = result["@odata.nextLink"] || null;
  }

  return files;
}

async function loadRecordings() {
  if (!account) return;

  try {
    setStatus(
      "storageStatus",
      "Consultando OneDrive..."
    );

    let files = await getAllFiles();

    const list = $("recordingsList");
    list.innerHTML = "";

    const recordings = files
      .filter(file => file.file)
      .sort((a, b) =>
        new Date(b.createdDateTime) -
        new Date(a.createdDateTime)
      );

    for (const file of recordings) {
      const li = document.createElement("li");

      const date = new Date(
        file.createdDateTime
      ).toLocaleString("pt-BR");

      const link = document.createElement("a");

      link.href = file.webUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = file.name;

      const info = document.createElement("span");
      info.textContent =
        " — " +
        date +
        " — " +
        (file.size / 1024 / 1024).toFixed(2) +
        " MB";

      li.appendChild(link);
      li.appendChild(info);

      list.appendChild(li);
    }

    setStatus(
      "storageStatus",
      recordings.length +
      " gravação(ões) armazenada(s) no OneDrive."
    );
  } catch (error) {
    console.error(error);

    setStatus(
      "storageStatus",
      "Erro ao consultar OneDrive: " + error.message
    );
  }
}

/* =========================================
   CONTROLE DO MONITORAMENTO
========================================= */

async function startMonitoring() {
  if (!account) {
    alert("Conecte primeiro sua conta OneDrive.");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    alert("Seu navegador não oferece suporte à câmera.");
    return;
  }

  try {
    await startCamera();

    monitoring = true;
    previousFrame = null;

    motionTimer = setInterval(
      detectMotion,
      MOTION_INTERVAL
    );

    setStatus(
      "motionStatus",
      "Monitoramento ativo."
    );

    updateButtons();
  } catch (error) {
    console.error(error);

    setStatus(
      "cameraStatus",
      "Erro ao acessar câmera: " + error.message
    );
  }
}

async function stopMonitoring() {
  monitoring = false;

  if (motionTimer) {
    clearInterval(motionTimer);
    motionTimer = null;
  }

  if (recording) {
    stopRecording();
  }

  stopCamera();

  previousFrame = null;

  setStatus(
    "motionStatus",
    "Detecção de movimento desligada."
  );

  updateButtons();
}

/* =========================================
   EVENTOS
========================================= */

$("saveClientId").addEventListener("click", async () => {
  const clientId = $("clientId").value.trim();

  if (!clientId) {
    alert("Informe o Application (client) ID.");
    return;
  }

  if (monitoring) {
    await stopMonitoring();
  }

  localStorage.setItem("onedrive_client_id", clientId);

  account = null;
  accessToken = null;
  msalInstance = null;

  await initializeMicrosoft();
});

$("loginButton").addEventListener("click", login);
$("logoutButton").addEventListener("click", logout);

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
  loadRecordings
);

/* =========================================
   INICIALIZAÇÃO
========================================= */

document.addEventListener("DOMContentLoaded", () => {
  initializeMicrosoft();
  updateButtons();
});


/* =========================================
   INSTALAÇÃO DO PWA
========================================= */

let deferredInstallPrompt = null;

const installButton = $("installButton");

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();

  deferredInstallPrompt = event;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) {
    return;
  }

  deferredInstallPrompt.prompt();

  const choice = await deferredInstallPrompt.userChoice;

  if (choice.outcome === "accepted") {
    installButton.hidden = true;
  }

  deferredInstallPrompt = null;
});

window.addEventListener("appinstalled", () => {
  installButton.hidden = true;
  deferredInstallPrompt = null;
});
