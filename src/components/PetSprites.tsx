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
    light: { main: '#e8a86b', cream: '#fff8ec', tint: '#faebd6' },
    dark: { main: '#d4965b', cream: '#4e4134', tint: '#3d3328' },
  },
  shiba: {
    light: { main: '#c87c3b', cream: '#f8eedc', tint: '#e4b47e' },
    dark: { main: '#b36e34', cream: '#473a2d', tint: '#3f3124' },
  },
  bird: {
    light: { main: '#c2a98b', cream: '#efe2cc', tint: '#ece0cc' },
    dark: { main: '#a8927a', cream: '#3d352b', tint: '#332e28' },
  },
  bunny: {
    light: { main: '#e2d0ba', cream: '#fffaf0', tint: '#faf3e6' },
    dark: { main: '#c8b7a2', cream: '#544a40', tint: '#3b352e' },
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
  const inkStroke = p.stroke === 'none' ? p.eye : p.stroke;
  return (
    <>
      {/* 细长高挑 S 形猫尾 */}
      <g className="pet-tail">
        <path
          d="M21 51 C10 51 6 38 11 26 C14 19 19 18 19 23 C19 27 14 29 14 36 C14 43 18 46 23 46 Z"
          fill={p.body}
          {...sp}
          paintOrder={po}
        />
      </g>
      {/* 端坐梨形猫身 + 奶白胸毛 */}
      <g className="pet-body">
        <path
          d="M21 55 C19 42 23 32 34 32 C45 32 48 43 46 55 C41 58 26 58 21 55 Z"
          fill={p.body}
          {...sp}
          paintOrder={po}
        />
        {p.mode !== 'sil' && <ellipse cx="37" cy="48" rx="6.5" ry="7.5" fill={p.belly} />}
        {p.mode !== 'sil' && (
          <path
            d="M23 42 q4 -2.5 7 0.5 M24 47 q4 -2 7 0.5"
            fill="none"
            stroke={p.accent}
            strokeWidth="1.6"
            strokeLinecap="round"
            opacity="0.65"
          />
        )}
        {/* 圆润猫头 + 高尖三角猫耳 */}
        <g className="pet-head">
          <g className="pet-ear">
            <path d="M27 21 L24 5 L36 14 Z" fill={p.body} {...sp} paintOrder={po} />
            <path d="M43 14 L51 5 L50 21 Z" fill={p.body} {...sp} paintOrder={po} />
            {p.mode !== 'sil' && (
              <>
                <path d="M28 18 L27 10 L34 15 Z" fill={p.accent} opacity="0.78" />
                <path d="M44 15 L49 10 L48 18 Z" fill={p.accent} opacity="0.78" />
              </>
            )}
          </g>
          <ellipse cx="38" cy="24" rx="12.5" ry="10.5" fill={p.body} {...sp} paintOrder={po} />
          {/* 额头虎斑 M 纹 */}
          {p.mode !== 'sil' && (
            <path
              d="M35 14.5 l0.8 4 M38 14 l0 4.5 M41 14.5 l-0.8 4"
              fill="none"
              stroke={p.accent}
              strokeWidth="1.5"
              strokeLinecap="round"
              opacity="0.75"
            />
          )}
          {/* 面部：扁平猫脸 + ω 嘴 + 显眼长胡须 */}
          <Eye x={34} y={24} closed={closed} p={p} r={1.85} />
          <Eye x={43} y={24} closed={closed} p={p} r={1.85} />
          {p.mode !== 'sil' && (
            <>
              <path
                d="M37.5 27.2 l1.3 1.2 l1.3 -1.2 Z"
                fill={p.accent}
              />
              <path
                d="M38.8 28.6 q-1.8 2 -3.6 0.8 M38.8 28.6 q1.8 2 3.6 0.8"
                fill="none"
                stroke={inkStroke}
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <g stroke={inkStroke} strokeWidth="1.15" strokeLinecap="round" opacity="0.82">
                <path d="M26 25.5 l-8 -1.5 M26 28 l-8 0.8" />
                <path d="M51 25.5 l8 -1.5 M51 28 l8 0.8" />
              </g>
              <ellipse cx="30.5" cy="27.5" rx="2.1" ry="1.3" fill={p.accent} opacity="0.35" />
              <ellipse cx="46.5" cy="27.5" rx="2.1" ry="1.3" fill={p.accent} opacity="0.35" />
            </>
          )}
        </g>
      </g>
      {/* 并拢小猫爪 */}
      {!sleep && (
        <g className="pet-legs">
          <ellipse className="pet-leg-a" cx="33" cy="56.5" rx="3.8" ry="2.6" fill={p.mode === 'sil' ? p.body : p.belly} {...sp} paintOrder={po} />
          <ellipse className="pet-leg-b" cx="41" cy="56.5" rx="3.8" ry="2.6" fill={p.mode === 'sil' ? p.body : p.belly} {...sp} paintOrder={po} />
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
  const panting = !sleep && pose !== 'eat';
  const inkStroke = p.stroke === 'none' ? p.eye : p.stroke;
  const collarFill = p.mode === 'sil' ? p.eye : '#c86d51';
  return (
    <>
      {/* 蓬松卷成甜甜圈的柴犬尾（贴在臀上，与细长猫尾截然不同） */}
      <g className="pet-tail">
        <circle cx="14" cy="34" r="6.5" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && (
          <path
            d="M12.5 31.5 a3.2 3.2 0 1 1 -1.5 4"
            fill="none"
            stroke={inkStroke}
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.6"
          />
        )}
      </g>
      {/* 四足横向小狗身躯 */}
      <g className="pet-body">
        {/* 后腿（在身躯后层） */}
        {!sleep && (
          <g className="pet-legs">
            <rect className="pet-leg-b" x="15" y="46" width="6.5" height="12" rx="3.2" fill={p.body} {...sp} paintOrder={po} />
            <rect className="pet-leg-a" x="38" y="46" width="6.5" height="12" rx="3.2" fill={p.body} {...sp} paintOrder={po} />
          </g>
        )}
        {/* 敦实横向狗背与肚皮 */}
        <rect x="13" y="34" width="32" height="16.5" rx="8.2" fill={p.body} {...sp} paintOrder={po} />
        {p.mode !== 'sil' && <ellipse cx="32" cy="46.5" rx="11" ry="4.5" fill={p.belly} />}
        {/* 标志性陶土色项圈 + 小铜牌 */}
        <path
          d="M36 33 Q42 36 45 41"
          fill="none"
          stroke={collarFill}
          strokeWidth={p.mode === 'sil' ? 2.4 : 3.4}
          strokeLinecap="round"
        />
        <circle cx="44.5" cy="42.5" r="2.1" fill={p.mode === 'sil' ? p.eye : '#e6b667'} />
        {/* 前后近侧腿 */}
        {!sleep && (
          <g className="pet-legs">
            <rect className="pet-leg-a" x="20" y="47" width="6.5" height="11.5" rx="3.2" fill={p.mode === 'sil' ? p.body : p.belly} {...sp} paintOrder={po} />
            <rect className="pet-leg-b" x="34" y="47" width="6.5" height="11.5" rx="3.2" fill={p.mode === 'sil' ? p.body : p.belly} {...sp} paintOrder={po} />
          </g>
        )}
        {/* 侧脸狗头 + 明显前伸吻部（一眼区分猫狗的核心轮廓） */}
        <g className="pet-head">
          {/* 较圆润、外倾的小柴犬厚耳 */}
          <g className="pet-ear">
            <path d="M34 22 C31 14 35 10 40 16 Z" fill={p.body} {...sp} paintOrder={po} />
            <path d="M46 18 C49 11 54 12 52 21 Z" fill={p.body} {...sp} paintOrder={po} />
          </g>
          {/* 后脑 + 颊毛 */}
          <ellipse cx="44" cy="27" rx="10.5" ry="9.5" fill={p.body} {...sp} paintOrder={po} />
          {/* 突出向前伸的狗狗吻部（剪影模式也能清晰看出狗嘴轮廓） */}
          <ellipse
            cx="54"
            cy="29.5"
            rx="7.2"
            ry="5.4"
            fill={p.mode === 'sil' ? p.body : p.belly}
            {...sp}
            paintOrder={po}
          />
          {/* 柴犬白下巴 & 标志性豆眉 */}
          {p.mode !== 'sil' && (
            <>
              <ellipse cx="47.5" cy="31.5" rx="7" ry="4.8" fill={p.belly} />
              <ellipse cx="43.5" cy="21.5" rx="1.6" ry="1.1" fill={p.belly} />
              <ellipse cx="49.5" cy="21.5" rx="1.6" ry="1.1" fill={p.belly} />
            </>
          )}
          <Eye x={44} y={25.5} closed={closed} p={p} r={1.85} />
          <Eye x={50} y={25.5} closed={closed} p={p} r={1.75} />
          {/* 大黑狗鼻头 + 吐小舌头 */}
          <ellipse cx="59.5" cy="28" rx="2.4" ry="1.8" fill={p.mode === 'sil' ? p.eye : p.eye} />
          {p.mode !== 'sil' && (
            <>
              <path
                d="M52 31.8 Q55.5 33.8 58.5 31.2"
                fill="none"
                stroke={inkStroke}
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              {panting && (
                <path
                  d="M54.2 32.8 C54.2 36.2 57.6 36.2 57.6 32.6 Z"
                  fill={p.accent}
                  opacity="0.92"
                />
              )}
            </>
          )}
        </g>
      </g>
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
  const inkStroke = p.stroke === 'none' ? p.eye : p.stroke;
  const tailFill = p.mode === 'sil' ? p.body : p.belly;
  return (
    <>
      {/* 蓬松大绒球兔尾（贝壳云朵弧线，一眼兔味） */}
      <g className="pet-tail">
        <path
          d="M16 43 C10 41 9 48 13 51 C11 54 16 57 20 54 C23 55 25 49 21 45 Z"
          fill={tailFill}
          {...sp}
          paintOrder={po}
        />
      </g>
      {/* 圆滚滚糯米团子兔身 */}
      <g className="pet-body">
        <path
          d="M19 54 C17 42 23 34 34 34 C44 34 49 42 47 54 C42 58 24 58 19 54 Z"
          fill={p.body}
          {...sp}
          paintOrder={po}
        />
        {p.mode !== 'sil' && <ellipse cx="38" cy="49" rx="7.5" ry="6.5" fill={p.belly} />}
        {/* 圆润软萌兔头 + 一竖一微垂长软兔耳 */}
        <g className="pet-head">
          <g className="pet-ear">
            {/* 后耳：高挑微弯的长兔耳 */}
            <path
              d="M35 23 C30 13 30 4 36 4 C41 4 42 13 40 22 Z"
              fill={p.body}
              {...sp}
              paintOrder={po}
            />
            {/* 前耳：俏皮微折半垂的长兔耳 */}
            <path
              d="M42 22 C43 12 49 6 54 9 C58 12 56 20 49 23 C46 24 44 23 42 22 Z"
              fill={p.body}
              {...sp}
              paintOrder={po}
            />
            {p.mode !== 'sil' && (
              <>
                <path
                  d="M36 20 C33.5 13 33.8 7.5 36.2 7.5 C38.5 7.5 39 13 38.2 19.5 Z"
                  fill={p.accent}
                  opacity="0.58"
                />
                <path
                  d="M45 20 C46.5 13.5 50 10.2 52.2 11.8 C54 13.2 52.5 17.5 47.8 20.5 Z"
                  fill={p.accent}
                  opacity="0.58"
                />
              </>
            )}
          </g>
          {/* 鼓鼓包子脸颊 */}
          <path
            d="M29 31 C29 23 34 19 41 19 C48 19 53 23 53 31 C53 37.5 48 40 41 40 C34 40 29 37.5 29 31 Z"
            fill={p.body}
            {...sp}
            paintOrder={po}
          />
          <Eye x={37} y={29.5} closed={closed} p={p} r={2} />
          <Eye x={46.5} y={29.5} closed={closed} p={p} r={2} />
          {/* 睁眼时加一丁点水灵高光 */}
          {!closed && p.mode !== 'sil' && (
            <>
              <circle cx="37.7" cy="28.7" r="0.65" fill="#fffdf8" />
              <circle cx="47.2" cy="28.7" r="0.65" fill="#fffdf8" />
            </>
          )}
          {p.mode !== 'sil' && (
            <>
              {/* 粉嫩小 Y 兔鼻嘴 */}
              <ellipse cx="42" cy="32.6" rx="1.6" ry="1.15" fill={p.accent} />
              <path
                d="M42 33.7 v1.4 M42 35.1 q-1.6 1.5 -3.1 0.5 M42 35.1 q1.6 1.5 3.1 0.5"
                fill="none"
                stroke={inkStroke}
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              {/* 软糯腮红 */}
              <ellipse cx="33.2" cy="33.4" rx="2.5" ry="1.5" fill={p.accent} opacity="0.42" />
              <ellipse cx="50" cy="33.4" rx="2.5" ry="1.5" fill={p.accent} opacity="0.42" />
            </>
          )}
        </g>
      </g>
      {/* 缩在身前的小圆兔爪 */}
      {!sleep && (
        <g className="pet-legs">
          <ellipse className="pet-leg-a" cx="34" cy="56.5" rx="4.2" ry="2.7" fill={tailFill} {...sp} paintOrder={po} />
          <ellipse className="pet-leg-b" cx="43" cy="56.5" rx="4.2" ry="2.7" fill={tailFill} {...sp} paintOrder={po} />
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
  /* 端坐橘白猫：对称尖耳粉内耳 + 额头S虎斑 + 宽圆猫脸白嘴套 + 尾部从臀部优雅弯起 */
  cat: [
    '................',
    '....B.......B...',
    '....BB.....BB...',
    '....BDBBSBBDB...',
    '...BBBBBSBBBBB..',
    '...BBEBBBBBEBB..',
    '...BBBCCDCCBBB..',
    '....BBCCCCCBB...',
    '.....BBCCCBB....',
    '..BB.BBCCCBB....',
    '.B..BBBCCCBBB...',
    '.B..BBBCCCBBB...',
    '.BB.BBBCCCBBB...',
    '..BBBBBCCCBBB...',
    '....BBBCCCBBB...',
    '.....CC...CC....',
  ],
  /* 四足小柴：侧身立耳 + 豆眉黑眼 + 突出白吻黑鼻 + 陶土项圈 + 卷球尾 + 白袜四足 */
  shiba: [
    '................',
    '................',
    '........BB.BB...',
    '.......BBBBBBB..',
    '.......BBCBCBB..',
    '.......BBBEBCC..',
    '..BB...BBBCCCCE.',
    '.BBBB..BBBCCCC..',
    '.BBBBBBBBBDDDB..',
    '..BBBBBBBBBBBB..',
    '...BBBBBBBBBB...',
    '...BBCCCCCCBB...',
    '...BB......BB...',
    '...CC......CC...',
    '...SS......SS...',
    '................',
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
  /* 奶油软耳小兔：一竖一微折粉内耳 + 蓬松白绒球尾 + 圆鼓脸颊 + 小粉鼻 */
  bunny: [
    '......BB........',
    '......BD..BBB...',
    '......BD..BBD...',
    '......BB..BBB...',
    '.....BBBBBBB....',
    '....BBBBBBBBB...',
    '....BBEBBBEBB...',
    '....BDBBDBBDB...',
    '.....BBBBBBB....',
    '..CCBBBBBBBB....',
    '.CCCBBBBCCBBB...',
    '..CCBBBBCCBBB...',
    '....BBBBCCBB....',
    '.....BBBBBB.....',
    '.....CC..CC.....',
    '.....SS..SS.....',
  ],
};

const PIXEL_SLEEP: Record<PetSpecies, readonly string[]> = {
  /* 团成圆球的睡猫（尖耳+卷尾护鼻） */
  cat: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '.....B...B......',
    '....BBBBBBB.....',
    '..BBBBBBBBBBB...',
    '.BBBBLLBBLLBBB..',
    '.BBBCCCCCCCCBB..',
    '..BBBBBBBBBBBB..',
    '...BBBBBBBBBB...',
    '................',
    '................',
    '................',
  ],
  /* 趴平垫下巴的睡狗（突出白吻+项圈+伸直前爪） */
  shiba: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '.........BB.B...',
    '..BB....BBBBBB..',
    '.BBBBBBBBLLCCCC.',
    '..BBBBBBDDCCCCE.',
    '..BBBBBBBBCCCCC.',
    '...CC......CC...',
    '................',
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
  /* 团成糯米团子的睡兔（长耳贴背+大绒球尾） */
  bunny: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '....BBBB........',
    '...BBDDBBB......',
    '....BBBBBBBB....',
    '..CCBBBBBBBBB...',
    '.CCCBBBLLBBLLB..',
    '..CCBBBBCCDBBB..',
    '....BBBBBBBBBB..',
    '.....BBBBBBBB...',
    '................',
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