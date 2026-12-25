package com.pravix.music;

import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PravixMedia")
public class PravixMediaPlugin extends Plugin {
    private static PravixMediaPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    public static void dispatchAction(String action, long seekMs) {
        if (instance == null) return;
        JSObject ret = new JSObject();
        ret.put("action", action);
        if (seekMs >= 0) ret.put("seekMs", seekMs);
        instance.notifyListeners("mediaAction", ret);
    }

    @PluginMethod
    public void updateState(PluginCall call) {
        Intent i = new Intent(getContext(), PravixMediaService.class);
        i.putExtra("title", call.getString("title", "Pravix"));
        i.putExtra("artist", call.getString("artist", ""));
        i.putExtra("thumb", call.getString("thumb", ""));
        i.putExtra("durationMs", call.getDouble("durationMs", 0.0).longValue());
        i.putExtra("positionMs", call.getDouble("positionMs", 0.0).longValue());
        i.putExtra("playing", Boolean.TRUE.equals(call.getBoolean("playing", false)));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(i);
        } else {
            getContext().startService(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent i = new Intent(getContext(), PravixMediaService.class);
        getContext().stopService(i);
        call.resolve();
    }
}
