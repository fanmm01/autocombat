type Motif = 'slash' | 'bolt' | 'flare' | 'frost' | 'blood' | 'flower' | 'ward' | 'summon' |
  'star' | 'leaf' | 'wing' | 'moon' | 'rift' | 'cake' | 'pixel' | 'city' | 'sun' | 'vines';
export type SkillVfx = readonly [Motif, string, number, 'line' | 'fan' | 'area' | 'self'];

export const signatures = {
  'Y1-S002': ['slash', '#b84427', 2, 'line'],
  'Y2-S001': ['flare', '#ce521c', 3, 'line'],
  'Y3-S002': ['ward', '#80592e', 3, 'self'],
  'Y4-S001': ['star', '#8860ab', 4, 'line'],
  'Y5-S002': ['blood', '#a01754', 3, 'line'],
  'Y6-S003': ['frost', '#16748d', 3, 'line'],
  'Y7-S003': ['flower', '#a94878', 6, 'area'],
  'Y8-S001': ['cake', '#ae5265', 3, 'self'],
  'Y8-S004': ['cake', '#27816f', 4, 'fan'],
  'Y8-S007': ['cake', '#7950ad', 5, 'fan'],
  'Y9-S004': ['leaf', '#65734f', 6, 'self'],
  'Y9-S002': ['leaf', '#387849', 3, 'line'],
  'Y9-S006': ['slash', '#64524f', 3, 'line'],
  'Y10-S004': ['wing', '#309483', 4, 'fan'],
  'Y10-S003': ['vines', '#397e52', 4, 'area'],
  'Y11-S002': ['slash', '#372f58', 5, 'area'],
  'Y12-S001': ['rift', '#674ca4', 3, 'line'],
  'Y12-S004': ['rift', '#4a69a7', 5, 'area'],
  'Y13-S004': ['ward', '#285d99', 4, 'self'],
  'Y14-S007': ['pixel', '#973a8e', 2, 'line'],
  'Y14-S005': ['pixel', '#9c5234', 5, 'fan'],
  'Y14-S014': ['slash', '#527aaa', 3, 'fan'],
  'Y14-S015': ['slash', '#8b4d34', 4, 'line'],
  'Y14-S018': ['wing', '#225fb4', 5, 'line'],
  'Y15-S001': ['flare', '#a63a25', 6, 'area'],
  'Y15-S003': ['flare', '#c15730', 2, 'line'],
  'Y16-S002': ['moon', '#526a9d', 6, 'fan'],
  'Y16-S010': ['bolt', '#593f9b', 4, 'line'],
  'Y16-S011': ['city', '#405d9d', 5, 'area'],
  'Y16-S012': ['moon', '#654ba3', 5, 'line'],
  'Y17-S011': ['blood', '#9f233d', 4, 'line'],
  'Y18-S001': ['flower', '#a65279', 5, 'area'],
  'Y18-S002': ['sun', '#957017', 5, 'area'],
  'Y18-S003': ['leaf', '#a5532d', 7, 'area'],
  'Y18-S004': ['frost', '#365ea2', 6, 'area'],
  'Y19-S002': ['leaf', '#b45623', 2, 'line'],
  'Y19-S004': ['sun', '#b24130', 7, 'area'],
  'Y60-S001': ['frost', '#49969d', 7, 'area'],
} satisfies Record<string, SkillVfx>;

const forms: Record<string, string> = {
  'Y14-S005': '1', 'Y14-S007': '1', 'Y14-S014': '2:swift', 'Y14-S015': '2:brave', 'Y14-S018': '3',
};

export function signatureFor(skill?: string | null, form = ''): SkillVfx | undefined {
  if (!skill || !Object.prototype.hasOwnProperty.call(signatures, skill)) return;
  const required = forms[skill];
  if (required && form !== required && form.split(':')[0] !== required) return;
  return signatures[skill as keyof typeof signatures];
}
