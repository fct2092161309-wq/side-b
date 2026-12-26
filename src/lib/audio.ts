export type PlaybackPhase = 'idle' | 'spinning_up' | 'playing' | 'stopping';

export interface PlaybackSnapshot {
  entryId: string | null;
  phase: PlaybackPhase;
  error?: boolean;
}

export type PlaybackListener = (snapshot: PlaybackSnapshot) => void;

export interface AudioPlayer {
  play(entryId: string, previewUrl: string): void;
  stop(): void;
  toggle(entryId: string, previewUrl: string): void;
  subscribe(listener: PlaybackListener): () => void;
  getSnapshot(): PlaybackSnapshot;
}

/** 碟片先转 300ms → 唱臂落下出声；停止时抬臂 → 1200ms 减速停稳 */
const SPIN_UP_MS = 300;
const STOP_MS = 1200;

let snapshot: PlaybackSnapshot = { entryId: null, phase: 'idle' };
const listeners = new Set<PlaybackListener>();
let spinTimer: ReturnType<typeof setTimeout> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let audioEl: HTMLAudioElement | null = null;
let generation = 0;

function sameSnapshot(a: PlaybackSnapshot, b: PlaybackSnapshot): boolean {
  return (
    a.entryId === b.entryId &&
    a.phase === b.phase &&
    a.error === b.error
  );
}

function setSnapshot(next: PlaybackSnapshot): void {
  if (sameSnapshot(snapshot, next)) return;
  snapshot = next;
  for (const listener of [...listeners]) {
    try {
      listener(snapshot);
    } catch {
      // 单个订阅者异常不影响其他订阅者
    }
  }
}

function clearSpinTimer(): void {
  if (spinTimer !== null) {
    clearTimeout(spinTimer);
    spinTimer = null;
  }
}

function clearStopTimer(): void {
  if (stopTimer !== null) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
}

function pauseAudio(): void {
  const el = audioEl;
  if (!el) return;
  try {
    el.pause();
  } catch {
    // 忽略暂停异常
  }
  try {
    el.onended = null;
    el.onerror = null;
  } catch {
    // 忽略只读/模拟 Audio 的属性赋值异常
  }
  audioEl = null;
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function beginStopping(
  entryId: string | null,
  errorFlag: boolean,
  gen: number,
): void {
  clearSpinTimer();
  clearStopTimer();
  pauseAudio();
  const stopping: PlaybackSnapshot = { entryId, phase: 'stopping' };
  if (errorFlag) stopping.error = true;
  setSnapshot(stopping);
  stopTimer = setTimeout(() => {
    stopTimer = null;
    if (gen !== generation) return;
    const idle: PlaybackSnapshot = { entryId: null, phase: 'idle' };
    if (errorFlag) idle.error = true;
    setSnapshot(idle);
  }, STOP_MS);
}

function failPlayback(entryId: string | null, gen: number): void {
  if (gen !== generation) return;
  const failGen = ++generation;
  beginStopping(entryId, true, failGen);
}

function startAudio(entryId: string, url: string, gen: number): void {
  if (gen !== generation) return;
  try {
    if (typeof Audio === 'undefined') {
      throw new Error('Audio unavailable');
    }
    const el = new Audio(url);
    try {
      el.src = url;
    } catch {
      // 模拟 Audio 可能只读 src
    }
    try {
      el.currentTime = 0;
    } catch {
      // 模拟 Audio 可能不支持 currentTime
    }
    audioEl = el;

    const onEnded = (): void => {
      if (gen !== generation) return;
      const stopGen = ++generation;
      beginStopping(entryId, false, stopGen);
    };
    const onError = (): void => {
      if (gen !== generation) return;
      const failGen = ++generation;
      beginStopping(entryId, true, failGen);
    };
    if (typeof el.addEventListener === 'function') {
      el.addEventListener('ended', onEnded);
      el.addEventListener('error', onError);
    }
    try {
      el.onended = onEnded;
      el.onerror = onError;
    } catch {
      // 模拟 Audio 可能没有 onended/onerror
    }

    const playResult: unknown = el.play();
    if (
      playResult &&
      typeof (playResult as Promise<void>).then === 'function'
    ) {
      (playResult as Promise<void>).then(undefined, () => {
        failPlayback(entryId, gen);
      });
    } else if (playResult === false) {
      failPlayback(entryId, gen);
      return;
    }
    if (gen !== generation) return;
    setSnapshot({ entryId, phase: 'playing' });
  } catch {
    failPlayback(entryId, gen);
  }
}

function play(entryId: string, previewUrl: string): void {
  const id = typeof entryId === 'string' ? entryId.trim() : '';
  const url = typeof previewUrl === 'string' ? previewUrl.trim() : '';
  const gen = ++generation;
  clearSpinTimer();
  clearStopTimer();
  pauseAudio();
  if (!id || !url || isOffline()) {
    beginStopping(id || null, true, gen);
    return;
  }
  setSnapshot({ entryId: id, phase: 'spinning_up' });
  spinTimer = setTimeout(() => {
    spinTimer = null;
    if (gen !== generation) return;
    startAudio(id, url, gen);
  }, SPIN_UP_MS);
}

function stop(): void {
  if (snapshot.phase === 'idle' || snapshot.phase === 'stopping') return;
  const gen = ++generation;
  beginStopping(snapshot.entryId, false, gen);
}

function toggle(entryId: string, previewUrl: string): void {
  if (
    snapshot.entryId === entryId &&
    (snapshot.phase === 'playing' || snapshot.phase === 'spinning_up')
  ) {
    stop();
    return;
  }
  play(entryId, previewUrl);
}

function subscribe(listener: PlaybackListener): () => void {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PlaybackSnapshot {
  return snapshot;
}

/** 仅供测试/卸载清理：取消计时器与音频并回到初始态 */
export function resetAudioPlayer(): void {
  generation += 1;
  clearSpinTimer();
  clearStopTimer();
  pauseAudio();
  snapshot = { entryId: null, phase: 'idle' };
  listeners.clear();
}

export const audioPlayer: AudioPlayer = {
  play,
  stop,
  toggle,
  subscribe,
  getSnapshot,
};

/** 别名：便于不同调用方以轮播/控制器语义引用同一单例 */
export const turntablePlayer = audioPlayer;
export const audioController = audioPlayer;
export const turntableAudio = audioPlayer;

export default audioPlayer;

export { play, stop, toggle, subscribe, getSnapshot };
