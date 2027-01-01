"use strict";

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

        setStatus("cameraStatus", "Iniciando câmera...");

        try {
            await startCamera();
        } catch (cameraError) {
            console.error("Erro ao iniciar câmera:", cameraError);

            setStatus(
                "cameraStatus",
                "Não foi possível iniciar a câmera: " + cameraError.message
            );
        }

    } catch (error) {
        console.error(error);

        setStatus(
            "storageStatus",
            "Erro ao inicializar armazenamento: " + error.message
        );
    }
}

/* =========================================
   EVENTOS DA INTERFACE
========================================= */

$("cameraSelect").addEventListener("change", async event => {
    selectedCameraId = event.target.value;

    try {
        // Se estiver monitorando, encerra primeiro.
        if (monitoring) {
            await stopMonitoring();
        } else {
            stopCamera();
        }

        // Reinicia usando a câmera selecionada.
        await startCamera();

        // Descarta o quadro anterior da análise.
        previousFrame = null;

    } catch (error) {
        console.error("Erro ao trocar câmera:", error);

        setStatus(
            "cameraStatus",
            "Não foi possível iniciar a câmera: " + error.message
        );
    }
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

document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);