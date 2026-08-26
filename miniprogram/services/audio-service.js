const { createMedia } = require("../domain/record");
const { saveTempFile } = require("./media-service");
const { RECORDING_MAX_DURATION_MS } = require("../config");

let recorder;
let recordingPromise;
let recordingResolver;
let recordingRejecter;
let recordingStateListener;

function clearRecording() {
  recordingPromise = null;
  recordingResolver = null;
  recordingRejecter = null;
  recordingStateListener = null;
}

function notifyRecordingState(state, message) {
  if (recordingStateListener) recordingStateListener(state, message);
}

function manager() {
  if (recorder) return recorder;
  if (typeof wx === "undefined" || !wx.getRecorderManager) {
    const error = new Error("当前环境不支持录音");
    error.code = "WX_API_UNAVAILABLE";
    throw error;
  }
  recorder = wx.getRecorderManager();
  recorder.onStop(async (result) => {
    if (!recordingResolver) return;
    const resolve = recordingResolver;
    const media = createMedia("audio", {
      localPath: result.tempFilePath,
      duration: Math.round(Number(result.duration || 0) / 1000),
      transcriptStatus: "pending",
      saveStatus: "saving",
    });
    try {
      media.localPath = await saveTempFile(result.tempFilePath, media.mediaId);
      media.saveStatus = "saved";
      resolve(media);
    } catch (error) {
      media.saveStatus = "failed";
      resolve(media);
    } finally {
      clearRecording();
    }
  });
  recorder.onError((error) => {
    if (recordingRejecter) recordingRejecter(error);
    clearRecording();
  });
  if (recorder.onPause) {
    recorder.onPause(() => notifyRecordingState("paused", "录音已暂停，可继续或结束并保留"));
  }
  if (recorder.onResume) {
    recorder.onResume(() => notifyRecordingState("running", "录音已继续"));
  }
  if (recorder.onInterruptionBegin) {
    recorder.onInterruptionBegin(() => notifyRecordingState("paused", "录音被系统中断并已暂停"));
  }
  if (recorder.onInterruptionEnd) {
    recorder.onInterruptionEnd(() => notifyRecordingState("paused", "系统中断已结束，请手工继续或结束录音"));
  }
  return recorder;
}

function startRecording(onStateChange) {
  if (recordingPromise) throw new Error("已有录音正在进行");
  const target = manager();
  recordingStateListener = typeof onStateChange === "function" ? onStateChange : null;
  recordingPromise = new Promise((resolve, reject) => {
    recordingResolver = resolve;
    recordingRejecter = reject;
  });
  try {
    target.start({
      duration: RECORDING_MAX_DURATION_MS,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: "mp3",
    });
  } catch (error) {
    clearRecording();
    throw error;
  }
  return recordingPromise;
}

function pauseRecording() {
  manager().pause();
}

function resumeRecording() {
  manager().resume();
}

function stopRecording() {
  if (!recordingPromise) return Promise.reject(new Error("当前没有正在录制的音频"));
  const result = recordingPromise;
  try {
    manager().stop();
  } catch (error) {
    if (recordingRejecter) recordingRejecter(error);
    clearRecording();
  }
  return result;
}

function markTranscript(media, transcript) {
  return {
    ...media,
    transcript: String(transcript || ""),
    transcriptStatus: "edited",
  };
}

function retryTranscript(media) {
  return {
    ...media,
    transcriptStatus: "pending",
  };
}

function playAudio(localPath, onError) {
  if (typeof wx === "undefined" || !wx.createInnerAudioContext) {
    throw new Error("当前环境不支持音频播放");
  }
  const context = wx.createInnerAudioContext();
  context.src = localPath;
  if (context.onError) {
    context.onError((error) => {
      context.destroy();
      if (onError) onError(error);
    });
  }
  if (context.onEnded) context.onEnded(() => context.destroy());
  context.play();
  return context;
}

module.exports = {
  startRecording,
  pauseRecording,
  resumeRecording,
  stopRecording,
  markTranscript,
  retryTranscript,
  playAudio,
};
