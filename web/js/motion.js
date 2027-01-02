
"use strict";

/* =========================================
   DETECÇÃO DE MOVIMENTO
========================================= */

let currentGrayFrame = null;

function detectMotion() {
    if (!monitoring || !mediaStream) {
        return;
    }

    if (cameraVideo.readyState < 2) {
        return;
    }

    try {
        canvasContext.drawImage(
            cameraVideo,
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

        const pixelCount =
            canvas.width * canvas.height;

        if (
            !currentGrayFrame ||
            currentGrayFrame.length !== pixelCount
        ) {
            currentGrayFrame =
                new Uint8Array(pixelCount);
        }

        // Conversão para escala de cinza.
        // Buffer reutilizado para evitar alocações contínuas.
        for (
            let i = 0, p = 0;
            i < frame.length;
            i += 4, p++
        ) {
            currentGrayFrame[p] = (
                frame[i] * 77 +
                frame[i + 1] * 150 +
                frame[i + 2] * 29
            ) >> 8;
        }

        if (!previousFrame) {
            previousFrame =
                new Uint8Array(currentGrayFrame);

            return;
        }

        let difference = 0;
        let changedPixels = 0;

        for (let i = 0; i < pixelCount; i++) {
            const delta = Math.abs(
                currentGrayFrame[i] - previousFrame[i]
            );

            difference += delta;

            if (delta > CHANGED_PIXEL_THRESHOLD) {
                changedPixels++;
            }
        }

        previousFrame.set(currentGrayFrame);

        const averageDifference =
            difference / pixelCount;

        const changedPercentage =
            (changedPixels / pixelCount) * 100;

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

                if (
                    inactiveSeconds >= INACTIVITY_SECONDS
                ) {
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
