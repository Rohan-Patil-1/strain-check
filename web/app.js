import {
  FilesetResolver,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.1.1/+esm";
import { computeJointAngles } from "./angles.js";
import { drawAnnotatedFrame, postureStatus } from "./overlay.js";
import { scoreReba, scoreRula } from "./scoring.js";
import { buildGuidance, availableLanguages } from "./guidance.js";
import { drawHeatmap } from "./heatmap.js";
import { createMotionCapture } from "./motion.js";

const videoFile = document.querySelector("#video-file");
const video = document.querySelector("#video");
const analyzeButton = document.querySelector("#analyze");
const exportButton = document.querySelector("#export");
const exportVideoButton = document.querySelector("#export-video");
const printButton = document.querySelector("#print-report");
const motionButton = document.querySelector("#motion-toggle");
const motionStatus = document.querySelector("#motion-status");
const cameraPreview = document.querySelector("#camera-preview");
const cameraPreviewWrap = document.querySelector("#camera-preview-wrap");
const cameraToggle = document.querySelector("#camera-toggle");
const recordToggle = document.querySelector("#record-toggle");
const cameraStatus = document.querySelector("#camera-status");
const languageSelect = document.querySelector("#language");
const guidanceTitle = document.querySelector("#guidance-title");
const guidanceMessage = document.querySelector("#guidance-message");
const guidanceDisclaimer = document.querySelector("#guidance-disclaimer");
const heatmap = document.querySelector("#heatmap");
const overlay = document.querySelector("#overlay");
const sampleRate = document.querySelector("#sample-rate");
const modelStatus = document.querySelector("#model-status");
const modelProgress = document.querySelector("#model-progress");
const modelPercent = document.querySelector("#model-percent");
const modelErrorPanel = document.querySelector("#model-error");
const modelErrorMessage = document.querySelector("#model-error-message");
const retryModelButton = document.querySelector("#retry-model");
const reviewPanel = document.querySelector("#review-panel");
const reviewConfirmButton = document.querySelector("#confirm-review");
const analysisAction = document.querySelector("#analysis-action");
const resultsPanel = document.querySelector("#results-panel");
const resultsTitle = document.querySelector("#results-title");
const workflowSteps = [...document.querySelectorAll("[data-workflow-step]")];
const progress = document.querySelector("#progress");
const status = document.querySelector("#status");
const frameCount = document.querySelector("#frames");
const poseCount = document.querySelector("#poses");
const rulaValue = document.querySelector("#rula");
const rebaValue = document.querySelector("#reba");
const modelUrl = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

let poseLandmarker;
let latestResults;
let latestAnnotatedVideo;
let modelError;
let analysisInProgress = false;
let videoReady = false;
let videoReviewable = false;
let videoReviewed = false;
let motionCapture;
let motionCaptureActive = false;
let motionEstimate = null;
let cameraStream;
let cameraRecorder;
let cameraChunks = [];
let recordedVideoUrl;
let videoSourceName;

for (const language of availableLanguages()) {
  const option = document.createElement("option");
  option.value = language.code;
  option.textContent = language.name;
  languageSelect.append(option);
}
languageSelect.value = "en";
motionCapture = createMotionCapture();

async function createPoseLandmarker() {
  setModelProgress(0.04, "Loading the vision runtime...");
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.1.1/wasm",
  );
  setModelProgress(0.12, "Downloading the pose model...");
  const response = await fetch(modelUrl, { cache: "force-cache" });
  if (!response.ok) throw new Error(`Model download failed (${response.status})`);
  const modelBuffer = await readModelWithProgress(response);
  setModelProgress(0.9, "Installing the model in this browser...");
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetBuffer: modelBuffer, delegate: "CPU" },
    runningMode: "VIDEO",
    numPoses: 1,
  });
}

async function readModelWithProgress(response) {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const total = Number(response.headers.get("content-length")) || 0;
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) setModelProgress(0.12 + (received / total) * 0.76, "Downloading the pose model...");
  }
  const buffer = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return buffer;
}

function setModelProgress(value, label) {
  modelProgress.value = Math.max(0, Math.min(1, value));
  modelPercent.textContent = `${Math.round(modelProgress.value * 100)}%`;
  modelStatus.textContent = label;
}

function updateAnalyzeState() {
  const ready = Boolean(poseLandmarker && videoReady && videoReviewed);
  reviewConfirmButton.disabled = !videoReviewable || videoReviewed;
  reviewConfirmButton.textContent = videoReviewed ? "Clip reviewed" : "I've reviewed this clip";
  analysisAction.hidden = !videoReviewed;
  analyzeButton.disabled = !ready;
  analyzeButton.title = ready
    ? "Analyze the reviewed video"
    : !poseLandmarker
      ? "Prepare the model before analysis"
      : !videoReviewed
        ? "Review the clip before analysis"
        : "Wait for the clip duration before analysis";
  updateWorkflowProgress();
}

function updateWorkflowProgress() {
  const currentStep = !poseLandmarker
    ? 0
    : !videoSourceName
      ? 1
      : !videoReviewable || !videoReviewed
        ? 2
        : !videoReady || !latestResults
          ? 3
          : 4;
  for (const [index, step] of workflowSteps.entries()) {
    step.classList.toggle("is-complete", index < currentStep);
    step.classList.toggle("is-current", index === currentStep);
    if (index === currentStep) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  }
}

async function initializePoseLandmarker() {
  poseLandmarker = null;
  modelError = null;
  modelErrorPanel.hidden = true;
  modelErrorMessage.textContent = "";
  retryModelButton.disabled = true;
  setModelProgress(0, "Preparing the pose model...");
  modelStatus.textContent = "Preparing the pose model for this device...";
  updateAnalyzeState();
  try {
    const landmarker = await createPoseLandmarker();
    poseLandmarker = landmarker;
    setModelProgress(1, "Model ready on this device.");
    modelStatus.textContent = "Model ready on this device.";
    if (!reviewPanel.hidden) {
      status.textContent = videoReady
        ? videoReviewed ? "Model ready. Analyze the reviewed clip when ready." : "Model ready. Review the clip before analysis."
        : videoReviewable
          ? videoReviewed
            ? "Model ready. Waiting for the clip duration before analysis."
            : "Model ready. You can review the clip while its duration loads."
          : "Model ready. The video is still loading.";
    }
    updateAnalyzeState();
  } catch (error) {
    modelError = error;
    setModelProgress(0, "Model setup failed.");
    modelStatus.textContent = "Could not prepare the pose model. Check your connection, then retry.";
    modelErrorMessage.textContent = `Details: ${error.message}`;
    modelErrorPanel.hidden = false;
    retryModelButton.disabled = false;
    if (!reviewPanel.hidden) status.textContent = "Analysis is unavailable until model setup succeeds.";
    updateAnalyzeState();
  }
}

function resetAnalysisForNewVideo() {
  latestResults = null;
  latestAnnotatedVideo = null;
  videoReviewed = false;
  resultsPanel.hidden = true;
  progress.value = 0;
  progress.hidden = true;
  exportButton.disabled = true;
  exportVideoButton.disabled = true;
  printButton.disabled = true;
  updateWorkflowProgress();
}

retryModelButton.addEventListener("click", initializePoseLandmarker);
initializePoseLandmarker();

reviewConfirmButton.addEventListener("click", () => {
  if (!videoReviewable) return;
  videoReviewed = true;
  updateAnalyzeState();
  status.textContent = poseLandmarker
    ? videoReady
      ? "Clip reviewed. Analyze it when you are ready."
      : "Clip reviewed. Waiting for the video duration before analysis."
    : modelError
      ? "Clip reviewed. Retry model setup before analyzing."
      : "Clip reviewed. Waiting for the pose model to finish loading.";
  if (!analyzeButton.disabled) analyzeButton.focus();
});

videoFile.addEventListener("change", () => {
  const [file] = videoFile.files;
  if (!file) return;
  resetAnalysisForNewVideo();
  videoSourceName = file.name;
  if (recordedVideoUrl) {
    URL.revokeObjectURL(recordedVideoUrl);
    recordedVideoUrl = null;
  }
  video.src = URL.createObjectURL(file);
  videoReady = false;
  videoReviewable = false;
  reviewPanel.hidden = false;
  status.textContent = modelError ? "Analysis is unavailable until model setup succeeds." : "Loading the video for review...";
  updateAnalyzeState();
});

cameraToggle.addEventListener("click", async () => {
  if (cameraStream) {
    stopCameraPreview();
    cameraStatus.textContent = "Camera preview stopped.";
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraStatus.textContent = "Live camera preview is not supported in this browser. Choose a video file instead.";
    return;
  }
  cameraToggle.disabled = true;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    cameraPreview.srcObject = cameraStream;
    await cameraPreview.play();
    cameraPreviewWrap.classList.add("is-active");
    cameraToggle.textContent = "Stop camera preview";
    recordToggle.disabled = !window.MediaRecorder;
    cameraStatus.textContent = window.MediaRecorder
      ? "Preview active. Check the framing, then start recording when ready."
      : "Preview active, but recording is not supported in this browser. Choose a video file instead.";
  } catch (error) {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    cameraPreview.srcObject = null;
    cameraPreviewWrap.classList.remove("is-active");
    cameraStatus.textContent = `Camera unavailable: ${error.message}. You can choose a video file instead.`;
  } finally {
    cameraToggle.disabled = false;
  }
});

recordToggle.addEventListener("click", () => {
  if (cameraRecorder?.state === "recording") {
    cameraToggle.disabled = true;
    recordToggle.disabled = true;
    cameraStatus.textContent = "Finishing the recording...";
    cameraRecorder.stop();
    return;
  }
  if (!cameraStream || !window.MediaRecorder) return;
  try {
    const mimeTypes = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
    cameraRecorder = new MediaRecorder(cameraStream, mimeType ? { mimeType } : undefined);
    cameraChunks = [];
    cameraRecorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) cameraChunks.push(event.data);
    });
    cameraRecorder.addEventListener("stop", () => {
      const type = cameraRecorder.mimeType || cameraChunks[0]?.type || "video/webm";
      const blob = new Blob(cameraChunks, { type });
      cameraChunks = [];
      cameraRecorder = null;
      stopCameraPreview();
      if (!blob.size) {
        cameraStatus.textContent = "The recording was empty. Try again or choose a video file.";
        return;
      }
      if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
      resetAnalysisForNewVideo();
      recordedVideoUrl = URL.createObjectURL(blob);
      videoSourceName = `camera-recording.${type.includes("mp4") ? "mp4" : "webm"}`;
      videoFile.value = "";
      video.src = recordedVideoUrl;
      videoReady = false;
      videoReviewable = false;
      reviewPanel.hidden = false;
      status.textContent = "Recording ready. Review the clip while the model finishes loading.";
      cameraStatus.textContent = "Recording ready. Review the video below, then analyze it when ready.";
      updateAnalyzeState();
    }, { once: true });
    cameraRecorder.start();
    cameraToggle.disabled = true;
    recordToggle.textContent = "Stop and use recording";
    cameraStatus.textContent = "Recording. Keep the full body in frame; press Stop and use recording when finished.";
  } catch (error) {
    cameraStatus.textContent = `Could not start recording: ${error.message}`;
  }
});

function stopCameraPreview() {
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraPreview.srcObject = null;
  cameraPreviewWrap.classList.remove("is-active");
  cameraToggle.disabled = false;
  cameraToggle.textContent = "Preview camera";
  recordToggle.disabled = true;
  recordToggle.textContent = "Start recording";
}

window.addEventListener("pagehide", () => {
  cameraStream?.getTracks().forEach((track) => track.stop());
});

function updateVideoReadiness() {
  videoReviewable = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
  videoReady = videoReviewable && Number.isFinite(video.duration) && video.duration > 0;
  reviewPanel.hidden = false;
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    const aspectRatio = `${overlay.width} / ${overlay.height}`;
    video.style.aspectRatio = aspectRatio;
    overlay.style.aspectRatio = aspectRatio;
  }
  if (!analysisInProgress && !latestResults) {
    status.textContent = videoReady
      ? poseLandmarker
        ? videoReviewed ? "Clip reviewed. Analyze it when you are ready." : "Clip ready. Review it, then continue to analysis."
        : modelError
          ? "Clip ready. Retry model setup before analyzing."
          : "Video ready. Finishing model setup..."
      : videoReviewable
        ? modelError
          ? "Clip can be reviewed. Retry model setup before analysis."
          : "Clip can be reviewed. Waiting for its duration before analysis."
        : modelError
          ? "Analysis is unavailable until model setup succeeds."
          : "Loading the video for review...";
  }
  updateAnalyzeState();
}

for (const eventName of ["loadedmetadata", "durationchange", "loadeddata", "canplay"]) {
  video.addEventListener(eventName, updateVideoReadiness);
}

video.addEventListener("error", () => {
  videoReady = false;
  videoReviewable = false;
  reviewPanel.hidden = false;
  status.textContent = "This video could not be loaded. Try a different video file or record a new clip.";
  updateAnalyzeState();
});

analyzeButton.addEventListener("click", async () => {
  if (!poseLandmarker || !videoReady || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  analysisInProgress = true;
  analyzeButton.disabled = true;
  analyzeButton.textContent = "Analyzing...";
  latestResults = null;
  resultsPanel.hidden = true;
  progress.hidden = false;
  progress.value = 0;
  updateWorkflowProgress();
  exportButton.disabled = true;
  exportVideoButton.disabled = true;
  const results = [];
  const recorder = createAnnotatedVideoRecorder();
  const framesPerSecond = Number(sampleRate.value);
  const step = 1 / Math.max(1, Math.min(30, framesPerSecond));
  const originalTime = video.currentTime;
  try {
    recorder?.start();
    for (let time = 0; time < video.duration; time += step) {
      await seekTo(time);
      const detection = poseLandmarker.detectForVideo(video, time * 1000);
      const landmarks = detection.landmarks?.[0] ?? null;
      const angles = landmarks ? computeJointAngles(landmarks) : { shoulder: null, elbow: null, knee: null, trunk: null, neck: null };
      const frequency = motionEstimate?.repetitionsPerMinute ?? null;
      const rula = scoreRula(angles, frequency);
      const reba = scoreReba(angles, frequency);
      const posture = postureStatus(rula, reba);
      drawAnnotatedFrame(overlay, video, landmarks, angles, rula, reba);
      results.push({
        timestampSeconds: time,
        poseDetected: Boolean(landmarks),
        angles,
        posture: posture.label,
        rula,
        reba,
      });
      progress.value = Math.min(1, time / video.duration);
      status.textContent = `Analyzing ${Math.round(progress.value * 100)}%...`;
    }
    latestAnnotatedVideo = recorder ? await finishRecording(recorder) : null;
    if (motionCaptureActive) {
      motionEstimate = motionCapture.stop();
      motionCaptureActive = false;
      motionButton.textContent = "Capture phone motion";
      motionStatus.textContent = `${motionEstimate.peakCount} motion peaks; ${motionEstimate.repetitionsPerMinute ?? "insufficient data"} repetitions/minute`;
      applyMotionEstimate(results, motionEstimate.repetitionsPerMinute);
    }
    latestResults = summarize(results, motionEstimate);
    renderSummary(latestResults);
    resultsPanel.hidden = false;
    updateWorkflowProgress();
    exportButton.disabled = false;
    exportVideoButton.disabled = !latestAnnotatedVideo;
    printButton.disabled = false;
    status.textContent = `Finished. ${latestResults.framesWithPose} of ${latestResults.framesAnalyzed} sampled frames contained a pose.`;
    resultsPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    resultsTitle.focus({ preventScroll: true });
  } catch (error) {
    status.textContent = `Analysis failed: ${error.message}`;
  } finally {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    await seekTo(originalTime);
    analysisInProgress = false;
    analyzeButton.textContent = "Analyze video";
    updateAnalyzeState();
  }
});

motionButton.addEventListener("click", async () => {
  if (motionCaptureActive) {
    motionEstimate = motionCapture.stop();
    motionCaptureActive = false;
    motionButton.textContent = "Capture phone motion";
    motionStatus.textContent = `${motionEstimate.peakCount} motion peaks; ${motionEstimate.repetitionsPerMinute ?? "insufficient data"} repetitions/minute`;
    return;
  }
  try {
    await motionCapture.start();
    motionCaptureActive = true;
    motionButton.textContent = "Stop motion capture";
    motionStatus.textContent = "Motion capture active. Keep the phone with the participant while analyzing.";
  } catch (error) {
    motionStatus.textContent = `Motion capture unavailable: ${error.message}`;
  }
});

exportButton.addEventListener("click", () => {
  if (!latestResults) return;
  const blob = new Blob([JSON.stringify(latestResults, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "strain-check-analysis.json";
  document.body.append(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
    link.remove();
  }, 1000);
});

languageSelect.addEventListener("change", () => {
  if (latestResults) renderGuidance(latestResults);
});

printButton.addEventListener("click", () => {
  if (!latestResults) return;
  const reportWindow = window.open("", "_blank");
  if (!reportWindow) {
    status.textContent = "The report window was blocked. Allow pop-ups and try again.";
    return;
  }
  const report = buildPrintableReport(latestResults);
  reportWindow.document.open();
  reportWindow.document.write(report);
  reportWindow.document.close();
  reportWindow.onload = () => {
    reportWindow.focus();
    reportWindow.print();
  };
  window.setTimeout(() => {
    if (!reportWindow.closed) {
      reportWindow.focus();
      reportWindow.print();
    }
  }, 500);
});

exportVideoButton.addEventListener("click", () => {
  if (!latestAnnotatedVideo) {
    status.textContent = "Run Analyze full video first; the annotated download will appear when processing finishes.";
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(latestAnnotatedVideo);
  link.download = "strain-check-annotated.webm";
  document.body.append(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
    link.remove();
  }, 1000);
});

function createAnnotatedVideoRecorder() {
  if (!overlay.captureStream || !window.MediaRecorder) return null;
  const stream = overlay.captureStream(30);
  const mimeTypes = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  const mimeType = mimeTypes.find((candidate) => MediaRecorder.isTypeSupported(candidate));
  return new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
}

function finishRecording(recorder) {
  return new Promise((resolve) => {
    const chunks = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      resolve(chunks.length ? new Blob(chunks, { type: recorder.mimeType || "video/webm" }) : null);
    }, { once: true });
    recorder.stop();
  });
}

function seekTo(time) {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - time) < 0.001) {
      resolve();
      return;
    }
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked);
    video.currentTime = Math.min(Math.max(0, time), video.duration);
  });
}

function summarize(frames, frequency) {
  const complete = frames.filter((frame) => frame.rula.score !== null);
  const rulaAverage = average(complete.map((frame) => frame.rula.score));
  const rebaAverage = average(complete.map((frame) => frame.reba.score));
  const rulaRisk = riskFromAverage(rulaAverage, "RULA");
  const rebaRisk = riskFromAverage(rebaAverage, "REBA");
  const riskLevel = riskRank(rulaRisk) >= riskRank(rebaRisk) ? rulaRisk : rebaRisk;
  const result = {
    sourceFile: videoSourceName ?? videoFile.files[0]?.name ?? "local-video",
    framesAnalyzed: frames.length,
    framesWithPose: frames.filter((frame) => frame.poseDetected).length,
    framesWithCompleteScores: complete.length,
    averageRula: rulaAverage,
    averageReba: rebaAverage,
    rulaRiskLevel: rulaRisk,
    rebaRiskLevel: rebaRisk,
    overallRiskLevel: riskLevel,
    motion: frequency,
    frames,
  };
  result.heatmap = drawHeatmap(heatmap, frames);
  result.guidance = buildGuidance(riskLevel, languageSelect.value);
  return result;
}

function applyMotionEstimate(frames, repetitionsPerMinute) {
  for (const frame of frames) {
    frame.rula = scoreRula(frame.angles, repetitionsPerMinute);
    frame.reba = scoreReba(frame.angles, repetitionsPerMinute);
  }
}

function average(values) {
  return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null;
}

function renderSummary(results) {
  frameCount.textContent = results.framesAnalyzed;
  poseCount.textContent = `${results.framesWithPose}/${results.framesAnalyzed}`;
  rulaValue.textContent = results.averageRula ?? "insufficient data";
  rebaValue.textContent = results.averageReba ?? "insufficient data";
  renderGuidance(results);
}

function renderGuidance(results) {
  const guidance = buildGuidance(results.overallRiskLevel, languageSelect.value);
  results.guidance = guidance;
  guidanceTitle.textContent = guidance.title;
  guidanceMessage.textContent = guidance.message;
  guidanceDisclaimer.textContent = guidance.disclaimer;
}

function riskFromAverage(score, standard) {
  if (score === null) return "insufficient_data";
  if (standard === "RULA") return score <= 2 ? "low" : score <= 4 ? "medium" : score <= 6 ? "high" : "very_high";
  return score <= 1 ? "negligible" : score <= 3 ? "low" : score <= 7 ? "medium" : score <= 10 ? "high" : "very_high";
}

function riskRank(level) {
  return { insufficient_data: 0, negligible: 1, low: 2, medium: 3, high: 4, very_high: 5 }[level] ?? 0;
}

function buildPrintableReport(results) {
  const guidance = results.guidance;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Strain Check report</title><style>body{font:16px Arial;max-width:760px;margin:2rem auto;color:#091a33}h1{color:#0b3568}table{border-collapse:collapse;width:100%}td,th{border:1px solid #a8c6e3;padding:.6rem;text-align:left}.note{background:#e9f3fd;padding:1rem;margin-top:1rem}@media print{button{display:none}}</style></head><body><h1>Strain Check screening report</h1><p>Source: ${escapeHtml(results.sourceFile)}<br>Frames analyzed: ${results.framesAnalyzed}<br>Pose detected: ${results.framesWithPose}/${results.framesAnalyzed}</p><table><tr><th>Measure</th><th>Result</th><th>Risk level</th></tr><tr><td>RULA</td><td>${results.averageRula ?? "insufficient data"}</td><td>${results.rulaRiskLevel}</td></tr><tr><td>REBA</td><td>${results.averageReba ?? "insufficient data"}</td><td>${results.rebaRiskLevel}</td></tr></table><div class="note"><h2>${guidance.title}</h2><p>${guidance.message}</p><p>${guidance.disclaimer}</p></div><p>Generated locally in the browser. Prototype screening only; not formal workplace-safety advice.</p></body></html>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}
