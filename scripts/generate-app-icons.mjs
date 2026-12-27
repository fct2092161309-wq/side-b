#!/usr/bin/env node
/**
 * Side B 暖纸黑胶 App 图标 / 启动页生成器
 *
 * 零第三方依赖：仅使用 node:fs + node:zlib（手写 PNG 编码器），
 * 2×2 超采样抗锯齿，输出 5 张标准 RGBA PNG 到 assets/：
 *   - icon-only.png      1024×1024 燕麦纸底 + 居中黑胶
 *   - icon-foreground.png 1024×1024 透明底 + 黑胶缩放至自适应图标 66% 安全区
 *   - icon-background.png 1024×1024 纯 #F3ECE1
 *   - splash.png         1200×1200 浅色底 + 居中黑胶徽标
 *   - splash-dark.png    1200×1200 深色底 + 居中黑胶徽标（柔和暖边）
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

/* ------------------------------ 调色板 ------------------------------ */

const OAT = [243, 236, 225]; // #F3ECE1 燕麦纸
const INK = [17, 16, 15]; // #11100F 深夜墨
const VINYL = [43, 33, 24]; // #2B2118 黑胶
const LABEL_LIGHT = [207, 154, 128]; // #CF9A80
const LABEL_MID = [196, 128, 120]; // #C48078 陶土玫瑰
const LABEL_DARK = [176, 112, 106]; // #B0706A
const WARM_WHITE = [247, 239, 226]; // #F7EFE2 细暖白唱片纹路
const SHEEN = [255, 244, 224]; // #FFF4E0 斜角反光
const WARM_EDGE = [201, 162, 115]; // #C9A273 暖边

/* ------------------------------ PNG 编码 ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------ 栅格化 ------------------------------ */

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 绘制黑胶图标（RGBA 直通道缓冲，2×2 超采样抗锯齿）。
 * @param {{
 *   size: number,
 *   background: number[] | null,
 *   discRatio: number,
 *   holeColor: number[],
 *   warmEdge?: boolean,
 * }} options
 */
function renderVinylIcon({ size, background, discRatio, holeColor, warmEdge = false }) {
  const data = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const R = size * discRatio;

  // 纯色底（icon-background）
  if (discRatio <= 0) {
    if (background) {
      for (let i = 0; i < size * size; i += 1) {
        data[i * 4] = background[0];
        data[i * 4 + 1] = background[1];
        data[i * 4 + 2] = background[2];
        data[i * 4 + 3] = 255;
      }
    }
    return data;
  }

  const SAMPLES = 2; // 2×2 超采样
  const invSamples = 1 / (SAMPLES * SAMPLES);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let oy = 0; oy < SAMPLES; oy += 1) {
        const y = py + (oy + 0.5) / SAMPLES;
        const dy = y - cy;
        for (let ox = 0; ox < SAMPLES; ox += 1) {
          const x = px + (ox + 0.5) / SAMPLES;
          const dx = x - cx;
          const dist = Math.hypot(dx, dy);
          const t = dist / R;

          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;

          // 1) 背景
          if (background) {
            r = background[0];
            g = background[1];
            b = background[2];
            a = 1;
          }

          // 2) 深色启动页：黑胶外圈柔和暖光晕
          if (warmEdge && t > 1 && t < 1.08) {
            const k = 1 - (t - 1) / 0.08;
            const glowA = 0.22 * k * k;
            const outA = glowA + a * (1 - glowA);
            if (outA > 0) {
              r = (WARM_EDGE[0] * glowA + r * a * (1 - glowA)) / outA;
              g = (WARM_EDGE[1] * glowA + g * a * (1 - glowA)) / outA;
              b = (WARM_EDGE[2] * glowA + b * a * (1 - glowA)) / outA;
              a = outA;
            }
          }

          // 3) 黑胶本体
          if (t <= 1) {
            let cr = VINYL[0];
            let cg = VINYL[1];
            let cb = VINYL[2];

            // 斜角反光（conic 高光带）
            const angle = Math.atan2(dy, dx);
            const sheenDot = Math.cos(angle + 0.85);
            if (sheenDot > 0.55) {
              const sheenA = Math.pow((sheenDot - 0.55) / 0.45, 2) * 0.09;
              cr += (SHEEN[0] - cr) * sheenA;
              cg += (SHEEN[1] - cg) * sheenA;
              cb += (SHEEN[2] - cb) * sheenA;
            }

            // 细暖白唱片纹路（同心沟槽）
            if (t > 0.37 && t < 0.94) {
              const phase = ((t - 0.37) / 0.036) % 1;
              if (phase < 0.24) {
                const grooveA = 0.11;
                cr += (WARM_WHITE[0] - cr) * grooveA;
                cg += (WARM_WHITE[1] - cg) * grooveA;
                cb += (WARM_WHITE[2] - cb) * grooveA;
              }
            }

            // 中心贴标：陶土玫瑰径向渐变
            if (t <= 0.34) {
              const lx = dx + 0.045 * R;
              const ly = dy + 0.045 * R;
              const ld = clamp01(Math.hypot(lx, ly) / (0.38 * R));
              if (ld < 0.62) {
                const f = ld / 0.62;
                cr = LABEL_LIGHT[0] + (LABEL_MID[0] - LABEL_LIGHT[0]) * f;
                cg = LABEL_LIGHT[1] + (LABEL_MID[1] - LABEL_LIGHT[1]) * f;
                cb = LABEL_LIGHT[2] + (LABEL_MID[2] - LABEL_LIGHT[2]) * f;
              } else {
                const f = (ld - 0.62) / 0.38;
                cr = LABEL_MID[0] + (LABEL_DARK[0] - LABEL_MID[0]) * f;
                cg = LABEL_MID[1] + (LABEL_DARK[1] - LABEL_MID[1]) * f;
                cb = LABEL_MID[2] + (LABEL_DARK[2] - LABEL_MID[2]) * f;
              }
              // 贴标外缘细暗环
              if (t > 0.325) {
                const ringA = 0.16;
                cr *= 1 - ringA;
                cg *= 1 - ringA;
                cb *= 1 - ringA;
              }
            }

            // 中心孔
            if (t <= 0.062) {
              cr = holeColor[0];
              cg = holeColor[1];
              cb = holeColor[2];
            }

            // 深色启动页：深色外圈内侧柔和暖边
            if (warmEdge && t > 0.88) {
              const k = (t - 0.88) / 0.12;
              const edgeA = 0.2 * k;
              cr += (WARM_EDGE[0] - cr) * edgeA;
              cg += (WARM_EDGE[1] - cg) * edgeA;
              cb += (WARM_EDGE[2] - cb) * edgeA;
            }

            r = cr;
            g = cg;
            b = cb;
            a = 1;
          }

          // 预乘 alpha 累加
          sumR += r * a;
          sumG += g * a;
          sumB += b * a;
          sumA += a;
        }
      }

      const idx = (py * size + px) * 4;
      if (sumA > 0) {
        data[idx] = Math.round(sumR / sumA);
        data[idx + 1] = Math.round(sumG / sumA);
        data[idx + 2] = Math.round(sumB / sumA);
        data[idx + 3] = Math.round(sumA * invSamples * 255);
      }
    }
  }

  return data;
}

/* ------------------------------ 输出任务 ------------------------------ */

const scriptDir = dirname(fileURLToPath(import.meta.url));
const assetsDir = resolve(scriptDir, '..', 'assets');
mkdirSync(assetsDir, { recursive: true });

/** @type {Array<{ file: string, size: number, background: number[] | null, discRatio: number, holeColor: number[], warmEdge?: boolean }>} */
const TARGETS = [
  {
    file: 'icon-only.png',
    label: '图标（燕麦纸底 + 居中黑胶）',
    size: 1024,
    background: OAT,
    discRatio: 0.34,
    holeColor: OAT,
  },
  {
    file: 'icon-foreground.png',
    label: '自适应图标前景（透明底，66% 安全区内）',
    size: 1024,
    background: null,
    discRatio: 0.31,
    holeColor: OAT,
  },
  {
    file: 'icon-background.png',
    label: '自适应图标背景（纯燕麦纸）',
    size: 1024,
    background: OAT,
    discRatio: 0,
    holeColor: OAT,
  },
  {
    file: 'splash.png',
    label: '启动页（浅色底 + 黑胶徽标）',
    size: 1200,
    background: OAT,
    discRatio: 0.28,
    holeColor: OAT,
  },
  {
    file: 'splash-dark.png',
    label: '启动页（深色底 + 黑胶徽标暖边）',
    size: 1200,
    background: INK,
    discRatio: 0.28,
    holeColor: INK,
    warmEdge: true,
  },
];

for (const target of TARGETS) {
  const pixels = renderVinylIcon(target);
  const png = encodePng(target.size, target.size, pixels);
  const outPath = join(assetsDir, target.file);
  writeFileSync(outPath, png);
  console.log(
    `✓ ${target.file}  ${target.size}×${target.size}  ${(png.length / 1024).toFixed(1)} KB  ${target.label}`,
  );
}

console.log(`\n已生成 ${TARGETS.length} 张 PNG → ${assetsDir}`);
