export type ThemeId =
  | 'starlight'
  | 'obsidian'
  | 'ivory'
  | 'mist_gray'
  | 'sky_blue'
  | 'sage_green'
  | 'sakura_pink';

export const THEME_STORAGE_KEY = 'minigame-theme-v1';

export const THEME_ORDER: readonly ThemeId[] = [
  'starlight',
  'obsidian',
  'ivory',
  'mist_gray',
  'sky_blue',
  'sage_green',
  'sakura_pink',
];

export interface PaletteColors {
  bgDeep: string;
  bgPanel: string;
  bgCard: string;
  bgCardHover: string;
  bgInput: string;
  border: string;
  borderBright: string;
  gold: string;
  goldSoft: string;
  violet: string;
  violetDark: string;
  cyan: string;
  rose: string;
  emerald: string;
  amber: string;
  textMain: string;
  textSub: string;
  textMuted: string;
}

export interface ThemeBoardSurfaces {
  frameBorder: string;
  cellLight: string;
  cellDark: string;
  cellBorder: string;
  wall: string;
  wallBevelTop: string;
  wallBevelBottom: string;
  wallHatch: string;
  cover: string;
  coverAccent: string;
  leyline: string;
  leylineRing: string;
  zone: string;
  deployLight: string;
  deployDark: string;
  deployBorder: string;
  deployDivider: string;
  terrainTag: string;
}

export interface ThemeSurfaces {
  backdropTop: string;
  backdropBottom: string;
  backdropGlowAlpha: number;
  showBackdropStars: boolean;
  topbarBg: string;
  topbarBorder: string;
  topbarSheen: string;
  glassFill: string;
  glassFillSolid: string;
  glassFillMuted: string;
  glassBorder: string;
  glassTopGlow: string;
  scrim: string;
  scrimLight: string;
  cardGradTop: string;
  cardGradMid: string;
  cardGradBottom: string;
  edgeFadeRgb: string;
  disabledBg: string;
  disabledBorder: string;
  disabledText: string;
  disabledSub: string;
  toastBg: string;
  dockBg: string;
  dockActiveBg: string;
  subButtonBg: string;
  orbShadow: string;
  orbDisabledTop: string;
  orbDisabledEnd: string;
  orbBodyMid: string;
  orbBodyActiveMid: string;
  orbBodyEnd: string;
  orbSpecular: string;
  orbInnerRim: string;
  orbTextStroke: string;
  orbCooldownMask: string;
  orbBadgeBg: string;
  badgeBg: string;
  badgeSummonBg: string;
  badgeIconColor: string;
  scrollTrack: string;
  divider: string;
  subtleFill: string;
  subtleFillAlt: string;
  onAccent: string;
  activeTabBg: string;
  activeTabText: string;
  ribbonMid: string;
  ribbonEdge: string;
  portraitScrimRgb: string;
  accentSoftText: string;
  board: ThemeBoardSurfaces;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  shortName: string;
  swatch: string;
  swatchSecondary: string;
  swatchAccent: string;
  isLight: boolean;
  palette: PaletteColors;
  surfaces: ThemeSurfaces;
}

const DARK_ORB_COMMON = {
  orbShadow: 'rgba(4, 6, 16, 0.48)',
  orbDisabledTop: '#1e243b',
  orbDisabledEnd: '#111526',
  orbBodyMid: '#1b223d',
  orbBodyActiveMid: '#2b244e',
  orbBodyEnd: '#12172b',
  orbSpecular: 'rgba(255, 255, 255, 0.20)',
  orbInnerRim: 'rgba(255, 255, 255, 0.10)',
  orbTextStroke: 'rgba(8, 11, 24, 0.88)',
  orbCooldownMask: 'rgba(7, 10, 22, 0.68)',
  orbBadgeBg: '#141a33',
};

function buildLightSurfaces(opts: {
  bgDeep: string;
  bgPanel: string;
  bgCard: string;
  bgCardHover: string;
  border: string;
  borderBright: string;
  edgeFadeRgb: string;
  topbarBg: string;
  glassFill: string;
  glassFillSolid: string;
  glassFillMuted: string;
  cardGradTop: string;
  cardGradMid: string;
  cardGradBottom: string;
  violet: string;
  violetDark: string;
  boardLight: string;
  boardDark: string;
  boardWall: string;
  boardCover: string;
  boardLeyline: string;
  boardZone: string;
  boardDeployLight: string;
  boardDeployDark: string;
}): ThemeSurfaces {
  return {
    backdropTop: opts.bgDeep,
    backdropBottom: opts.bgDeep,
    backdropGlowAlpha: 0,
    showBackdropStars: false,
    topbarBg: opts.topbarBg,
    topbarBorder: opts.border,
    topbarSheen: '#ffffff',
    glassFill: opts.glassFill,
    glassFillSolid: opts.glassFillSolid,
    glassFillMuted: opts.glassFillMuted,
    glassBorder: hexToRgba(opts.borderBright, 0.65),
    glassTopGlow: 'rgba(255, 255, 255, 0.72)',
    scrim: 'rgba(18, 22, 34, 0.44)',
    scrimLight: 'rgba(18, 22, 34, 0.28)',
    cardGradTop: opts.cardGradTop,
    cardGradMid: opts.cardGradMid,
    cardGradBottom: opts.cardGradBottom,
    edgeFadeRgb: opts.edgeFadeRgb,
    disabledBg: opts.bgCard,
    disabledBorder: opts.border,
    disabledText: '#8c92a4',
    disabledSub: '#9ca2b2',
    toastBg: opts.glassFillSolid,
    dockBg: opts.glassFillSolid,
    dockActiveBg: opts.bgCard,
    subButtonBg: opts.bgCard,
    orbShadow: 'rgba(24, 30, 48, 0.16)',
    orbDisabledTop: opts.bgCard,
    orbDisabledEnd: opts.bgDeep,
    orbBodyMid: opts.bgPanel,
    orbBodyActiveMid: opts.bgCardHover,
    orbBodyEnd: opts.bgCard,
    orbSpecular: 'rgba(255, 255, 255, 0.65)',
    orbInnerRim: 'rgba(255, 255, 255, 0.45)',
    orbTextStroke: 'rgba(255, 255, 255, 0.86)',
    orbCooldownMask: 'rgba(24, 30, 46, 0.56)',
    orbBadgeBg: opts.bgPanel,
    badgeBg: opts.bgPanel,
    badgeSummonBg: opts.bgCard,
    badgeIconColor: '#2a3044',
    scrollTrack: hexToRgba(opts.borderBright, 0.34),
    divider: hexToRgba(opts.borderBright, 0.42),
    subtleFill: 'rgba(24, 32, 56, 0.045)',
    subtleFillAlt: 'rgba(24, 32, 56, 0.075)',
    onAccent: '#ffffff',
    activeTabBg: opts.violetDark,
    activeTabText: '#ffffff',
    ribbonMid: opts.glassFillSolid,
    ribbonEdge: `rgba(${opts.edgeFadeRgb}, 0)`,
    portraitScrimRgb: opts.edgeFadeRgb,
    accentSoftText: opts.violet,
    board: {
      frameBorder: hexToRgba(opts.borderBright, 0.72),
      cellLight: opts.boardLight,
      cellDark: opts.boardDark,
      cellBorder: hexToRgba(opts.borderBright, 0.46),
      wall: opts.boardWall,
      wallBevelTop: 'rgba(255, 255, 255, 0.48)',
      wallBevelBottom: 'rgba(28, 34, 48, 0.22)',
      wallHatch: 'rgba(42, 52, 74, 0.34)',
      cover: opts.boardCover,
      coverAccent: 'rgba(11, 117, 109, 0.56)',
      leyline: opts.boardLeyline,
      leylineRing: 'rgba(99, 71, 190, 0.52)',
      zone: opts.boardZone,
      deployLight: opts.boardDeployLight,
      deployDark: opts.boardDeployDark,
      deployBorder: 'rgba(38, 106, 188, 0.55)',
      deployDivider: 'rgba(11, 117, 109, 0.68)',
      terrainTag: 'rgba(30, 38, 54, 0.62)',
    },
  };
}

export const THEME_DEFINITIONS: Readonly<Record<ThemeId, ThemeDefinition>> = {
  starlight: {
    id: 'starlight',
    name: '星夜（默认）',
    shortName: '星夜',
    swatch: '#161b30',
    swatchSecondary: '#0e1120',
    swatchAccent: '#9c86ec',
    isLight: false,
    palette: {
      bgDeep: '#0e1120',
      bgPanel: '#161b30',
      bgCard: '#1e2540',
      bgCardHover: '#262f52',
      bgInput: '#111629',
      border: '#323c62',
      borderBright: '#58679d',
      gold: '#f4c86a',
      goldSoft: '#b89448',
      violet: '#9c86ec',
      violetDark: '#6b53c4',
      cyan: '#5ce1d0',
      rose: '#f16c8d',
      emerald: '#48d68d',
      amber: '#f59e0b',
      textMain: '#f1f4ff',
      textSub: '#aab4d6',
      textMuted: '#737ea6',
    },
    surfaces: {
      backdropTop: '#12162d',
      backdropBottom: '#0b0e1b',
      backdropGlowAlpha: 1,
      showBackdropStars: true,
      topbarBg: 'rgba(19, 24, 46, 0.94)',
      topbarBorder: 'rgba(104, 124, 186, 0.35)',
      topbarSheen: '#b8c8ff',
      glassFill: 'rgba(20, 26, 48, 0.92)',
      glassFillSolid: 'rgba(18, 23, 44, 0.98)',
      glassFillMuted: 'rgba(15, 20, 38, 0.88)',
      glassBorder: 'rgba(98, 118, 178, 0.36)',
      glassTopGlow: 'rgba(255, 255, 255, 0.06)',
      scrim: 'rgba(6, 8, 16, 0.82)',
      scrimLight: 'rgba(6, 8, 16, 0.62)',
      cardGradTop: '#1d2442',
      cardGradMid: '#161c34',
      cardGradBottom: '#11162a',
      edgeFadeRgb: '11, 14, 27',
      disabledBg: '#121626',
      disabledBorder: '#252c44',
      disabledText: '#5b6482',
      disabledSub: '#4d5673',
      toastBg: 'rgba(18, 22, 42, 0.95)',
      dockBg: 'rgba(20, 25, 46, 0.92)',
      dockActiveBg: 'rgba(30, 26, 58, 0.92)',
      subButtonBg: 'rgba(30, 37, 64, 0.84)',
      ...DARK_ORB_COMMON,
      badgeBg: '#181e36',
      badgeSummonBg: '#13182e',
      badgeIconColor: '#f4f6ff',
      scrollTrack: 'rgba(88, 103, 157, 0.28)',
      divider: 'rgba(156, 134, 236, 0.16)',
      subtleFill: 'rgba(255, 255, 255, 0.03)',
      subtleFillAlt: 'rgba(255, 255, 255, 0.06)',
      onAccent: '#ffffff',
      activeTabBg: '#6b53c4',
      activeTabText: '#f4c86a',
      ribbonMid: 'rgba(32, 24, 62, 0.92)',
      ribbonEdge: 'rgba(20, 18, 44, 0)',
      portraitScrimRgb: '14, 18, 36',
      accentSoftText: '#c8c0f4',
      board: {
        frameBorder: 'rgba(98, 120, 184, 0.45)',
        cellLight: '#18203a',
        cellDark: '#141a31',
        cellBorder: 'rgba(54, 68, 108, 0.48)',
        wall: '#2b334f',
        wallBevelTop: 'rgba(255, 255, 255, 0.08)',
        wallBevelBottom: 'rgba(6, 8, 18, 0.35)',
        wallHatch: 'rgba(136, 152, 204, 0.28)',
        cover: '#1c3748',
        coverAccent: 'rgba(92, 225, 208, 0.35)',
        leyline: '#2e2254',
        leylineRing: 'rgba(182, 148, 255, 0.36)',
        zone: '#322755',
        deployLight: '#1e2c52',
        deployDark: '#192547',
        deployBorder: 'rgba(84, 134, 214, 0.52)',
        deployDivider: 'rgba(92, 225, 208, 0.55)',
        terrainTag: 'rgba(255, 255, 255, 0.42)',
      },
    },
  },

  obsidian: {
    id: 'obsidian',
    name: '曜石黑',
    shortName: '纯黑',
    swatch: '#111216',
    swatchSecondary: '#070709',
    swatchAccent: '#f2c45e',
    isLight: false,
    palette: {
      bgDeep: '#070709',
      bgPanel: '#111216',
      bgCard: '#1a1c22',
      bgCardHover: '#242730',
      bgInput: '#0c0d10',
      border: '#2e313d',
      borderBright: '#52576b',
      gold: '#f2c45e',
      goldSoft: '#b89240',
      violet: '#a48ef2',
      violetDark: '#6d54c8',
      cyan: '#59dfd0',
      rose: '#f16c8d',
      emerald: '#48d68d',
      amber: '#f59e0b',
      textMain: '#f3f4f8',
      textSub: '#b4b9c8',
      textMuted: '#808699',
    },
    surfaces: {
      backdropTop: '#070709',
      backdropBottom: '#070709',
      backdropGlowAlpha: 0,
      showBackdropStars: false,
      topbarBg: 'rgba(14, 15, 19, 0.96)',
      topbarBorder: 'rgba(82, 87, 107, 0.40)',
      topbarSheen: '#d6dae8',
      glassFill: 'rgba(17, 18, 22, 0.94)',
      glassFillSolid: 'rgba(15, 16, 20, 0.98)',
      glassFillMuted: 'rgba(12, 13, 17, 0.90)',
      glassBorder: 'rgba(82, 87, 107, 0.42)',
      glassTopGlow: 'rgba(255, 255, 255, 0.06)',
      scrim: 'rgba(0, 0, 0, 0.84)',
      scrimLight: 'rgba(0, 0, 0, 0.66)',
      cardGradTop: '#191b21',
      cardGradMid: '#13151a',
      cardGradBottom: '#0d0e12',
      edgeFadeRgb: '7, 7, 9',
      disabledBg: '#101115',
      disabledBorder: '#23252e',
      disabledText: '#5e6374',
      disabledSub: '#4e5363',
      toastBg: 'rgba(14, 15, 20, 0.96)',
      dockBg: 'rgba(17, 18, 23, 0.94)',
      dockActiveBg: 'rgba(27, 24, 42, 0.95)',
      subButtonBg: 'rgba(26, 28, 36, 0.90)',
      ...DARK_ORB_COMMON,
      orbDisabledTop: '#191b22',
      orbDisabledEnd: '#0d0e12',
      orbBodyMid: '#181a21',
      orbBodyActiveMid: '#282342',
      orbBodyEnd: '#0e1015',
      orbBadgeBg: '#121318',
      badgeBg: '#14161c',
      badgeSummonBg: '#101218',
      badgeIconColor: '#f3f4f8',
      scrollTrack: 'rgba(92, 97, 118, 0.30)',
      divider: 'rgba(164, 142, 242, 0.16)',
      subtleFill: 'rgba(255, 255, 255, 0.03)',
      subtleFillAlt: 'rgba(255, 255, 255, 0.06)',
      onAccent: '#ffffff',
      activeTabBg: '#6d54c8',
      activeTabText: '#f2c45e',
      ribbonMid: 'rgba(22, 20, 32, 0.94)',
      ribbonEdge: 'rgba(7, 7, 9, 0)',
      portraitScrimRgb: '10, 10, 14',
      accentSoftText: '#d0c8f6',
      board: {
        frameBorder: 'rgba(86, 92, 114, 0.50)',
        cellLight: '#16181f',
        cellDark: '#101217',
        cellBorder: 'rgba(52, 56, 70, 0.55)',
        wall: '#262933',
        wallBevelTop: 'rgba(255, 255, 255, 0.08)',
        wallBevelBottom: 'rgba(0, 0, 0, 0.45)',
        wallHatch: 'rgba(138, 144, 166, 0.30)',
        cover: '#162c35',
        coverAccent: 'rgba(89, 223, 208, 0.38)',
        leyline: '#271e42',
        leylineRing: 'rgba(182, 148, 255, 0.38)',
        zone: '#2b2244',
        deployLight: '#19243b',
        deployDark: '#131c30',
        deployBorder: 'rgba(84, 134, 214, 0.52)',
        deployDivider: 'rgba(89, 223, 208, 0.58)',
        terrainTag: 'rgba(255, 255, 255, 0.46)',
      },
    },
  },

  ivory: {
    id: 'ivory',
    name: '乳白',
    shortName: '乳白',
    swatch: '#f5f0e4',
    swatchSecondary: '#fcfaf4',
    swatchAccent: '#9c5f04',
    isLight: true,
    palette: {
      bgDeep: '#f5f0e4',
      bgPanel: '#fcfaf4',
      bgCard: '#eee7d8',
      bgCardHover: '#e5dcc8',
      bgInput: '#ffffff',
      border: '#d6ccb8',
      borderBright: '#a99e89',
      gold: '#9c5f04',
      goldSoft: '#7f5110',
      violet: '#5e43b8',
      violetDark: '#4d35a1',
      cyan: '#0b756d',
      rose: '#bf2c55',
      emerald: '#127644',
      amber: '#a85304',
      textMain: '#28231d',
      textSub: '#51493f',
      textMuted: '#6d6457',
    },
    surfaces: buildLightSurfaces({
      bgDeep: '#f5f0e4',
      bgPanel: '#fcfaf4',
      bgCard: '#eee7d8',
      bgCardHover: '#e5dcc8',
      border: '#d6ccb8',
      borderBright: '#a99e89',
      edgeFadeRgb: '245, 240, 228',
      topbarBg: 'rgba(252, 250, 244, 0.96)',
      glassFill: 'rgba(252, 250, 244, 0.94)',
      glassFillSolid: 'rgba(253, 251, 246, 0.99)',
      glassFillMuted: 'rgba(242, 236, 224, 0.92)',
      cardGradTop: '#fdfbf6',
      cardGradMid: '#f7f2e8',
      cardGradBottom: '#efe8da',
      violet: '#5e43b8',
      violetDark: '#4d35a1',
      boardLight: '#f2ecdf',
      boardDark: '#e7dfd0',
      boardWall: '#cfc5b2',
      boardCover: '#d2e5df',
      boardLeyline: '#e4dcf2',
      boardZone: '#e6ddf4',
      boardDeployLight: '#dce8f6',
      boardDeployDark: '#cfe0f1',
    }),
  },

  mist_gray: {
    id: 'mist_gray',
    name: '雾灰',
    shortName: '雾灰',
    swatch: '#e4e7ec',
    swatchSecondary: '#f2f4f7',
    swatchAccent: '#5940b6',
    isLight: true,
    palette: {
      bgDeep: '#e4e7ec',
      bgPanel: '#f2f4f7',
      bgCard: '#d9dfe8',
      bgCardHover: '#ced6e2',
      bgInput: '#f8f9fb',
      border: '#bfc7d4',
      borderBright: '#8d98ac',
      gold: '#945904',
      goldSoft: '#7a4d10',
      violet: '#5940b6',
      violetDark: '#48339c',
      cyan: '#0a7169',
      rose: '#bc2a53',
      emerald: '#117242',
      amber: '#a34e04',
      textMain: '#1e2330',
      textSub: '#464e61',
      textMuted: '#60697d',
    },
    surfaces: buildLightSurfaces({
      bgDeep: '#e4e7ec',
      bgPanel: '#f2f4f7',
      bgCard: '#d9dfe8',
      bgCardHover: '#ced6e2',
      border: '#bfc7d4',
      borderBright: '#8d98ac',
      edgeFadeRgb: '228, 231, 236',
      topbarBg: 'rgba(242, 244, 247, 0.96)',
      glassFill: 'rgba(242, 244, 247, 0.94)',
      glassFillSolid: 'rgba(246, 247, 250, 0.99)',
      glassFillMuted: 'rgba(224, 229, 237, 0.92)',
      cardGradTop: '#f5f6f9',
      cardGradMid: '#eceff4',
      cardGradBottom: '#e1e5ed',
      violet: '#5940b6',
      violetDark: '#48339c',
      boardLight: '#e9ecf1',
      boardDark: '#dde2ea',
      boardWall: '#c2cad6',
      boardCover: '#cce2df',
      boardLeyline: '#dfd9f0',
      boardZone: '#e1dbf2',
      boardDeployLight: '#d3e3f4',
      boardDeployDark: '#c6daf0',
    }),
  },

  sky_blue: {
    id: 'sky_blue',
    name: '晴空蓝',
    shortName: '晴空蓝',
    swatch: '#dbeaf8',
    swatchSecondary: '#f1f7fd',
    swatchAccent: '#096f6b',
    isLight: true,
    palette: {
      bgDeep: '#e1eef9',
      bgPanel: '#f1f7fd',
      bgCard: '#d2e4f4',
      bgCardHover: '#c4dbf0',
      bgInput: '#f7fbff',
      border: '#b2cce4',
      borderBright: '#7ea4c9',
      gold: '#945904',
      goldSoft: '#794d12',
      violet: '#4d46bf',
      violetDark: '#3f38a6',
      cyan: '#096f6b',
      rose: '#bd2b56',
      emerald: '#107244',
      amber: '#a14e04',
      textMain: '#16273d',
      textSub: '#3d536e',
      textMuted: '#566d8a',
    },
    surfaces: buildLightSurfaces({
      bgDeep: '#e1eef9',
      bgPanel: '#f1f7fd',
      bgCard: '#d2e4f4',
      bgCardHover: '#c4dbf0',
      border: '#b2cce4',
      borderBright: '#7ea4c9',
      edgeFadeRgb: '225, 238, 249',
      topbarBg: 'rgba(241, 247, 253, 0.96)',
      glassFill: 'rgba(241, 247, 253, 0.94)',
      glassFillSolid: 'rgba(245, 250, 254, 0.99)',
      glassFillMuted: 'rgba(218, 234, 248, 0.92)',
      cardGradTop: '#f5fafe',
      cardGradMid: '#eaf3fc',
      cardGradBottom: '#dceaf7',
      violet: '#4d46bf',
      violetDark: '#3f38a6',
      boardLight: '#e7f2fc',
      boardDark: '#d9e8f6',
      boardWall: '#b9cfe4',
      boardCover: '#c4e4e2',
      boardLeyline: '#dbd9f3',
      boardZone: '#dedcf5',
      boardDeployLight: '#c6dff6',
      boardDeployDark: '#b8d5f2',
    }),
  },

  sage_green: {
    id: 'sage_green',
    name: '护眼绿',
    shortName: '护眼绿',
    swatch: '#d9ebe0',
    swatchSecondary: '#f0f7f2',
    swatchAccent: '#0f6e3f',
    isLight: true,
    palette: {
      bgDeep: '#e0eee4',
      bgPanel: '#f0f7f2',
      bgCard: '#d0e5d7',
      bgCardHover: '#c2dccb',
      bgInput: '#f7fcf9',
      border: '#b2cfb9',
      borderBright: '#7ca88b',
      gold: '#915804',
      goldSoft: '#764b10',
      violet: '#5844b2',
      violetDark: '#473699',
      cyan: '#097067',
      rose: '#ba2b54',
      emerald: '#0f6e3f',
      amber: '#9e4d04',
      textMain: '#162e21',
      textSub: '#3b5748',
      textMuted: '#537061',
    },
    surfaces: buildLightSurfaces({
      bgDeep: '#e0eee4',
      bgPanel: '#f0f7f2',
      bgCard: '#d0e5d7',
      bgCardHover: '#c2dccb',
      border: '#b2cfb9',
      borderBright: '#7ca88b',
      edgeFadeRgb: '224, 238, 228',
      topbarBg: 'rgba(240, 247, 242, 0.96)',
      glassFill: 'rgba(240, 247, 242, 0.94)',
      glassFillSolid: 'rgba(244, 250, 246, 0.99)',
      glassFillMuted: 'rgba(216, 235, 222, 0.92)',
      cardGradTop: '#f4faf6',
      cardGradMid: '#e9f4ec',
      cardGradBottom: '#dcebe0',
      violet: '#5844b2',
      violetDark: '#473699',
      boardLight: '#e6f3ea',
      boardDark: '#d8eadc',
      boardWall: '#b9d1c0',
      boardCover: '#c2e3dc',
      boardLeyline: '#ddd9ef',
      boardZone: '#dfdcf2',
      boardDeployLight: '#cde4ec',
      boardDeployDark: '#bfd9e5',
    }),
  },

  sakura_pink: {
    id: 'sakura_pink',
    name: '淡樱粉',
    shortName: '淡樱粉',
    swatch: '#f5e0ea',
    swatchSecondary: '#fcf3f7',
    swatchAccent: '#b82853',
    isLight: true,
    palette: {
      bgDeep: '#f6e7ee',
      bgPanel: '#fcf3f7',
      bgCard: '#eed6e1',
      bgCardHover: '#e6c6d5',
      bgInput: '#fffafd',
      border: '#dfbccd',
      borderBright: '#bc8ca3',
      gold: '#9a5b04',
      goldSoft: '#7e4d12',
      violet: '#6a3eb8',
      violetDark: '#572fa0',
      cyan: '#0b736b',
      rose: '#b82853',
      emerald: '#127444',
      amber: '#a65004',
      textMain: '#331c29',
      textSub: '#5e3d4f',
      textMuted: '#785668',
    },
    surfaces: buildLightSurfaces({
      bgDeep: '#f6e7ee',
      bgPanel: '#fcf3f7',
      bgCard: '#eed6e1',
      bgCardHover: '#e6c6d5',
      border: '#dfbccd',
      borderBright: '#bc8ca3',
      edgeFadeRgb: '246, 231, 238',
      topbarBg: 'rgba(252, 243, 247, 0.96)',
      glassFill: 'rgba(252, 243, 247, 0.94)',
      glassFillSolid: 'rgba(254, 247, 250, 0.99)',
      glassFillMuted: 'rgba(241, 222, 232, 0.92)',
      cardGradTop: '#fef7fa',
      cardGradMid: '#f9ecf2',
      cardGradBottom: '#f1dce6',
      violet: '#6a3eb8',
      violetDark: '#572fa0',
      boardLight: '#f8edf2',
      boardDark: '#efe0e8',
      boardWall: '#d6beca',
      boardCover: '#d2e4e1',
      boardLeyline: '#e5d8f3',
      boardZone: '#e7dbf5',
      boardDeployLight: '#dce6f6',
      boardDeployDark: '#cedcf1',
    }),
  },
};

export interface ThemeRuntime {
  id: ThemeId;
  isLight: boolean;
  surfaces: ThemeSurfaces;
  definition: ThemeDefinition;
}

const DEFAULT_THEME = THEME_DEFINITIONS.starlight;

export const PALETTE: PaletteColors = { ...DEFAULT_THEME.palette };

export const THEME: ThemeRuntime = {
  id: DEFAULT_THEME.id,
  isLight: DEFAULT_THEME.isLight,
  surfaces: DEFAULT_THEME.surfaces,
  definition: DEFAULT_THEME,
};

const listeners = new Set<(theme: ThemeDefinition) => void>();

export function onThemeChange(listener: (theme: ThemeDefinition) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function normalizeThemeId(raw: unknown): ThemeId {
  if (typeof raw === 'string' && raw in THEME_DEFINITIONS) {
    return raw as ThemeId;
  }
  return 'starlight';
}

export function getThemeId(): ThemeId {
  return THEME.id;
}

export function getThemeDefinition(id: ThemeId = THEME.id): ThemeDefinition {
  return THEME_DEFINITIONS[id] ?? DEFAULT_THEME;
}

export function applyTheme(id: ThemeId): ThemeDefinition {
  const next = getThemeDefinition(normalizeThemeId(id));
  Object.assign(PALETTE, next.palette);
  THEME.id = next.id;
  THEME.isLight = next.isLight;
  THEME.surfaces = next.surfaces;
  THEME.definition = next;
  for (const listener of listeners) {
    try {
      listener(next);
    } catch {
      // Never let a listener failure block theme application.
    }
  }
  return next;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim();
  if (/^#[0-9a-f]{3}$/i.test(clean)) {
    const r = parseInt(clean[1] + clean[1], 16);
    const g = parseInt(clean[2] + clean[2], 16);
    const b = parseInt(clean[3] + clean[3], 16);
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
  }
  if (!/^#[0-9a-f]{6}$/i.test(clean)) return hex;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function parseRgb(color: string): [number, number, number] | null {
  const clean = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(1, 3), 16),
      parseInt(clean.slice(3, 5), 16),
      parseInt(clean.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
      parseInt(clean[3] + clean[3], 16),
    ];
  }
  const match = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(clean);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  return null;
}

export function relativeLuminance(color: string): number | null {
  const rgb = parseRgb(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map(v => {
    const s = Math.max(0, Math.min(255, v)) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(c1: string, c2: string): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  if (l1 === null || l2 === null) return 1;
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Darkens overly luminous accents (e.g. #f4c86a, #5ce1d0, #7aa2ff) when rendered
 * on light themes so text/pills/borders stay crisp and legible.
 */
export function themeAccent(hex: string): string {
  if (!THEME.isLight) return hex;
  const rgb = parseRgb(hex);
  if (!rgb) return hex;
  const lum = relativeLuminance(hex);
  if (lum === null || lum <= 0.24) return hex;
  // Scale channels down smoothly while slightly preserving chromatic punch.
  const targetLum = 0.16;
  const factor = Math.max(0.38, Math.min(0.86, Math.sqrt(targetLum / lum)));
  const minC = Math.min(rgb[0], rgb[1], rgb[2]);
  const [r, g, b] = rgb.map(ch => {
    const boosted = Math.max(0, ch - minC * 0.22);
    return Math.max(0, Math.min(255, Math.round(boosted * factor)));
  });
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Picks a guaranteed-readable text color for a button with an explicit background
 * fill when no explicit text color was supplied by the caller.
 */
export function pickButtonTextColor(bg: string, fallback = PALETTE.textMain): string {
  const bgLum = relativeLuminance(bg);
  if (bgLum === null) return fallback;
  const fbLum = relativeLuminance(fallback);
  if (fbLum !== null) {
    const ratio = (Math.max(bgLum, fbLum) + 0.05) / (Math.min(bgLum, fbLum) + 0.05);
    if (ratio >= 4.2) return fallback;
  }
  return bgLum < 0.36 ? '#f6f8ff' : '#1e2330';
}
