/**
 * Reliable Android WebView YouTube playback engine using the official YouTube IFrame API.
 * Avoids 403 Forbidden errors from raw googlevideo.com URLs in Android WebView.
 */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YtCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onEnded: () => void;
  onTime: (currentSec: number, durationSec: number) => void;
  onError: (msg: string) => void;
}

class MobileYtEngine {
  private player: any = null;
  private ready = false;
  private pendingId: string | null = null;
  private timer: number | null = null;
  private cbs: YtCallbacks | null = null;
  private wantsPlay = false;

  init(containerId: string, callbacks: YtCallbacks) {
    this.cbs = callbacks;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden && this.wantsPlay && this.player && this.ready) {
          setTimeout(() => {
            if (this.wantsPlay) {
              try { this.player.playVideo(); } catch { /* ignore */ }
            }
          }, 250);
          setTimeout(() => {
            if (this.wantsPlay) {
              try { this.player.playVideo(); } catch { /* ignore */ }
            }
          }, 900);
        }
      });
    }
    if (this.player) return;

    const create = () => {
      if (!window.YT?.Player || this.player) return;
      this.player = new window.YT.Player(containerId, {
        height: "200",
        width: "200",
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            this.ready = true;
            if (this.pendingId) {
              const id = this.pendingId;
              this.pendingId = null;
              this.loadAndPlay(id);
            }
          },
          onStateChange: (ev: any) => {
            const state = ev?.data;
            if (state === 1) {
              this.cbs?.onPlay();
              this.startPolling();
            } else if (state === 2) {
              if (typeof document !== "undefined" && document.hidden && this.wantsPlay) {
                try { this.player?.playVideo?.(); } catch { /* ignore */ }
                return;
              }
              this.cbs?.onPause();
              this.stopPolling();
            } else if (state === 0) {
              this.stopPolling();
              this.cbs?.onEnded();
            }
          },
          onError: (ev: any) => {
            this.stopPolling();
            this.cbs?.onError(`Player error (${ev?.data ?? "unknown"})`);
          },
        },
      });
    };

    if (window.YT?.Player) {
      create();
    } else {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        create();
      };
    }
  }

  private startPolling() {
    this.stopPolling();
    this.timer = window.setInterval(() => {
      if (!this.player || !this.ready) return;
      try {
        const cur = Number(this.player.getCurrentTime?.() || 0);
        const dur = Number(this.player.getDuration?.() || 0);
        this.cbs?.onTime(cur, dur);
      } catch { /* ignore */ }
    }, 450);
  }

  private stopPolling() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  loadAndPlay(videoId: string) {
    this.wantsPlay = true;
    if (!this.player || !this.ready) {
      this.pendingId = videoId;
      return;
    }
    try {
      this.player.loadVideoById({ videoId, startSeconds: 0 });
      this.player.playVideo();
    } catch {
      this.pendingId = videoId;
    }
  }

  play() {
    this.wantsPlay = true;
    try { this.player?.playVideo?.(); } catch { /* ignore */ }
  }

  pause() {
    this.wantsPlay = false;
    try { this.player?.pauseVideo?.(); } catch { /* ignore */ }
  }

  stop() {
    this.wantsPlay = false;
    this.stopPolling();
    try { this.player?.stopVideo?.(); } catch { /* ignore */ }
  }

  seekTo(sec: number) {
    try { this.player?.seekTo?.(sec, true); } catch { /* ignore */ }
  }
}

export const ytEngine = new MobileYtEngine();
