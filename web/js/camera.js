
"use strict";

/* =========================================
   CANVAS DE SAÍDA
========================================= */

function configureOutputCanvas() {
	const sourceWidth = cameraVideo.videoWidth;
	const sourceHeight = cameraVideo.videoHeight;

	if (!sourceWidth || !sourceHeight) {
		throw new Error(
			"Não foi possível identificar a resolução da câmera."
		);
	}

	const scale = Math.min(
		1,
		OUTPUT_MAX_WIDTH / sourceWidth
	);

	outputCanvas.width = Math.round(sourceWidth * scale);
	outputCanvas.height = Math.round(sourceHeight * scale);

	outputContext.imageSmoothingEnabled = true;
	outputContext.imageSmoothingQuality = "medium";

	// Adapta o contêiner à orientação real da câmera.
	const previewWrap = video.closest(".preview-wrap");

	if (previewWrap) {
		previewWrap.style.aspectRatio =
			`${outputCanvas.width} / ${outputCanvas.height}`;
	}
}

/* =========================================
   MARCAÇÃO DE DATA E HORA
========================================= */

let cachedTimestamp = "";
let lastTimestampUpdate = 0;

function drawTimestamp() {
	const now = Date.now();

	if (now - lastTimestampUpdate >= 1000) {
		const date = new Date();

		cachedTimestamp =
			date.toLocaleDateString("pt-BR") + " " +
			date.toLocaleTimeString("pt-BR", {
				hour12: false
			});

		lastTimestampUpdate = now;
	}

	const fontSize = Math.max(
		16,
		Math.round(outputCanvas.width * 0.018)
	);

	outputContext.font = `bold ${fontSize}px Arial`;

	const textWidth =
		outputContext.measureText(cachedTimestamp).width;

	const padding = Math.round(fontSize * 0.5);
	const boxHeight = fontSize + padding * 2;

	outputContext.fillStyle = "rgba(0, 0, 0, 0.65)";

	outputContext.fillRect(
		5,
		outputCanvas.height - boxHeight - 5,
		textWidth + padding * 2,
		boxHeight
	);

	outputContext.fillStyle = "#ffffff";

	outputContext.fillText(
		cachedTimestamp,
		padding * 2,
		outputCanvas.height - padding * 2
	);
}

/* =========================================
   ATUALIZAÇÃO DO CANVAS
   LIMITADA À FREQUÊNCIA DE GRAVAÇÃO
========================================= */

let outputInterval = null;

function drawOutputFrame() {
	if (
		!mediaStream ||
		cameraVideo.readyState < 2 ||
		!outputCanvas.width ||
		!outputCanvas.height
	) {
		return;
	}

	try {
		outputContext.drawImage(
			cameraVideo,
			0,
			0,
			outputCanvas.width,
			outputCanvas.height
		);

		drawTimestamp();

	} catch (error) {
		console.warn(
			"Falha ao atualizar quadro:",
			error
		);
	}
}

/* =========================================
   FLUXO PARA GRAVAÇÃO
========================================= */

function createRecordingStream() {
	const videoStream =
		outputCanvas.captureStream(OUTPUT_FPS);

	const tracks = [
		...videoStream.getVideoTracks(),
		...mediaStream.getAudioTracks()
	];

	return new MediaStream(tracks);
}

/* =========================================
   LISTAGEM DE CÂMERAS
========================================= */

async function loadCameras() {
	const select = $("cameraSelect");

	if (!select || !navigator.mediaDevices?.enumerateDevices) {
		return;
	}

	try {
		const devices =
			await navigator.mediaDevices.enumerateDevices();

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

			if (availableCameras.length > 0) {
				select.selectedIndex = 0;
				selectedCameraId = select.value;
			}
		}

	} catch (error) {
		console.error(
			"Erro ao listar câmeras:",
			error
		);
	}
}

/* =========================================
   INICIAR CÂMERA
========================================= */

async function startCamera() {
	if (mediaStream) {
		return;
	}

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

	try {
		mediaStream = await navigator.mediaDevices.getUserMedia({
			audio: {
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false
			},
			video: videoConstraints
		});

		cameraVideo.srcObject = mediaStream;

		await cameraVideo.play();

		if (
			!cameraVideo.videoWidth ||
			!cameraVideo.videoHeight
		) {
			await new Promise((resolve, reject) => {
				cameraVideo.addEventListener(
					"loadedmetadata",
					resolve,
					{ once: true }
				);

				cameraVideo.addEventListener(
					"error",
					reject,
					{ once: true }
				);
			});
		}

		configureOutputCanvas();

		cachedTimestamp = "";
		lastTimestampUpdate = 0;

		if (outputInterval === null) {
			drawOutputFrame();

			outputInterval = setInterval(
				drawOutputFrame,
				100
			);
		}

		previewStream =
			outputCanvas.captureStream(OUTPUT_FPS);

		video.srcObject = previewStream;
		video.muted = true;
		video.playsInline = true;

		await video.play();

		video.classList.add("visible");
		$("placeholder").classList.add("hidden");

		await loadCameras();

		const settings =
			mediaStream.getVideoTracks()[0].getSettings();

		setStatus(
			"cameraStatus",
			`Câmera ativa: ${settings.width} × ${settings.height}.\nPreview e gravação: ${outputCanvas.width} × ${outputCanvas.height}.`
		);

	} catch (error) {
		stopCamera();
		throw error;
	}
}

/* =========================================
   DESLIGAR CÂMERA
========================================= */

function stopCamera() {
	if (outputInterval !== null) {
		clearInterval(outputInterval);
		outputInterval = null;
	}

	if (previewStream) {
		previewStream.getTracks().forEach(track => {
			track.stop();
		});

		previewStream = null;
	}

	if (mediaStream) {
		mediaStream.getTracks().forEach(track => {
			track.stop();
		});

		mediaStream = null;
	}

	cameraVideo.pause();
	cameraVideo.srcObject = null;

	video.pause();
	video.srcObject = null;

	video.classList.remove("visible");
	$("placeholder").classList.remove("hidden");

	setStatus(
		"cameraStatus",
		"Câmera desligada."
	);
}
