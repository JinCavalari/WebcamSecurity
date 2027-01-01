"use strict";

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
