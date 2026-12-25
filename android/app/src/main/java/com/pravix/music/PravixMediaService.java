package com.pravix.music;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class PravixMediaService extends Service {
    public static final String CHANNEL_ID = "pravix_playback";
    public static final int NOTIF_ID = 7701;

    public static final String ACTION_PLAY = "com.pravix.music.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.pravix.music.ACTION_PAUSE";
    public static final String ACTION_NEXT = "com.pravix.music.ACTION_NEXT";
    public static final String ACTION_PREV = "com.pravix.music.ACTION_PREV";

    public static volatile boolean isCurrentlyPlaying = false;

    private MediaSession mediaSession;
    private PowerManager.WakeLock wakeLock;
    private String currentTitle = "Pravix";
    private String currentArtist = "";
    private String currentThumbUrl = "";
    private Bitmap currentBitmap = null;
    private long currentDurationMs = 0;
    private long currentPositionMs = 0;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Pravix::MediaWakeLock");
        }

        mediaSession = new MediaSession(this, "PravixMediaSession");
        mediaSession.setFlags(
            MediaSession.FLAG_HANDLES_MEDIA_BUTTONS |
            MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                PravixMediaPlugin.dispatchAction("play", -1);
            }

            @Override
            public void onPause() {
                PravixMediaPlugin.dispatchAction("pause", -1);
            }

            @Override
            public void onSkipToNext() {
                PravixMediaPlugin.dispatchAction("next", -1);
            }

            @Override
            public void onSkipToPrevious() {
                PravixMediaPlugin.dispatchAction("prev", -1);
            }

            @Override
            public void onSeekTo(long pos) {
                PravixMediaPlugin.dispatchAction("seek", pos);
            }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_STICKY;
        String action = intent.getAction();
        if (ACTION_PLAY.equals(action)) {
            PravixMediaPlugin.dispatchAction("play", -1);
            return START_STICKY;
        } else if (ACTION_PAUSE.equals(action)) {
            PravixMediaPlugin.dispatchAction("pause", -1);
            return START_STICKY;
        } else if (ACTION_NEXT.equals(action)) {
            PravixMediaPlugin.dispatchAction("next", -1);
            return START_STICKY;
        } else if (ACTION_PREV.equals(action)) {
            PravixMediaPlugin.dispatchAction("prev", -1);
            return START_STICKY;
        }

        String title = intent.getStringExtra("title");
        String artist = intent.getStringExtra("artist");
        String thumb = intent.getStringExtra("thumb");
        long durationMs = intent.getLongExtra("durationMs", 0);
        long positionMs = intent.getLongExtra("positionMs", 0);
        boolean playing = intent.getBooleanExtra("playing", false);

        if (title != null && !title.isEmpty()) currentTitle = title;
        if (artist != null) currentArtist = artist;
        currentDurationMs = Math.max(0, durationMs);
        currentPositionMs = Math.max(0, positionMs);
        isCurrentlyPlaying = playing;

        if (playing && wakeLock != null && !wakeLock.isHeld()) {
            try { wakeLock.acquire(4 * 60 * 60 * 1000L); } catch (Exception ignored) {}
        } else if (!playing && wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Exception ignored) {}
        }

        if (thumb != null && !thumb.isEmpty() && !thumb.equals(currentThumbUrl)) {
            currentThumbUrl = thumb;
            currentBitmap = null;
            fetchArtAsync(thumb);
        }

        updateSessionAndNotification(playing);
        return START_STICKY;
    }

    private void fetchArtAsync(final String urlStr) {
        new Thread(() -> {
            try {
                URL url = new URL(urlStr);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(4000);
                conn.connect();
                try (InputStream is = conn.getInputStream()) {
                    Bitmap bmp = BitmapFactory.decodeStream(is);
                    if (bmp != null && urlStr.equals(currentThumbUrl)) {
                        currentBitmap = bmp;
                        updateSessionAndNotification(isCurrentlyPlaying);
                    }
                }
            } catch (Exception ignored) {}
        }).start();
    }

    private void updateSessionAndNotification(boolean playing) {
        if (mediaSession == null) return;

        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, "Pravix Music")
            .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
        if (currentBitmap != null) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentBitmap);
        }
        mediaSession.setMetadata(meta.build());

        long actions = PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS
            | PlaybackState.ACTION_SEEK_TO;

        PlaybackState state = new PlaybackState.Builder()
            .setActions(actions)
            .setState(
                playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                currentPositionMs,
                playing ? 1.0f : 0.0f
            )
            .build();
        mediaSession.setPlaybackState(state);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent prevPi = servicePi(ACTION_PREV, 1);
        PendingIntent togglePi = servicePi(playing ? ACTION_PAUSE : ACTION_PLAY, 2);
        PendingIntent nextPi = servicePi(ACTION_NEXT, 3);

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        nb.setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText("Pravix")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(contentPi)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "Previous", prevPi)
            .addAction(
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? "Pause" : "Play",
                togglePi
            )
            .addAction(android.R.drawable.ic_media_next, "Next", nextPi)
            .setStyle(new Notification.MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2));

        if (currentBitmap != null) {
            nb.setLargeIcon(currentBitmap);
        }

        Notification notif = nb.build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private PendingIntent servicePi(String action, int reqCode) {
        Intent i = new Intent(this, PravixMediaService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Pravix Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public void onDestroy() {
        isCurrentlyPlaying = false;
        if (wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Exception ignored) {}
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
