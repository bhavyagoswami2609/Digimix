// Classic Web Worker for MediaPipe HandLandmarker

let landmarker = null;
let isReady = false;
let lastTimestampMs = 0;

async function initLandmarker() {
  try {
    importScripts('/mediapipe/vision_bundle.js');
    const { FilesetResolver, HandLandmarker } = Vision;

    const visionFiles = await FilesetResolver.forVisionTasks('/mediapipe/wasm');

    const options = {
      baseOptions: {
        modelAssetPath: '/models/hand_landmarker.task',
        delegate: 'GPU'
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.72,
      minHandPresenceConfidence: 0.70,
      minTrackingConfidence: 0.65
    };

    try {
      landmarker = await HandLandmarker.createFromOptions(visionFiles, options);
    } catch (gpuErr) {
      // GPU failed, retry with CPU as specified in Section 5
      options.baseOptions.delegate = 'CPU';
      landmarker = await HandLandmarker.createFromOptions(visionFiles, options);
    }

    isReady = true;
    postMessage({ type: 'ready' });
  } catch (err) {
    postMessage({ type: 'error', error: String(err) });
  }
}

initLandmarker();

self.onmessage = (e) => {
  const data = e.data;
  if (!data || !isReady || !landmarker) {
    if (data && data.bitmap) {
      data.bitmap.close();
    }
    postMessage({
      type: 'result',
      landmarks: [],
      handednessScores: [],
      timestamp: data?.timestamp ?? 0,
      captureTime: data?.captureTime ?? 0
    });
    return;
  }

  const { bitmap, timestamp, captureTime } = data;
  try {
    const safeTimestampMs = Math.max(lastTimestampMs + 1, Math.round(timestamp));
    lastTimestampMs = safeTimestampMs;
    const result = landmarker.detectForVideo(bitmap, safeTimestampMs);
    bitmap.close();

    const handednessScores = (result.handedness || []).map((cats) =>
      cats && cats[0] && typeof cats[0].score === 'number' ? cats[0].score : 0
    );

    postMessage({
      type: 'result',
      landmarks: result.landmarks, // Array of hands, each with 21 normalized landmarks
      handednessScores,
      timestamp,
      captureTime
    });
  } catch (detectErr) {
    bitmap.close();
    postMessage({
      type: 'result',
      landmarks: [],
      handednessScores: [],
      timestamp,
      captureTime
    });
  }
};
