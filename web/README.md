# Week 8 browser pose foundation

`index.html`, `app.js`, `angles.js`, and `scoring.js` provide the Week 8 browser-port implementation.

The page:

- installs the pose model automatically on first open with download progress;
- uses MediaPipe Pose Landmarker Full for better landmark quality while remaining practical on phones;
- lets a user select a local video or start an explicit live camera preview with framing guidance and recording controls;
- records camera video without audio after permission is granted; camera recordings remain in the browser and use the existing analysis flow;
- guides users through model preparation, capture/selection, clip review, analysis, and results; model setup errors include a retry action;
- enables clip review as soon as a frame is playable, while analysis waits for finite duration metadata;
- loads MediaPipe Tasks Vision in the browser;
- samples a full local video timeline with Pose Landmarker;
- calculates browser-side joint angles;
- produces browser-side prototype RULA/REBA summaries;
- draws a green/red skeleton overlay with angle labels and posture status;
- exports the sampled results as JSON;
- exports the annotated canvas as a WebM video;
- captures optional phone motion with the DeviceMotion API and estimates repetition frequency;
- shows a body-region heatmap and plain-language guidance in English, Spanish, and Hindi;
- prints or saves a local screening report through the browser print dialog;
- reports how many landmarks were detected;
- does not upload the video to a server.

Serve the `web` folder from a local HTTP server because browser modules and model loading are restricted when opening a file directly. For example, from `codebase`:

```powershell
py -m http.server 8000 --directory web
```

Open `http://localhost:8000` on the development computer and follow the on-page steps: prepare the model, record or select a clip, review it, confirm the review, analyze, and inspect results. Camera access starts only after the user selects **Preview camera**. Select **Stop and use recording** to finish; the clip loads in the review player. No audio is recorded, and the camera stream stops after recording. Keep clips short to avoid using excessive device memory. Start with 10 frames/second for a short pilot clip. To test the camera on a separate phone, use the deployed HTTPS site; browsers require a secure context for camera access.

When analysis finishes, **Download annotated video** saves a WebM containing the video, skeleton, detected angles, and per-frame posture status. Green means the current prototype thresholds classify the posture as okay; red means it should be reviewed; amber means pose data was insufficient.

This is a browser prototype. The scoring logic is intentionally labeled prototype screening and is not formal workplace-safety advice.
