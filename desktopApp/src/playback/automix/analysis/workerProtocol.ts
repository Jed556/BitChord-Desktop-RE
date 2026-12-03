// From AutoMix (https://github.com/heydavidf/automix), Copyright (C) 2026 David Finnegan.
// AGPL-3.0-only: see ./LICENSE and ./NOTICE.md in playback/automix.

import type { BeatModel } from '../modelChoices';
import type { PreparedAnalysisAudio } from './preparePcm';
import type { BeatSide, LocalGrid, VocalWindow } from './types';
import type { MixWaveform } from './waveform';

export interface AnalyzeRequest {
  type: 'analyze';
  fileKey: string;
  samples: Float32Array;
  sampleRate: number;
}

export interface ModelRequest {
  type: 'models';
  fileKey: string;
  beatModel: BeatModel;
  threads: number;
  result: NonNullable<AnalyzeResponse['result']>;
  beatWindows: PreparedAnalysisAudio['beatWindows'];
  vocalWindows: PreparedAnalysisAudio['vocalWindows'];
}

export interface AnalyzeResponse {
  type: 'result' | 'error' | 'progress';
  fileKey: string;
  message?: string;
  result?: {
    bpm: number | null;
    beatIntervalSec: number | null;
    firstDownbeatSec: number | null;
    gridConfidence: number;
    camelot: { num: number; letter: 'A' | 'B' } | null;
    keyName: string | null;
    keyConfidence: number;
    energy: number;
    energyCurve: number[];
    waveform?: MixWaveform;
    introEndSec: number | null;
    outroStartSec: number | null;
    tailGrid: LocalGrid | null;
    headBeats: BeatSide | null;
    tailBeats: BeatSide | null;
    vocals: VocalWindow[];
  };
}
