const HOME_OPENING_KEY = 'paf:home-opening:v1';

export const initializeHomeOpening = () => {
  const root = document.documentElement;
  const backgroundVideo = document.querySelector<HTMLVideoElement>('[data-home-background-video]');
  const heroVideo = document.querySelector<HTMLVideoElement>('[data-home-hero-video]');
  const hero = document.querySelector<HTMLElement>('[data-home-hero]');
  const introMessage = document.querySelector<HTMLElement>('[data-home-intro-message]');
  const isDesktop = window.matchMedia('(min-width: 768px)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionToggle = document.querySelector<HTMLButtonElement>('[data-home-motion-toggle]');
  const videos = [backgroundVideo, heroVideo].filter(
    (video): video is HTMLVideoElement => video !== null,
  );
  let playbackRequested = !reducedMotion.matches;
  const wantsPlayback = () => playbackRequested;
  let playbackVersion = 0;
  let pendingPlayback = 0;
  const previousBodyOverflow = document.body.style.overflow;

  const unlockPage = () => {
    document.body.style.overflow = previousBodyOverflow;
  };

  const rememberOpening = () => {
    try {
      sessionStorage.setItem(HOME_OPENING_KEY, 'seen');
    } catch {
      // Storageが使えなくても、OP自体は再生できる。
    }
  };

  const playVideo = async (video: HTMLVideoElement | null) => {
    if (!video || !playbackRequested) return false;
    const version = playbackVersion;
    pendingPlayback++;
    video.hidden = false;
    try {
      await video.play();
      if (version !== playbackVersion) {
        if (!wantsPlayback()) video.pause();
        return false;
      }
      return true;
    } catch {
      if (version === playbackVersion) video.hidden = true;
      return false;
    } finally {
      pendingPlayback--;
      if (pendingPlayback === 0 && videos.every((item) => item.paused)) {
        playbackRequested = false;
      }
      updateToggle();
    }
  };

  const updateToggle = () => {
    if (motionToggle) {
      motionToggle.textContent = videos.some((video) => !video.paused && !video.hidden)
        ? root.lang === 'en'
          ? 'Pause background video'
          : '背景動画を停止'
        : root.lang === 'en'
          ? 'Play background video'
          : '背景動画を再生';
    }
  };

  const stopVideos = () => {
    playbackRequested = false;
    playbackVersion++;
    videos.forEach((video) => {
      video.pause();
    });
    updateToggle();
  };

  const finishOpening = () => {
    root.dataset.homeOpening = 'complete';
    unlockPage();
  };

  if (motionToggle) {
    motionToggle.hidden = false;
    motionToggle.addEventListener('focus', finishOpening);
    motionToggle.addEventListener('click', () => {
      finishOpening();
      if (playbackRequested) {
        stopVideos();
      } else {
        playbackRequested = true;
        playbackVersion++;
        if (isDesktop.matches) void playVideo(backgroundVideo);
        void playVideo(heroVideo);
      }
    });
  }
  videos.forEach((video) => {
    video.addEventListener('play', updateToggle);
    video.addEventListener('pause', updateToggle);
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      stopVideos();
      finishOpening();
    }
  });
  updateToggle();

  const skipOpening = () => {
    root.dataset.homeOpening = 'skip';
    if (isDesktop.matches) {
      void playVideo(backgroundVideo);
    } else if (backgroundVideo) {
      backgroundVideo.hidden = true;
    }
    void playVideo(heroVideo);
    unlockPage();
  };

  if (root.dataset.homeOpening === 'skip') {
    skipOpening();
    return;
  }

  rememberOpening();
  if (reducedMotion.matches) {
    skipOpening();
    return;
  }

  document.body.style.overflow = 'hidden';

  if (hero && introMessage) {
    const heroRect = hero.getBoundingClientRect();
    const introRect = introMessage.getBoundingClientRect();
    introMessage.style.setProperty(
      '--home-opening-shift',
      `${String(heroRect.top - introRect.top)}px`,
    );
  }

  let finished = false;
  const finishOnce = () => {
    if (finished) return;
    finished = true;
    finishOpening();
  };

  introMessage?.addEventListener('animationend', (event) => {
    if (event.animationName === 'home-opening-fade') finishOnce();
  });

  window.setTimeout(finishOnce, 5500);

  const backgroundPlayback = playVideo(backgroundVideo);
  void playVideo(heroVideo);
  root.dataset.homeOpening = 'playing';

  void backgroundPlayback.then((backgroundPlayed) => {
    if (!backgroundPlayed) finishOnce();
  });
};
