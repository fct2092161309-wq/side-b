import { describe, expect, it } from 'vitest';
import {
  createSpring2D,
  SPRING_CARD,
  SPRING_SNAPPY,
  computeDragTorque,
  computeFlipDelta,
  rubberBand,
  stepSpring,
} from '../src/lib/motion';
import type { Spring2DPoint, SpringState } from '../src/lib/motion';

interface RafStub {
  pendingCount(): number;
  flush(timestampMs: number): void;
  restore(): void;
}

/**
 * 在 node 测试环境注入可控 rAF：flush() 只触发当前这一帧的回调，
 * 回调内新调度的下一帧留在队列里等待下一次 flush。
 */
function installRafStub(): RafStub {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();

  const raf = ((callback: FrameRequestCallback): number => {
    const id = nextId++;
    queue.set(id, callback);
    return id;
  }) as typeof requestAnimationFrame;

  const cancel = ((id: number): void => {
    queue.delete(id);
  }) as typeof cancelAnimationFrame;

  globalThis.requestAnimationFrame = raf;
  globalThis.cancelAnimationFrame = cancel;

  return {
    pendingCount: () => queue.size,
    flush(timestampMs: number): void {
      const batch = [...queue.entries()];
      queue.clear();
      for (const [, callback] of batch) callback(timestampMs);
    },
    restore(): void {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancel;
    },
  };
}

/** 以固定 16ms 帧间隔推进，返回下一帧应使用的时间戳 */
function pump(
  stub: RafStub,
  runner: { isRunning(): boolean },
  startTime: number,
  maxFrames: number,
): number {
  let t = startTime;
  for (let i = 0; i < maxFrames && runner.isRunning(); i++) {
    stub.flush(t);
    t += 16;
  }
  return t;
}

describe('弹簧预设', () => {
  it('SPRING_CARD / SPRING_SNAPPY 参数精确', () => {
    expect(SPRING_CARD).toEqual({
      stiffness: 320,
      damping: 28,
      mass: 1,
      restDelta: 0.2,
      restSpeed: 0.5,
    });
    expect(SPRING_SNAPPY).toEqual({
      stiffness: 420,
      damping: 32,
      mass: 1,
      restDelta: 0.2,
      restSpeed: 0.5,
    });
  });
});

describe('stepSpring', () => {
  it('半隐式欧拉单步：先用新速度再更新位置', () => {
    const next = stepSpring({ value: 0, velocity: 0 }, 100, 1 / 60, SPRING_CARD);
    const expectedVelocity = (320 * 100) / 60;
    const expectedValue = (expectedVelocity / 60);
    expect(next.velocity).toBeCloseTo(expectedVelocity, 6);
    expect(next.value).toBeCloseTo(expectedValue, 6);
    expect(next.done).toBe(false);
  });

  it('dtSec 钳制到 [0, 0.032]，负值 / NaN / 0 不产生位移', () => {
    const state: SpringState = { value: 0, velocity: 0 };
    expect(stepSpring(state, 100, 1, SPRING_CARD)).toEqual(
      stepSpring(state, 100, 0.032, SPRING_CARD),
    );
    expect(stepSpring(state, 100, 0.5, SPRING_CARD)).toEqual(
      stepSpring(state, 100, 0.032, SPRING_CARD),
    );
    for (const badDt of [-1, 0, Number.NaN]) {
      const next = stepSpring(state, 100, badDt, SPRING_CARD);
      expect(next).toEqual({ value: 0, velocity: 0, done: false });
    }
  });

  it('mass 增大惯性：相同力下首步速度按质量反比减小', () => {
    const m1 = stepSpring({ value: 0, velocity: 0 }, 100, 1 / 60, SPRING_CARD);
    const m2 = stepSpring({ value: 0, velocity: 0 }, 100, 1 / 60, {
      ...SPRING_CARD,
      mass: 2,
    });
    expect(m2.velocity).toBeCloseTo(m1.velocity / 2, 9);
    expect(m2.value).toBeCloseTo(m1.value / 2, 9);
  });

  it('阻尼消耗速度并把弹簧拉向目标', () => {
    const next = stepSpring({ value: 0, velocity: 100 }, 0, 1 / 60, {
      stiffness: 0,
      damping: 28,
      mass: 1,
    });
    expect(next.velocity).toBeLessThan(100);
    expect(next.velocity).toBeGreaterThan(0);
    expect(next.value).toBeGreaterThan(0);
  });

  it('到达静止阈值时吸附到 target 且速度清零', () => {
    const next = stepSpring({ value: 99.9, velocity: 0.1 }, 100, 0, SPRING_CARD);
    expect(next).toEqual({ value: 100, velocity: 0, done: true });
    // 步进后仍在阈值内（位移与速度都小于静止阈值）同样吸附
    const settled = stepSpring({ value: 100, velocity: 0 }, 100, 1 / 60, SPRING_CARD);
    expect(settled).toEqual({ value: 100, velocity: 0, done: true });
    // 已经处于静止位置时立即完成
    expect(stepSpring({ value: 42, velocity: 0 }, 42, 1 / 60, SPRING_CARD)).toEqual({
      value: 42,
      velocity: 0,
      done: true,
    });
  });

  it('restDelta / restSpeed 阈值同时满足才算完成', () => {
    const cfg = { stiffness: 320, damping: 28, mass: 1, restDelta: 0.1, restSpeed: 0.5 };
    const outside = stepSpring({ value: 10.15, velocity: 0 }, 10, 0, cfg);
    expect(outside.done).toBe(false);
    expect(outside.value).toBeCloseTo(10.15, 9);
    // 距离够近但速度仍大：不算静止
    const tooFast = stepSpring({ value: 10, velocity: 5 }, 10, 0, cfg);
    expect(tooFast.done).toBe(false);
    const bothClose = stepSpring({ value: 10.05, velocity: 0.2 }, 10, 0, cfg);
    expect(bothClose).toEqual({ value: 10, velocity: 0, done: true });
  });

  it('不修改传入的 state 对象', () => {
    const state = { value: 0, velocity: 0 };
    stepSpring(state, 100, 1 / 60, SPRING_CARD);
    expect(state).toEqual({ value: 0, velocity: 0 });
  });

  it('SPRING_CARD 与 SPRING_SNAPPY 均在有限帧内收敛并吸附', () => {
    for (const preset of [SPRING_CARD, SPRING_SNAPPY]) {
      let state: SpringState & { done: boolean } = {
        value: 0,
        velocity: 0,
        done: false,
      };
      let frames = 0;
      while (!state.done && frames < 300) {
        state = stepSpring({ value: state.value, velocity: state.velocity }, 200, 1 / 60, preset);
        frames += 1;
      }
      expect(state.done).toBe(true);
      expect(frames).toBeLessThan(300);
      expect(state.value).toBe(200);
      expect(state.velocity).toBe(0);
    }
  });

  it('配置缺省时回退到 SPRING_CARD', () => {
    const next = stepSpring({ value: 0, velocity: 0 }, 100, 1 / 60);
    expect(next).toEqual(stepSpring({ value: 0, velocity: 0 }, 100, 1 / 60, SPRING_CARD));
  });
});

describe('computeFlipDelta', () => {
  it('算出从 last 逆推回 first 的位移与缩放', () => {
    const delta = computeFlipDelta(
      { left: 10, top: 20, width: 100, height: 50 },
      { left: 110, top: 70, width: 200, height: 100 },
    );
    expect(delta).not.toBeNull();
    expect(delta!.dx).toBeCloseTo(-100, 9);
    expect(delta!.dy).toBeCloseTo(-50, 9);
    expect(delta!.sx).toBeCloseTo(0.5, 9);
    expect(delta!.sy).toBeCloseTo(0.5, 9);
  });

  it('堆叠卡片展开方向：first 小、last 大 → 缩放 < 1 且位移指向堆中心', () => {
    const delta = computeFlipDelta(
      { left: 80, top: 120, width: 120, height: 160 },
      { left: 20, top: 40, width: 240, height: 320 },
    );
    expect(delta).toEqual({ dx: 60, dy: 80, sx: 0.5, sy: 0.5 });
  });

  it('零尺寸或非法矩形返回 null', () => {
    const rect = { left: 0, top: 0, width: 100, height: 100 };
    expect(computeFlipDelta(rect, { ...rect, width: 0 })).toBeNull();
    expect(computeFlipDelta(rect, { ...rect, height: 0 })).toBeNull();
    expect(computeFlipDelta({ ...rect, width: 0 }, rect)).toBeNull();
    expect(
      computeFlipDelta({ left: 0, top: 0, width: 100, height: 100 }, { ...rect, left: Number.NaN }),
    ).toBeNull();
  });

  it('位移 < 0.5px 且缩放约为 1 时返回 null', () => {
    const rect = { left: 30, top: 40, width: 200, height: 300 };
    expect(computeFlipDelta(rect, { ...rect })).toBeNull();
    expect(computeFlipDelta(rect, { ...rect, left: 30.4, top: 40.4 })).toBeNull();
    // 尺寸细微抖动（<0.1%）也忽略
    expect(computeFlipDelta(rect, { ...rect, width: 200.1, height: 300.1 })).toBeNull();
  });

  it('位移达到 0.5px 或尺寸变化明显时返回非 null', () => {
    const rect = { left: 30, top: 40, width: 200, height: 300 };
    const shifted = computeFlipDelta(rect, { ...rect, left: 30.5 });
    expect(shifted).not.toBeNull();
    expect(shifted!.dx).toBeCloseTo(-0.5, 9);
    const scaled = computeFlipDelta(rect, { ...rect, width: 100 });
    expect(scaled).not.toBeNull();
    expect(scaled!.sx).toBeCloseTo(2, 9);
    expect(scaled!.sy).toBeCloseTo(1, 9);
  });
});

describe('computeDragTorque', () => {
  it('无水平位移或无纵向抓点偏移时不产生力矩（结果为 +0）', () => {
    expect(Object.is(computeDragTorque(0, 0.8), 0)).toBe(true);
    expect(Object.is(computeDragTorque(120, 0), 0)).toBe(true);
    expect(computeDragTorque(120, 0, 0)).toBe(0);
  });

  it('抓点靠下向右拖为逆时针负角，靠上为正角，方向随 dx 翻转', () => {
    const bottom = computeDragTorque(80, 0.5);
    expect(bottom).toBeLessThan(0);
    const top = computeDragTorque(80, -0.5);
    expect(top).toBeGreaterThan(0);
    expect(top).toBeCloseTo(-bottom, 9);
    expect(computeDragTorque(-80, 0.5)).toBeCloseTo(-bottom, 9);
  });

  it('随位移单调增大并钳制在 ±maxDeg（默认 14°）', () => {
    const small = computeDragTorque(40, 1);
    const medium = computeDragTorque(120, 1);
    const huge = computeDragTorque(10000, 1);
    expect(Math.abs(small)).toBeLessThan(Math.abs(medium));
    expect(Math.abs(medium)).toBeLessThan(Math.abs(huge));
    expect(huge).toBe(-14);
    expect(computeDragTorque(10000, -1)).toBe(14);
  });

  it('归一化抓点偏移超出 ±1 时被钳制，自定义 maxDeg 生效', () => {
    expect(computeDragTorque(160, 5)).toBe(computeDragTorque(160, 1));
    expect(computeDragTorque(160, -5)).toBe(computeDragTorque(160, -1));
    expect(computeDragTorque(160, 1, 22)).toBe(-22);
    expect(Math.abs(computeDragTorque(100, 1, 22))).toBeLessThanOrEqual(22);
  });
});

describe('rubberBand', () => {
  it('零点返回 +0，正负方向严格对称', () => {
    expect(Object.is(rubberBand(0, 100), 0)).toBe(true);
    expect(rubberBand(-40, 100)).toBe(-rubberBand(40, 100));
    expect(rubberBand(-80, 100)).toBeCloseTo(-rubberBand(80, 100), 12);
  });

  it('随距离单调递增且始终小于 maxRange', () => {
    const distances = [1, 10, 40, 120, 500, 5000];
    let prev = 0;
    for (const d of distances) {
      const out = rubberBand(d, 100);
      expect(out).toBeGreaterThan(prev);
      expect(out).toBeLessThan(100);
      expect(out).toBeGreaterThan(0);
      prev = out;
    }
    expect(rubberBand(1e9, 100)).toBeLessThan(100);
    expect(rubberBand(1e9, 100)).toBeCloseTo(100, 3);
  });

  it('factor 越大阻尼越小（位移越大）；factor=0 或 maxRange<=0 返回 0', () => {
    const soft = rubberBand(50, 100, 0.2);
    const normal = rubberBand(50, 100, 0.55);
    const loose = rubberBand(50, 100, 0.9);
    expect(soft).toBeLessThan(normal);
    expect(normal).toBeLessThan(loose);
    expect(soft).toBeGreaterThan(0);
    expect(Object.is(rubberBand(50, 100, 0), 0)).toBe(true);
    expect(Object.is(rubberBand(50, 100, -1), 0)).toBe(true);
    expect(Object.is(rubberBand(50, 0), 0)).toBe(true);
    expect(Object.is(rubberBand(50, -10), 0)).toBe(true);
  });
});

describe('createSpring2D', () => {
  it('start 后从 from 坐标零跳变接管，并驱动到目标后触发 onComplete', () => {
    const stub = installRafStub();
    try {
      const updates: Spring2DPoint[] = [];
      let completions = 0;
      const runner = createSpring2D(
        (pos) => updates.push(pos),
        () => {
          completions += 1;
        },
      );

      expect(runner.isRunning()).toBe(false);
      expect(runner.current()).toEqual({ x: 0, y: 0 });

      runner.start({ x: 10, y: -20 }, { x: 110, y: 60 });
      expect(runner.isRunning()).toBe(true);
      expect(runner.current()).toEqual({ x: 10, y: -20 });
      expect(stub.pendingCount()).toBe(1);

      pump(stub, runner, 0, 300);

      expect(runner.isRunning()).toBe(false);
      expect(completions).toBe(1);
      expect(runner.current()).toEqual({ x: 110, y: 60 });
      expect(updates.length).toBeGreaterThan(10);
      expect(updates[updates.length - 1]).toEqual({ x: 110, y: 60 });
    } finally {
      stub.restore();
    }
  });

  it('尊重松手初速度 (vx, vy)：带初速度时先越过目标方向运动', () => {
    const stub = installRafStub();
    try {
      const runner = createSpring2D(() => {});
      runner.start({ x: 0, y: 0, vx: 800, vy: -400 }, { x: 0, y: 0 });
      // 第一帧建立时间基准（dt≈0），第二帧按 16ms 积分
      stub.flush(0);
      stub.flush(16);
      const pos = runner.current();
      expect(pos.x).toBeGreaterThan(0);
      expect(pos.y).toBeLessThan(0);
      // 继续推进最终回到目标
      let t = 32;
      for (let i = 0; i < 400 && runner.isRunning(); i++) {
        stub.flush(t);
        t += 16;
      }
      expect(runner.isRunning()).toBe(false);
      expect(runner.current()).toEqual({ x: 0, y: 0 });
    } finally {
      stub.restore();
    }
  });

  it('中途再次 start 从当前坐标无缝打断，不触发旧 onComplete', () => {
    const stub = installRafStub();
    try {
      let completions = 0;
      const runner = createSpring2D(
        () => {},
        () => {
          completions += 1;
        },
      );
      runner.start({ x: 0, y: 0 }, { x: 200, y: 0 });
      stub.flush(0);
      stub.flush(16);
      stub.flush(32);

      const mid = runner.current();
      expect(mid.x).toBeGreaterThan(0);
      expect(mid.x).toBeLessThan(200);

      runner.start({ x: mid.x, y: mid.y }, { x: 50, y: 30 }, SPRING_SNAPPY);
      expect(runner.current()).toEqual(mid);
      expect(runner.isRunning()).toBe(true);
      expect(stub.pendingCount()).toBe(1);
      expect(completions).toBe(0);

      pump(stub, runner, 48, 400);
      expect(runner.isRunning()).toBe(false);
      expect(runner.current()).toEqual({ x: 50, y: 30 });
      expect(completions).toBe(1);
    } finally {
      stub.restore();
    }
  });

  it('stop() 取消挂起帧、保留当前位置且不触发 onComplete，停后可重新 start', () => {
    const stub = installRafStub();
    try {
      const updates: Spring2DPoint[] = [];
      let completions = 0;
      const runner = createSpring2D(
        (pos) => updates.push(pos),
        () => {
          completions += 1;
        },
      );
      runner.start({ x: 0, y: 0 }, { x: 200, y: 0 });
      stub.flush(0);
      stub.flush(16);

      const stoppedAt = runner.current();
      expect(stoppedAt.x).toBeGreaterThan(0);
      const updatesBeforeStop = updates.length;

      runner.stop();
      expect(runner.isRunning()).toBe(false);
      expect(stub.pendingCount()).toBe(0);
      expect(runner.current()).toEqual(stoppedAt);

      // 已无挂起帧，继续 flush 不产生任何更新
      stub.flush(32);
      stub.flush(48);
      expect(runner.current()).toEqual(stoppedAt);
      expect(updates.length).toBe(updatesBeforeStop);
      expect(completions).toBe(0);

      // 空闲时重复 stop 安全
      runner.stop();
      expect(runner.isRunning()).toBe(false);

      runner.start({ x: stoppedAt.x, y: stoppedAt.y }, { x: 20, y: 10 });
      expect(runner.current()).toEqual(stoppedAt);
      expect(runner.isRunning()).toBe(true);
      pump(stub, runner, 64, 400);
      expect(runner.current()).toEqual({ x: 20, y: 10 });
      expect(completions).toBe(1);
    } finally {
      stub.restore();
    }
  });

  it('已在目标位置时首帧即完成；省略 onComplete 也正常运行', () => {
    const stub = installRafStub();
    try {
      const updates: Spring2DPoint[] = [];
      const runner = createSpring2D((pos) => updates.push(pos));
      runner.start({ x: 5, y: 5 }, { x: 5, y: 5 });
      expect(runner.isRunning()).toBe(true);
      stub.flush(0);
      expect(runner.isRunning()).toBe(false);
      expect(runner.current()).toEqual({ x: 5, y: 5 });
      expect(updates[updates.length - 1]).toEqual({ x: 5, y: 5 });
      expect(stub.pendingCount()).toBe(0);
    } finally {
      stub.restore();
    }
  });

  it('onUpdate 内调用 stop() 会阻止后续调度与 onComplete', () => {
    const stub = installRafStub();
    try {
      let completed = false;
      const runner = createSpring2D(
        () => {
          runner.stop();
        },
        () => {
          completed = true;
        },
      );
      runner.start({ x: 0, y: 0 }, { x: 0, y: 0 });
      stub.flush(0);
      expect(runner.isRunning()).toBe(false);
      expect(completed).toBe(false);
      expect(stub.pendingCount()).toBe(0);
    } finally {
      stub.restore();
    }
  });
});
