package kr.againplayball.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** One public chronicle, only to the document the player chooses. No path or storage permission. */
@CapacitorPlugin(name = "ChronicleFiles")
public class ChronicleFiles extends Plugin {
    private static final int MAX_BYTES = 128 * 1024;

    static Intent pickerIntent(String name) {
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
    }

    static boolean accepts(String name, String payload) {
        if (name == null || name.length() > 100 || !name.endsWith(".json")
            || name.contains("/") || name.contains("\\") || name.codePoints().anyMatch(Character::isISOControl)
            || payload == null || payload.length() > MAX_BYTES || payload.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) return false;
        try {
            JSONObject doc = new JSONObject(payload);
            return "CHRONICLE_JSON".equals(doc.optString("kind")) && doc.optInt("exportSchemaVersion") == 1
                && Boolean.TRUE.equals(doc.opt("notAGameBackup"));
        } catch (JSONException ex) { return false; }
    }

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("fileName");
        if (!accepts(name, call.getString("payload"))) { call.reject("유효한 연대기 파일이 아닙니다."); return; }
        getBridge().executeOnMainThread(() -> {
            try { startActivityForResult(call, pickerIntent(name), "onDocument"); }
            catch (RuntimeException ex) { call.reject("시스템 파일 선택기를 열 수 없습니다."); }
        });
    }

    @ActivityCallback
    private void onDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            JSObject reply = new JSObject();
            reply.put("saved", false);
            call.resolve(reply);
            return;
        }
        Uri uri = result.getData() == null ? null : result.getData().getData();
        String payload = call.getString("payload");
        if (result.getResultCode() != Activity.RESULT_OK || uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
            || !accepts(call.getString("fileName"), payload)) { call.reject("저장 위치나 파일을 확인할 수 없습니다."); return; }
        getBridge().execute(() -> {
            try {
                try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException("No document stream");
                    output.write(payload.getBytes(StandardCharsets.UTF_8));
                }
                JSObject reply = new JSObject();
                reply.put("saved", true);
                call.resolve(reply);
            } catch (IOException | RuntimeException ex) { call.reject("선택한 위치에 파일을 저장하지 못했습니다."); }
        });
    }
}
