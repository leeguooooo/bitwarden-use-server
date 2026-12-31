package org.example.ktobserve;

import android.app.Instrumentation;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;

// Disposable emulator only. Read the current frame without requiring the
// entire WebView to stop animating. Only return known labels' coordinates.
public final class Observe extends Instrumentation {
    private Bundle out;
    private String expected;
    private int nodes;
    private static final String[] labels = {"Master password", "Auto", "日本語", "マスターパスワード"};

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        expected = "label" + args.getString("label");
        start();
    }

    @Override public void onStart() {
        android.app.UiAutomation ui = getUiAutomation();
        if ("labelpicker".equals(expected)) {
            finish(0, new PickerTree().read(ui));
            return;
        }
        // Chromium starts exposing its virtual children asynchronously after
        // an accessibility client connects. Keep the same connection alive.
        for (int frame = 0; frame < 24; frame++) {
            out = new Bundle();
            nodes = 0;
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null) walk(root);
            if (out.containsKey(expected)) break;
            android.os.SystemClock.sleep(350);
        }
        out.putInt("visibleNodes", nodes);
        finish(0, out);
    }

    private void walk(AccessibilityNodeInfo node) {
        if (node == null) return;
        if (node.isVisibleToUser() && !node.isPassword() &&
            "com.leeguooooo.bwupreview".contentEquals(String.valueOf(node.getPackageName()))) {
            nodes++;
            if (node.isClickable()) out.putString("classes", out.getString("classes", "") + node.getClassName() + " ");
            for (int i = 0; i < labels.length; i++) {
                String text = String.valueOf(node.getText());
                String description = String.valueOf(node.getContentDescription());
                // The unlocked vault is never opened. The login page's single
                // select may expose only its HTML id or combined list label.
                boolean language = i == 1 && (
                    "language".equals(node.getViewIdResourceName()) ||
                    (node.isClickable() && (text.contains("Language") || text.contains("Auto") ||
                        description.contains("Language") || description.contains("Auto"))) ||
                    "android.widget.Spinner".equals(String.valueOf(node.getClassName())) ||
                    "Language, Auto".equals(text) || "Language, Auto".equals(description) ||
                    "Auto, Language".equals(text) || "Auto, Language".equals(description));
                if (!language && !labels[i].equals(text) && !labels[i].equals(description)) continue;
                Rect bounds = new Rect();
                node.getBoundsInScreen(bounds);
                if (bounds.isEmpty()) continue;
                String key = "label" + i;
                String value = bounds.flattenToString();
                if (out.containsKey(key) && !value.equals(out.getString(key))) value = "ambiguous";
                out.putString(key, value);
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) walk(node.getChild(i));
    }
}
