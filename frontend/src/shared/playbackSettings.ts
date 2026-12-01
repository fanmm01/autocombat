export const PLAYBACK_SPEEDS = [1, 2, 4] as const;
export type PlaybackSpeed = typeof PLAYBACK_SPEEDS[number];
export const DEFAULT_COMBAT_SPEED: PlaybackSpeed = 2;
export const TOURNAMENT_SIMULATION_MODES = [
  { value: 'direct', label: '直接模拟', game: 'game', playoffs: 'playoffs' },
  { value: 'turn', label: '逐回合模拟', game: 'turn_game', playoffs: 'turn_playoffs' },
] as const;
export type TournamentSimulationMode = typeof TOURNAMENT_SIMULATION_MODES[number]['value'];
