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

document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);