"use strict";


function configureOutputCanvas() {
   const sourceWidth = video.videoWidth;
   const sourceHeight = video.videoHeight;

   if (!sourceWidth || !sourceHeight) {
      throw new Error("Não foi possível identificar a resolução da câmera.");
   }

   const scale = Math.min(
      1,
      OUTPUT_MAX_WIDTH / sourceWidth
   );

   outputCanvas.width = Math.round(sourceWidth * scale);
   outputCanvas.height = Math.round(sourceHeight * scale);

   outputContext.imageSmoothingEnabled = true;
   outputContext.imageSmoothingQuality = "medium";

   console.log("Resolução original:", sourceWidth, "x", sourceHeight);
   console.log(
      "Canvas de saída:",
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
   if (
      !mediaStream ||
      video.readyState < 2 ||
      !outputCanvas.width ||
      !outputCanvas.height
   ) {
      outputAnimationFrame =
         requestAnimationFrame(drawOutputFrame);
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

   outputAnimationFrame =
      requestAnimationFrame(drawOutputFrame);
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
