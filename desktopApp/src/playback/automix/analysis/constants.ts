// Shared with the coordinator without importing ONNX into the UI thread.
export const BEAT_SR = 22050;
export const VOCAL_SR = 44100;
export const VOCAL_FFT = 4096;
export const VOCAL_HOP = 1024;
/** The vocal model's fixed input width, ~22.3 seconds. */
export const VOCAL_FRAMES = 960;
export const VOCAL_WINDOW_SEC = ((VOCAL_FRAMES - 2) * VOCAL_HOP) / VOCAL_SR;
