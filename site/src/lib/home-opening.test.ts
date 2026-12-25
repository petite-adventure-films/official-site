import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeHomeOpening } from './home-opening';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.body.style.overflow = '';
  delete document.documentElement.dataset.homeOpening;
});

function setup(reduced = false, seen = false) {
  vi.useFakeTimers();
  document.body.innerHTML = `<video data-home-background-video></video>
    <video data-home-hero-video></video><button data-home-motion-toggle data-play="背景動画を再生" data-pause="背景動画を停止" hidden></button>`;
  document.documentElement.dataset.homeOpening = seen ? 'skip' : 'pending';
  const motion = new EventTarget() as EventTarget & { matches: boolean };
  motion.matches = reduced;
  vi.stubGlobal('matchMedia', (query: string) =>
    query.includes('reduced-motion') ? motion : { matches: true },
  );
  const states = new WeakMap<HTMLMediaElement, boolean>();
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return states.get(this) ?? true;
  });
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    states.set(this, false);
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    states.set(this, true);
    this.dispatchEvent(new Event('pause'));
  });
  const button = document.querySelector('button');
  if (!button) throw new Error('Missing motion control');
  const videos = Array.from(document.querySelectorAll('video'));
  return { motion, play, pause, button, videos };
}

describe('home background motion', () => {
  it('uses the supplied labels for both playback states', async () => {
    const { button } = setup(true);
    button.dataset.play = 'Play';
    button.dataset.pause = 'Pause';
    initializeHomeOpening();
    expect(button.textContent).toBe('Play');
    button.click();
    await Promise.resolve();
    expect(button.textContent).toBe('Pause');
  });
  it.each([false, true])('does not autoplay with reduced motion (seen: %s)', (seen) => {
    const { play, button } = setup(true, seen);
    initializeHomeOpening();
    expect(play).not.toHaveBeenCalled();
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe('背景動画を再生');
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.dataset.homeOpening).toBe('skip');
  });

  it('stops both videos, retains focus, and resumes only on request', async () => {
    const { button, videos } = setup();
    initializeHomeOpening();
    await Promise.resolve();
    button.focus();
    button.click();
    expect(videos.every((video) => video.paused)).toBe(true);
    expect(button.textContent).toBe('背景動画を再生');
    expect(document.activeElement).toBe(button);
    await vi.advanceTimersByTimeAsync(10000);
    expect(videos.every((video) => video.paused)).toBe(true);
    button.click();
    await Promise.resolve();
    expect(videos.every((video) => !video.paused)).toBe(true);
    expect(button.textContent).toBe('背景動画を停止');
  });

  it('stops when reduced motion is enabled and does not resume when disabled', async () => {
    const { motion, videos } = setup();
    initializeHomeOpening();
    await Promise.resolve();
    motion.matches = true;
    motion.dispatchEvent(new Event('change'));
    expect(videos.every((video) => video.paused)).toBe(true);
    expect(document.documentElement.dataset.homeOpening).toBe('complete');
    motion.matches = false;
    motion.dispatchEvent(new Event('change'));
    expect(videos.every((video) => video.paused)).toBe(true);
  });

  it('allows retry after autoplay is rejected', async () => {
    const { play, button } = setup();
    play.mockRejectedValue(new Error('autoplay blocked'));
    initializeHomeOpening();
    await Promise.resolve();
    await Promise.resolve();
    expect(button.textContent).toBe('背景動画を再生');
    button.click();
    expect(play).toHaveBeenCalledTimes(4);
    await Promise.resolve();
  });

  it('does not restart after a pending play resolves following stop', async () => {
    const { play, pause, button } = setup();
    let resolve!: () => void;
    play.mockReturnValue(
      new Promise<void>((done) => {
        resolve = done;
      }),
    );
    initializeHomeOpening();
    button.click();
    pause.mockClear();
    resolve();
    await Promise.resolve();
    expect(pause).toHaveBeenCalledTimes(2);
    expect(button.textContent).toBe('背景動画を再生');
  });
});
