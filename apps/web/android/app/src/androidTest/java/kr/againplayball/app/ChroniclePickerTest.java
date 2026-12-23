package kr.againplayball.app;

import static org.junit.Assert.*;
import android.content.Intent;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Native Android contract checks, runnable with connectedDebugAndroidTest. */
@RunWith(AndroidJUnit4.class)
public class ChroniclePickerTest {
    private static final String DOC = "{\"exportSchemaVersion\":1,\"kind\":\"CHRONICLE_JSON\",\"notAGameBackup\":true,\"playerDisplayName\":\"오하늘\"}";
    @Test public void opensOneNewJsonDocumentWithNoPathAndNoPersistedPermission() {
        Intent intent = ChronicleFiles.pickerIntent("오하늘.json");
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, intent.getAction());
        assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE));
        assertEquals("application/json", intent.getType());
        assertEquals("오하늘.json", intent.getStringExtra(Intent.EXTRA_TITLE));
        assertNull(intent.getData());
        assertEquals(0, intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    }
    @Test public void rejectsBackupsNonJsonPathsAndOversizePayloads() {
        assertTrue(ChronicleFiles.accepts("오하늘.json", DOC));
        assertFalse(ChronicleFiles.accepts("../player.json", DOC));
        assertFalse(ChronicleFiles.accepts("player.txt", DOC));
        assertFalse(ChronicleFiles.accepts("player.json", DOC.replace("true", "false")));
        assertFalse(ChronicleFiles.accepts("player.json", "{\"kind\":\"BACKUP\"}"));
        assertFalse(ChronicleFiles.accepts("player.json", "not json"));
        assertFalse(ChronicleFiles.accepts("player.json", DOC + new String(new char[128 * 1024])));
    }
}
