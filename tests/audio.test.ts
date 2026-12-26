import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  audioPlayer,
  getSnapshot,
  play,
  resetAudioPlayer,
  stop,
  subscribe,
  toggle,
} from '../src/lib/audio';

class FakeAudio {
  static instances: FakeAudio[] = [];
  static playImpl: () => Promise<void> = () => Promise.resolve();

  src = '';
  currentTime = 0;
  listeners: Record<string, Array<() => void>> = {};
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(() => FakeAudio.playImpl());
  pause = vi.fn();

  constructor(url?: string) {
    this.src = url ?? '';
    FakeAudio.instances.push(this);
  }

  addEventListener(event: string, listener: () => void): void {
    this.listeners[event] = [...(this.listeners[event] ?? []), listener];
  }

  emit(event: 'ended' | 'error'): void {
    if (event === 'ended') this.onended?.();
    else this.onerror?.();
    for (const listener of this.listeners[event] ?? []) listener();
  }
}

const URL_A = 'https://audio.example.com/a.m4a';
const URL_B = 'https://audio.example.com/b.m4a';

beforeEach(() => {
  vi.useFakeTimers();
  FakeAudio.instances = [];
  FakeAudio.playImpl = () => Promise.resolve();
  resetAudioPlayer();
  vi.stubGlobal('Audio', FakeAudio);
});

afterEach(() => {
  resetAudioPlayer();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('turntable audio player · 启停序列', () => {
  it('初始为 idle，getSnapshot 引用稳定', () => {
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
    expect(getSnapshot()).toBe(audioPlayer.getSnapshot());
    expect(getSnapshot()).toBe(getSnapshot());
  });

  it('play：立刻 spinning_up，300ms 后落臂 playing 并播放音频', () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);
    play('entry-1', URL_A);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'spinning_up' });
    expect(FakeAudio.instances).toHaveLength(0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toBe(getSnapshot());

    vi.advanceTimersByTime(299);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'spinning_up' });
    expect(FakeAudio.instances).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'playing' });
    expect(FakeAudio.instances).toHaveLength(1);
    const audio = FakeAudio.instances[0];
    expect(audio.src).toBe(URL_A);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    const callsBeforeStop = listener.mock.calls.length;
    stop();
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
    expect(audio.pause).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(callsBeforeStop);
  });

  it('stop：playing 时抬臂进入 stopping，1200ms 后归 idle', () => {
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    const audio = FakeAudio.instances[0];
    stop();
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
    expect(audio.pause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1199);
    expect(getSnapshot().phase).toBe('stopping');
    vi.advanceTimersByTime(1);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
  });

  it('stop：spinning_up 期间停止会取消落针，绝不播放音频', () => {
    play('entry-1', URL_A);
    expect(getSnapshot().phase).toBe('spinning_up');
    stop();
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
    vi.advanceTimersByTime(300);
    expect(FakeAudio.instances).toHaveLength(0);
    expect(getSnapshot().phase).toBe('stopping');
    vi.advanceTimersByTime(899);
    expect(getSnapshot().phase).toBe('stopping');
    vi.advanceTimersByTime(1);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
  });

  it('30 秒播完 ended：自动抬臂 stopping → 1200ms 后 idle', () => {
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    const audio = FakeAudio.instances[0];
    audio.emit('ended');
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
  });

  it('idle 时 stop 无副作用', () => {
    const listener = vi.fn();
    subscribe(listener);
    stop();
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('turntable audio player · toggle 与单曲互斥', () => {
  it('toggle 同一首：播放中再点停止，停止/空闲后再点重新起转', () => {
    toggle('entry-1', URL_A);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'spinning_up' });
    toggle('entry-1', URL_A);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });

    toggle('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'playing' });
    toggle('entry-1', URL_A);
    expect(getSnapshot()).toEqual({ entryId: 'entry-1', phase: 'stopping' });
  });

  it('全局单曲互斥：开始另一首先停旧音频，旧 ended 不再影响新曲', () => {
    play('a', URL_A);
    vi.advanceTimersByTime(300);
    const audioA = FakeAudio.instances[0];
    expect(getSnapshot()).toEqual({ entryId: 'a', phase: 'playing' });

    play('b', URL_B);
    expect(getSnapshot()).toEqual({ entryId: 'b', phase: 'spinning_up' });
    expect(audioA.pause).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    expect(getSnapshot()).toEqual({ entryId: 'b', phase: 'playing' });
    expect(FakeAudio.instances).toHaveLength(2);
    const audioB = FakeAudio.instances[1];
    expect(audioB.src).toBe(URL_B);
    expect(audioB.play).toHaveBeenCalledTimes(1);

    audioA.emit('ended');
    expect(getSnapshot()).toEqual({ entryId: 'b', phase: 'playing' });
    audioB.emit('ended');
    expect(getSnapshot()).toEqual({ entryId: 'b', phase: 'stopping' });
  });
});

describe('turntable audio player · 失败与离线不伪装播放', () => {
  it('play() Promise 被拒绝：停止并标记 error', async () => {
    FakeAudio.playImpl = () => Promise.reject(new Error('blocked'));
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    await Promise.resolve();
    await Promise.resolve();
    expect(getSnapshot()).toEqual({
      entryId: 'entry-1',
      phase: 'stopping',
      error: true,
    });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });
  });

  it('play() 同步抛错：平滑 stopping → idle 并标记 error', () => {
    FakeAudio.playImpl = () => {
      throw new Error('boom');
    };
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    expect(getSnapshot()).toEqual({
      entryId: 'entry-1',
      phase: 'stopping',
      error: true,
    });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });
  });

  it('音频 error 事件：抬臂并标记 error', () => {
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    const audio = FakeAudio.instances[0];
    audio.emit('error');
    expect(getSnapshot()).toEqual({
      entryId: 'entry-1',
      phase: 'stopping',
      error: true,
    });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });
  });

  it('Audio 不可用 / 离线 / 空 URL：不伪装播放，转入 stopping → idle', () => {
    vi.stubGlobal('Audio', undefined);
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    expect(getSnapshot()).toEqual({
      entryId: 'entry-1',
      phase: 'stopping',
      error: true,
    });
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });

    resetAudioPlayer();
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('navigator', { onLine: false });
    play('entry-2', URL_B);
    expect(getSnapshot()).toEqual({
      entryId: 'entry-2',
      phase: 'stopping',
      error: true,
    });
    expect(FakeAudio.instances).toHaveLength(0);
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });

    resetAudioPlayer();
    vi.stubGlobal('navigator', { onLine: true });
    play('entry-3', '   ');
    expect(getSnapshot()).toEqual({
      entryId: 'entry-3',
      phase: 'stopping',
      error: true,
    });
    expect(FakeAudio.instances).toHaveLength(0);
  });

  it('新一次成功播放会清除上次 error 标记', () => {
    vi.stubGlobal('navigator', { onLine: false });
    play('entry-1', URL_A);
    vi.advanceTimersByTime(1200);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle', error: true });

    vi.stubGlobal('navigator', { onLine: true });
    play('entry-2', URL_B);
    expect(getSnapshot()).toEqual({ entryId: 'entry-2', phase: 'spinning_up' });
    vi.advanceTimersByTime(300);
    expect(getSnapshot()).toEqual({ entryId: 'entry-2', phase: 'playing' });
  });
});

describe('turntable audio player · 订阅与清理', () => {
  it('subscribe 推送状态变化，取消订阅后不再收到通知', () => {
    const a = vi.fn();
    const b = vi.fn();
    const unsubscribeA = subscribe(a);
    subscribe(b);
    play('entry-1', URL_A);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    unsubscribeA();
    vi.advanceTimersByTime(300);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    expect(b.mock.calls[1][0]).toEqual({ entryId: 'entry-1', phase: 'playing' });
  });

  it('单个监听器抛错不影响其他监听器', () => {
    const throwing = vi.fn(() => {
      throw new Error('listener boom');
    });
    const healthy = vi.fn();
    subscribe(throwing);
    subscribe(healthy);
    play('entry-1', URL_A);
    expect(throwing).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
  });

  it('resetAudioPlayer 取消计时器与音频并回到 idle', () => {
    play('entry-1', URL_A);
    vi.advanceTimersByTime(300);
    const audio = FakeAudio.instances[0];
    resetAudioPlayer();
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
    expect(audio.pause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(getSnapshot()).toEqual({ entryId: null, phase: 'idle' });
  });
});
