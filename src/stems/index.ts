export * from './types'
export { StemPlayer } from './stem-player'
export type { StemTrack, StemState, StemPlayerEvent } from './stem-player'
export { createStemMixerUI } from './mixer-ui'
export {
  createBestStemEngine,
  createFallbackStemEngine,
  hasMinimumBrowserCapabilities,
  engineModelId,
  resetStemEngineForTests,
  RoformerEngine,
  DemucsRsEngine,
  BROWSER_MODEL_ROFORMER,
  BROWSER_MODEL_DEMUCS,
} from './engine'
export { separateWithRoformer, isRoformerSupported, getRoformerModelLabel } from './roformer-adapter'
export { separateWithDemucsRs, isDemucsRsSupported, getDemucsRsModelLabel, getDemucsRsModelUrl } from './demucs-rs-adapter'
export type { DemucsRsModel } from './demucs-rs-adapter'

// Persistence (OPFS + localStorage manifest)
export {
  saveStemSession,
  loadStemSession,
  listStemSessions,
  deleteStemSession,
  findStemSessionForYouTubeVideo,
  findStemSessionByYouTubeTitle,
  updateStemSessionPresets,
  updateStemSessionMix,
  updateStemSessionLyricTrack,
  updateStemSessionStructure,
  updateStemSessionTabSheet,
  saveStemSessionTabFile,
  loadStemSessionTabFile,
  deleteStemSessionTabFile,
  type StemSessionMeta,
  addStemsToSession,
  loadSessionStemPcm,
} from './persistence'

// Local CLI (uvx) job helpers — Drive handoff for native Demucs on the user's machine
export {
  WEBLOOPER_STEMS_CLI_VERSION,
  WEBLOOPER_STEMS_PACKAGE,
  WEBLOOPER_STEMS_UVX_FROM,
  buildLocalCliJob,
  encodeJobPayload,
  formatUvxCommand,
  detectHostOs,
  getUvInstallCommand,
  getLocalCliUiCopy,
  UV_INSTALL_COMMAND,
  type LocalCliJobPayload,
  type HostOs,
} from './local-cli'

// Browser separation: BS-RoFormer SW (WebGPU) with demucs-rs htdemucs_6s as fallback.
export { hasGuitarSplit, sumAudioBuffers, guitarStemForTabs } from './guitar-split'
