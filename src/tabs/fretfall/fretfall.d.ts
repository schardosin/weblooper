// Types for the parts of @fretfall/player (plain ES modules, no types) that weblooper imports.
declare module '@fretfall/player/highway.js' {
  export function drawHighway(canvas: HTMLCanvasElement, arr: any, now: number, theme: any, cam: Record<string, any>): void
  export const lookAhead: (view: { drawDistance?: number; noteSpeed?: number }) => number
}
declare module '@fretfall/player/music.js' {
  export const tempoMap: (...a: any[]) => any
  export const tickToMs: (...a: any[]) => any
  export const markRepeats: (...a: any[]) => any
  export const annotate: (...a: any[]) => any
  export const markArpeggios: (...a: any[]) => any
  export const DRUM_PIECES: readonly { piece: string; label: string; midi: number[] }[]
  export function drumPiece(midi: number): string
  export function drumLanes(pieces: Iterable<string>): { piece: string; label: string }[]
  export function gp7Drum(articulation: number): number
}
declare module '@fretfall/player/fingering.js' {
  export function suggestPositions(notes: any[]): { anchors: any[]; fingers: Map<any, number> }
  export function fingerFor(fret: number, position: number): number
}
declare module '@fretfall/player/themes.js' {
  export function theme(style: any): any
  export const DEFAULT_STYLE: any
  export const COLORS: any
}
