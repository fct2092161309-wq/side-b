import { useRef, type PointerEvent } from 'react';

interface PinchOptions {
  /** 双指张开超过 outThreshold 时触发（一次） */
  onPinchOut?: () => void;
  /** 双指捏合低于 inThreshold 时触发（一次） */
  onPinchIn?: () => void;
  outThreshold?: number;
  inThreshold?: number;
}

/**
 * 触屏双指捏合手势（Side B spec §2）：跟踪容器上的两个指针，
 * 距离比越过阈值即触发一次回调，抬起任一指后重置。
 * 返回的指针处理器挂在容器上，内部按钮事件正常冒泡不受影响。
 */
export function usePinch({
  onPinchOut,
  onPinchIn,
  outThreshold = 1.18,
  inThreshold = 0.84,
}: PinchOptions) {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const baseDist = useRef(0);
  const fired = useRef(false);

  const distance = (): number => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      baseDist.current = distance();
      fired.current = false;
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>): void => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size !== 2 || baseDist.current <= 0 || fired.current) return;
    const ratio = distance() / baseDist.current;
    if (onPinchOut && ratio > outThreshold) {
      fired.current = true;
      onPinchOut();
    } else if (onPinchIn && ratio < inThreshold) {
      fired.current = true;
      onPinchIn();
    }
  };

  const release = (event: PointerEvent<HTMLElement>): void => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) {
      baseDist.current = 0;
      fired.current = false;
    }
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: release,
    onPointerCancel: release,
  };
}
