package kr.againplayball.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Run with connectedDebugAndroidTest on an emulator or physical device. */
@RunWith(AndroidJUnit4.class)
public class PackagedAppTest {
    @Test
    public void targetAppHasItsBundledWebEntry() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("kr.againplayball.app", app.getPackageName());
        try (InputStream entry = app.getAssets().open("public/index.html")) {
            assertTrue("Missing bundled game entry", entry.read() != -1);
        }
    }
}
