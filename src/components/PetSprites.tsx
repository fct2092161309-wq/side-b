import type { ReactNode } from 'react';
import type { PetSpecies, PetStyle } from '../lib/pets';

/** 七态：idle 静息 / walk 巡游 / sleep 打盹 / groove 随乐摇摆 / happy 摸头 / eat 啃食 / drag 拎起 */
export type PetPose = 'idle' | 'walk' | 'sleep' | 'groove' | 'happy' | 'eat' | 'drag';

export interface PetSpriteProps {
  species: PetSpecies;
  style: PetStyle;
  pose?: PetPose;
  /** 黑夜配色（与 html.dark 同步） */
  dark?: boolean;
  /** 渲染边长（px），viewBox 恒为 64×64 */
  size?: number;
  className?: string;
}

/* ------------------------------------------------------------------ */
/* 昼夜调色：暖纸白日 / 黑曜石暖灯黑夜                                    */
/* ------------------------------------------------------------------ */

type Tone = 'light' | 'dark';

const INK_LINE: Record<Tone, string> = { light: '#5b4636', dark: '#c9a273' };
const PAPER: Record<Tone, string> = { light: '#fbf5ea', dark: '#292521' };
const SILHOUETTE: Record<Tone, string> = { light: '#4a3a2e', dark: '#d8c6a8' };
const STICKER_EDGE: Record<Tone, string> = { light: '#fffdf6', dark: '#efe3cf' };
const EYE: Record<Tone, string> = { light: '#2b2118', dark: '#f4ece1' };
const ACCENT: Record<Tone, string> = { light: '#c48078', dark: '#c98a87' };
const SHADE: Record<Tone, string> = { light: '#b98d5e', dark: '#6b5a45' };

interface SpeciesColor {
  main: string;
  cream: string;
  tint: string;
}

const SPECIES_COLOR: Record<PetSpecies, Record<Tone, SpeciesColor>> = {
  cat: {
    light: { main: '#e2a05f', cream: '#f7ead6', tint: '#f6e2c8' },
    dark: { main: '#c98f52', cream: '#4a3d30', tint: '#3a3025' },
  },
  shiba: {
    light: { main: '#d89a58', cream: '#f5e6ca', tint: '#f3e0c2' },
    dark: { main: '#c08a4e', cream: '#46392c', tint: '#3a3025' },
  },
  bird: {
    light: { main: '#c2a98b', cream: '#efe2cc', tint: '#ece0cc' },
    dark: { main: '#a8927a', cream: '#3d352b', tint: '#332e28' },
  },
  bunny: {
    light: { main: '#c9b6a0', cream: '#f1e6d6', tint: '#eee2d2' },
    dark: { main: '#b0a08c', cream: '#3b352d', tint: '#332e28' },
  },
};

/** 矢量三画风（ink / silhouette / sticker）共享的着色方案 */
interface Paint {
  body: string;
  belly: string;
  accent: string;
  eye: string;
  stroke: string;
  sw: number;
  mode: 'ink' | 'sil' | 'sticker';
}

function makePaint(style: PetStyle, species: PetSpecies, dark: boolean): Paint {
  const tone: Tone = dark ? 'dark' : 'light';
  const c = SPECIES_COLOR[species][tone];
  if (style === 'silhouette') {
    return {
      body: SILHOUETTE[tone],
      belly: SILHOUETTE[tone],
      accent: SILHOUETTE[tone],
      eye: PAPER[tone],
      stroke: 'none',
      sw: 0,
      mode: 'sil',
    };
  }
  if (style === 'sticker') {
    return {
      body: c.main,
      belly: c.cream,
      accent: ACCENT[tone],
      eye: EYE[tone],
      stroke: STICKER_EDGE[tone],
      sw: 3.5,
      mode: 'sticker',
    };
  }
  return {
    body: c.tint,
    belly: PAPER[tone],
    accent: ACCENT[tone],
    eye: INK_LINE[tone],
    stroke: INK_LINE[tone],
    sw: 2,
    mode: 'ink',
  };
}

/* ------------------------------------------------------------------ */
/* 通用绘制助手                                                         */
/* ------------------------------------------------------------------ */

/** 贴纸描边置于填充之下（paint-order），叠出模切白边；线稿正常描边 */
function paintOrder(p: Paint): 'stroke' | undefined {
  return p.mode === 'sticker' ? 'stroke' : undefined;
}

function strokeProps(p: Paint): { stroke: string; strokeWidth: number; strokeLinejoin: 'round'; strokeLinecap: 'round' } {
  return { stroke: p.stroke, strokeWidth: p.sw, strokeLinejoin: 'round', strokeLinecap: 'round' };
}

/** 眼睛：睁眼圆点 / 闭眼弯弧（sleep·happy·eat·groove 闭眼） */
function Eye({ x, y, closed, p, r = 1.9 }: { x: number; y: number; closed: boolean; p: Paint; r?: number }) {
  if (closed) {
    return (
      <path
        d={`M ${x - r} ${y} q ${r} ${-r * 1.1} ${r * 2} 0`}
        fill="none"
        stroke={p.eye}
        strokeWidth={Math.max(1.4, p.sw * 0.8)}
        strokeLinecap="round"
      />
    );
  }
  return <circle cx={x} cy={y} r={r} fill={p.eye} />;
}

const CLOSED_POSES: ReadonlySet<PetPose> = new Set(['sleep', 'happy', 'eat', 'groove']);

/* ------------------------------------------------------------------ */
/* 物种矢量造型（面朝右，viewBox 64×64，地面 y≈58）                       */
/* ------------------------------------------------------------------ */

function Cat({ p, pose }: { p: Paint; pose: PetPose }) {
  const closed = CLOSED_POSES.has(pose);
  const sp = strokeProps(p);
  const po = paintOrder(p);
  const sleep = pose === 'sleep';
  return (
    <>
      {/* 卷尾 */}
      <g className="pet-tail">
        <path
          d="M16 47 C6 45 3 31 11 24 C15 21 18 25 15 29 C9 33 11 40 18 42 Z"
          fill={p.body}
          {...sp}
          paintOrder={po}
        />
      </g>
      {/* 身体 + 肚皮 */}
      <g className="pet-body">
        <ellipse cx="30" cy="45" rx="16" ry="13" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && <ellipse cx="33" cy="49" rx="9" ry="8" fill={p.belly} />}
        {p.mode === 'ink' && (
          <path d="M20 38 q4 -3 8 0 M24 34 q4 -3 8 0" fill="none" stroke={p.accent} strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
        )}
        {/* 头 */}
        <g className="pet-head">
          <circle cx="42" cy="28" r="12" fill={p.body} {...sp} paintOrder={po} />
          {/* 双耳 */}
          <g className="pet-ear">
            <path d="M33 20 L30 7 L42 15 Z" fill={p.body} {...sp} paintOrder={po} />
            <path d="M48 16 L53 6 L54 19 Z" fill={p.body} {...sp} paintOrder={po} />
            {p.mode !== 'sil' && (
              <>
                <path d="M34 17 L33 11 L39 15 Z" fill={p.accent} opacity="0.8" />
                <path d="M49 15 L51 10 L52 16 Z" fill={p.accent} opacity="0.8" />
              </>
            )}
          </g>
          {/* 面部 */}
          <Eye x={38} y={27} closed={closed} p={p} />
          <Eye x={46} y={27} closed={closed} p={p} />
          {p.mode !== 'sil' && (
            <>
              <path d="M41 31 l1.6 1.4 l1.6 -1.4" fill="none" stroke={p.accent} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M42 33 q-2 2 -4 1 M42 33 q2 2 4 1" fill="none" stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1.2" strokeLinecap="round" />
              {/* 胡须 */}
              <g stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1" strokeLinecap="round" opacity="0.75">
                <path d="M30 30 l-7 -1 M30 32 l-7 1" />
                <path d="M54 30 l7 -1 M54 32 l7 1" />
              </g>
              <circle cx="35" cy="31" r="2" fill={p.accent} opacity="0.35" />
              <circle cx="49" cy="31" r="2" fill={p.accent} opacity="0.35" />
            </>
          )}
        </g>
      </g>
      {/* 前爪 */}
      {!sleep && (
        <g className="pet-legs">
          <ellipse className="pet-leg-a" cx="36" cy="56" rx="4.5" ry="3" fill={p.body} {...sp} paintOrder={po} />
          <ellipse className="pet-leg-b" cx="45" cy="56" rx="4.5" ry="3" fill={p.body} {...sp} paintOrder={po} />
        </g>
      )}
    </>
  );
}

function Shiba({ p, pose }: { p: Paint; pose: PetPose }) {
  const closed = CLOSED_POSES.has(pose);
  const sp = strokeProps(p);
  const po = paintOrder(p);
  const sleep = pose === 'sleep';
  return (
    <>
      {/* 卷曲柴尾 */}
      <g className="pet-tail">
        <path
          d="M15 40 C6 38 6 26 14 24 C20 22 22 28 18 31 C14 33 14 37 18 38 Z"
          fill={p.body}
          {...sp}
          paintOrder={po}
        />
      </g>
      <g className="pet-body">
        <ellipse cx="30" cy="46" rx="16" ry="12" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && <ellipse cx="33" cy="50" rx="9" ry="7" fill={p.belly} />}
        <g className="pet-head">
          <circle cx="43" cy="29" r="12" fill={p.body} {...sp} paintOrder={po} />
          {/* 柴犬立耳 */}
          <g className="pet-ear">
            <path d="M34 20 L31 8 L43 16 Z" fill={p.body} {...sp} paintOrder={po} />
            <path d="M49 16 L54 7 L55 20 Z" fill={p.body} {...sp} paintOrder={po} />
            {p.mode !== 'sil' && (
              <>
                <path d="M35 17 L34 12 L40 16 Z" fill={p.accent} opacity="0.7" />
                <path d="M50 16 L52 11 L53 17 Z" fill={p.accent} opacity="0.7" />
              </>
            )}
          </g>
          {/* 白颊 */}
          {p.mode !== 'sil' && <ellipse cx="43" cy="34" rx="8" ry="6" fill={p.belly} />}
          <Eye x={39} y={27} closed={closed} p={p} />
          <Eye x={47} y={27} closed={closed} p={p} />
          {p.mode !== 'sil' && (
            <>
              <ellipse cx="43" cy="32" rx="2" ry="1.6" fill={p.eye} />
              <path d="M43 34 q-2 2 -4 1 M43 34 q2 2 4 1" fill="none" stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1.2" strokeLinecap="round" />
              <circle cx="36" cy="32" r="2" fill={p.accent} opacity="0.3" />
              <circle cx="50" cy="32" r="2" fill={p.accent} opacity="0.3" />
            </>
          )}
        </g>
      </g>
      {!sleep && (
        <g className="pet-legs">
          <ellipse className="pet-leg-a" cx="36" cy="56" rx="4.5" ry="3" fill={p.body} {...sp} paintOrder={po} />
          <ellipse className="pet-leg-b" cx="45" cy="56" rx="4.5" ry="3" fill={p.body} {...sp} paintOrder={po} />
        </g>
      )}
    </>
  );
}

function Bird({ p, pose }: { p: Paint; pose: PetPose }) {
  const closed = CLOSED_POSES.has(pose);
  const sp = strokeProps(p);
  const po = paintOrder(p);
  const sleep = pose === 'sleep';
  return (
    <>
      {/* 尾羽 */}
      <g className="pet-tail">
        <path d="M14 44 L4 40 L6 47 L4 52 L15 50 Z" fill={p.body} {...sp} paintOrder={po} />
      </g>
      <g className="pet-body">
        {/* 圆团身 */}
        <ellipse cx="32" cy="42" rx="17" ry="16" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && <ellipse cx="35" cy="47" rx="10" ry="9" fill={p.belly} />}
        {/* 翅膀 */}
        <g className="pet-wing">
          <path d="M22 38 q-6 6 0 12 q7 2 9 -5 q-3 -6 -9 -7 Z" fill={p.mode === 'sil' ? p.body : p.accent} opacity={p.mode === 'sil' ? 1 : 0.55} {...sp} paintOrder={po} />
        </g>
        <g className="pet-head">
          {/* 头顶呆毛 */}
          <g className="pet-ear">
            <path d="M36 27 q1 -6 5 -7 q-1 4 1 6" fill="none" stroke={p.stroke === 'none' ? p.body : p.stroke} strokeWidth={Math.max(1.6, p.sw)} strokeLinecap="round" />
          </g>
          <Eye x={38} y={36} closed={closed} p={p} />
          <Eye x={46} y={36} closed={closed} p={p} />
          {/* 喙 */}
          <path d="M42 40 l7 2 l-7 3 Z" fill={p.mode === 'sil' ? p.body : '#d98e5f'} {...sp} paintOrder={po} />
          {p.mode !== 'sil' && <circle cx="35" cy="41" r="2" fill={p.accent} opacity="0.35" />}
        </g>
      </g>
      {!sleep && (
        <g className="pet-legs">
          <g className="pet-leg-a" stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1.6" strokeLinecap="round">
            <path d="M28 57 l0 4 M26 61 l4 0" />
          </g>
          <g className="pet-leg-b" stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1.6" strokeLinecap="round">
            <path d="M38 57 l0 4 M36 61 l4 0" />
          </g>
        </g>
      )}
    </>
  );
}

function Bunny({ p, pose }: { p: Paint; pose: PetPose }) {
  const closed = CLOSED_POSES.has(pose);
  const sp = strokeProps(p);
  const po = paintOrder(p);
  const sleep = pose === 'sleep';
  return (
    <>
      {/* 绒球尾 */}
      <g className="pet-tail">
        <circle cx="14" cy="46" r="5" fill={p.belly} {...sp} paintOrder={po} />
      </g>
      <g className="pet-body">
        <ellipse cx="30" cy="47" rx="15" ry="12" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && <ellipse cx="33" cy="51" rx="8" ry="7" fill={p.belly} />}
        <g className="pet-head">
          <circle cx="42" cy="32" r="11" fill={p.body} {...sp} paintOrder={po} />
          {/* 垂耳 */}
          <g className="pet-ear">
            <path d="M34 24 C28 26 26 38 30 44 C33 46 35 42 34 36 C33 30 34 27 36 25 Z" fill={p.body} {...sp} paintOrder={po} />
            <path d="M50 24 C56 26 58 38 54 44 C51 46 49 42 50 36 C51 30 50 27 48 25 Z" fill={p.body} {...sp} paintOrder={po} />
            {p.mode !== 'sil' && (
              <>
                <path d="M32 28 C30 32 30 38 32 41" fill="none" stroke={p.accent} strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
                <path d="M52 28 C54 32 54 38 52 41" fill="none" stroke={p.accent} strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
              </>
            )}
          </g>
          <Eye x={38} y={31} closed={closed} p={p} />
          <Eye x={46} y={31} closed={closed} p={p} />
          {p.mode !== 'sil' && (
            <>
              <path d="M41 35 l1.4 1.2 l1.4 -1.2" fill="none" stroke={p.accent} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M42 37 q-1.5 1.6 -3 0.6 M42 37 q1.5 1.6 3 0.6" fill="none" stroke={p.stroke === 'none' ? p.eye : p.stroke} strokeWidth="1.1" strokeLinecap="round" />
              <circle cx="35" cy="35" r="2" fill={p.accent} opacity="0.35" />
              <circle cx="49" cy="35" r="2" fill={p.accent} opacity="0.35" />
            </>
          )}
        </g>
      </g>
      {!sleep && (
        <g className="pet-legs">
          <ellipse className="pet-leg-a" cx="36" cy="57" rx="5" ry="3" fill={p.body} {...sp} paintOrder={po} />
          <ellipse className="pet-leg-b" cx="45" cy="57" rx="5" ry="3" fill={p.body} {...sp} paintOrder={po} />
        </g>
      )}
    </>
  );
}

const VECTOR_SPECIES: Record<PetSpecies, (args: { p: Paint; pose: PetPose }) => ReactNode> = {
  cat: Cat,
  shiba: Shiba,
  bird: Bird,
  bunny: Bunny,
};

/* ------------------------------------------------------------------ */
/* 暖色像素：16×16 点阵（cell=4 → 64），B 主色 C 奶白 D 点缀 E 眼 S 阴影   */
/* ------------------------------------------------------------------ */

const PIXEL_AWAKE: Record<PetSpecies, readonly string[]> = {
  cat: [
    '................',
    '........B..B....',
    '........BB.BB...',
    '.......BBBBBBB..',
    '.......BBBBBBB..',
    '.......BEBBEBB..',
    '.......BBBDBBB..',
    '.......BBBBBBB..',
    '.BBBBBBBBBBBBB..',
    'SBBBBCCCCBBBBB..',
    'SBBBBCCCCBBBB...',
    'SBBBBCCCCBBBB...',
    '.BBBBBBBBBBBB...',
    '..BBBBBBBBBB....',
    '..BB..BB..BB....',
    '..SS..SS..SS....',
  ],
  shiba: [
    '................',
    '........B..B....',
    '........BB.BB...',
    '.......BBBBBBB..',
    '.......BBBBBBB..',
    '.......BEBBEBB..',
    '.......BCCDCCB..',
    '.......BCCCCCB..',
    '.BBBBBBBBBBBBB..',
    'SBBBBCCCCBBBBB..',
    'SBBBBCCCCBBBB...',
    'SBBBBCCCCBBBB...',
    '.BBBBBBBBBBBB...',
    '..BBBBBBBBBB....',
    '..BB..BB..BB....',
    '..SS..SS..SS....',
  ],
  bird: [
    '................',
    '................',
    '......BB........',
    '.....BBBBB......',
    '....BBBBBBB.....',
    '....BEBBEBD.....',
    '....BBBBBDD.....',
    '...BBBBBBBB.....',
    '..SBBBBBBBB.....',
    '..SBCCCCBBB.....',
    '..SBCCCCBBB.....',
    '...BBBBBBBB.....',
    '....BBBBBB......',
    '.....BBBB.......',
    '.....S..S.......',
    '....SS..SS......',
  ],
  bunny: [
    '................',
    '...BB....BB.....',
    '...BB....BB.....',
    '...BB....BB.....',
    '...BBBBBBBB.....',
    '...BBBBBBBB.....',
    '...BEBBEBB......',
    '...BBBDBBB......',
    '..BBBBBBBBBB....',
    '.SBBBBCCCCBBB...',
    '.SBBBBCCCCBBB...',
    '.SBBBBCCCCBBB...',
    '..BBBBBBBBBB....',
    '..BBBBBBBBBB....',
    '..BB..BB..BB....',
    '..SS..SS..SS....',
  ],
};

const PIXEL_SLEEP: Record<PetSpecies, readonly string[]> = {
  cat: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '....BBBBBBBB....',
    '..BBBBBBBBBBBB..',
    '.BBBBBLLBBBBBBB.',
    '.BBBBCCCCBBBBBB.',
    '.BBBBCCCCBBBBBB.',
    '..BBBBBBBBBBBB..',
    '..BBBBBBBBBBBB..',
    '................',
    '................',
  ],
  shiba: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '....BBBBBBBB....',
    '..BBBBBBBBBBBB..',
    '.BBBBBLLBBBBBBB.',
    '.BBBBCCCCBBBBBB.',
    '.BBBBCCCCBBBBBB.',
    '..BBBBBBBBBBBB..',
    '..BBBBBBBBBBBB..',
    '................',
    '................',
  ],
  bird: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '....BBBBBBBB....',
    '...BBBBBBBBBB...',
    '...BBBLLBBBBB...',
    '...BBCCCCBBBB...',
    '...BBBBBBBBBB...',
    '....BBBBBBBB....',
    '................',
    '................',
  ],
  bunny: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '...BB....BB.....',
    '...BBBBBBBB.....',
    '..BBBBBBBBBB....',
    '.BBBBBLLBBBBB...',
    '.BBBBCCCCBBBB...',
    '.BBBBCCCCBBBB...',
    '..BBBBBBBBBB....',
    '..BBBBBBBBBB....',
    '................',
    '................',
  ],
};

interface PixelPalette {
  B: string;
  C: string;
  D: string;
  E: string;
  S: string;
  L: string;
}

function pixelPalette(species: PetSpecies, dark: boolean): PixelPalette {
  const tone: Tone = dark ? 'dark' : 'light';
  const c = SPECIES_COLOR[species][tone];
  return {
    B: c.main,
    C: c.cream,
    D: ACCENT[tone],
    E: EYE[tone],
    S: SHADE[tone],
    L: INK_LINE[tone],
  };
}

function PixelGrid({ rows, palette }: { rows: readonly string[]; palette: PixelPalette }) {
  const cells: ReactNode[] = [];
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y];
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const fill = palette[ch as keyof PixelPalette];
      if (!fill) continue;
      cells.push(<rect key={`${x}-${y}`} x={x * 4} y={y * 4} width={4} height={4} fill={fill} />);
    }
  }
  return <g className="pet-body">{cells}</g>;
}

/* ------------------------------------------------------------------ */
/* 主组件                                                              */
/* ------------------------------------------------------------------ */

/**
 * 4 物种 × 4 画风 = 16 套书桌小宠精灵。
 * 昼夜由 `dark` 切换调色；七态由 CSS（index.css 的 pet-* 动画）驱动肢体，
 * 几何随 pose 微调（闭眼 / 收腿 / 低头）。面朝右，DeskPets 以 scaleX 翻面。
 */
export function PetSprite({ species, style, pose = 'idle', dark = false, size = 56, className }: PetSpriteProps) {
  const poseClass = `pet-pose-${pose}`;
  const styleClass = `pet-style-${style}`;
  const cls = ['pet-sprite', styleClass, poseClass, className ?? ''].filter(Boolean).join(' ');
  const accentInk = dark ? INK_LINE.dark : INK_LINE.light;

  if (style === 'pixel') {
    const rows = pose === 'sleep' ? PIXEL_SLEEP[species] : PIXEL_AWAKE[species];
    return (
      <svg
        className={cls}
        width={size}
        height={size}
        viewBox="0 0 64 64"
        shapeRendering="crispEdges"
        style={{ color: accentInk }}
        aria-hidden="true"
        focusable="false"
      >
        <PixelGrid rows={rows} palette={pixelPalette(species, dark)} />
        {pose === 'sleep' && <SleepZ />}
      </svg>
    );
  }

  const p = makePaint(style, species, dark);
  const Species = VECTOR_SPECIES[species];
  return (
    <svg
      className={cls}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      style={{ color: accentInk }}
      aria-hidden="true"
      focusable="false"
    >
      <Species p={p} pose={pose} />
      {pose === 'sleep' && <SleepZ />}
      {pose === 'groove' && <GrooveNote />}
    </svg>
  );
}

/** 睡眠 z：三个错峰上浮的暖墨小 z */
function SleepZ() {
  return (
    <g className="pet-zzz" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path className="pet-z pet-z-1" d="M50 22 h5 l-5 5 h5" />
      <path className="pet-z pet-z-2" d="M55 14 h4 l-4 4 h4" />
      <path className="pet-z pet-z-3" d="M59 7 h3 l-3 3 h3" />
    </g>
  );
}

/** 随乐摇摆时飘出的小音符 */
function GrooveNote() {
  return (
    <g className="pet-note" fill="currentColor" stroke="currentColor">
      <path d="M54 16 v-9 l6 -2 v9" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse cx="52.5" cy="16" rx="2.4" ry="1.8" strokeWidth="0" />
      <ellipse cx="58.5" cy="14" rx="2.4" ry="1.8" strokeWidth="0" />
    </g>
  );
}

export default PetSprite;