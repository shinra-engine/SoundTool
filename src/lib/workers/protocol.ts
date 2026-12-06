// Messages between the page and the analysis worker.
import type { AnalysisParams, MidiNote, TranscribeOptions } from '$lib/sound-core/sound-core';

export interface ChordSegment {
	f0: number;
	f1: number;
	name: string | null;
}

export type WorkerRequest =
	| { type: 'init'; wasmUrl: string }
	| {
			type: 'analyze';
			id: number;
			pcm: Int16Array;
			channels: number;
			sr: number;
			plane: number;
			params: AnalysisParams;
	  }
	| { type: 'tempo' }
	| { type: 'chords'; bpm: number; offsetMs: number; beatsPerChord: number }
	| { type: 'transcribe'; options: TranscribeOptions }
	| { type: 'tap'; taps: number[]; audioSpectrum?: Float64Array; beats: number };

export type WorkerResponse =
	| { type: 'ready'; version: number }
	| { type: 'rows'; id: number; t0: number; rows: Uint16Array }
	| { type: 'analyzed'; id: number; params: AnalysisParams }
	| { type: 'tempo'; bpm: number; offsetMs: number; spectrum: Float64Array }
	| { type: 'chords'; chords: ChordSegment[] }
	| { type: 'notes'; notes: MidiNote[] }
	| { type: 'tap'; result: { bpm: number; offsetMs: number; tapBpm: number } | null }
	| { type: 'error'; message: string };
