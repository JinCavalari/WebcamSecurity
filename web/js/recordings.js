"use strict";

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
	saveQueue = saveQueue.then(
		() => saveRecording(blob, durationSeconds, createdAt)
	);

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
