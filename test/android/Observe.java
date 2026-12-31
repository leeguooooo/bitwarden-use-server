package org.example.ktobserve;

import android.app.Instrumentation;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;

// Disposable emulator only. Read the current frame without requiring the
// entire WebView to stop animating. Only return known labels' coordinates.
public final class Observe extends Instrumentation {
    private final Bundle out = new Bundle();
    private static final String[] labels = {"Master password", "Auto", "日本語", "マスターパスワード"};

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    @Override public void onStart() {
        AccessibilityNodeInfo root = getUiAutomation().getRootInActiveWindow();
        if (root != null) walk(root);
        finish(0, out);
    }

    private void walk(AccessibilityNodeInfo node) {
        if (node == null) return;
        if (node.isVisibleToUser() && !node.isPassword() &&
            "com.leeguooooo.bwupreview".contentEquals(String.valueOf(node.getPackageName()))) {
            for (int i = 0; i < labels.length; i++) {
                if (!labels[i].equals(String.valueOf(node.getText())) &&
                    !labels[i].equals(String.valueOf(node.getContentDescription()))) continue;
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
