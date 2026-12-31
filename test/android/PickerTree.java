package org.example.ktobserve;

import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import java.nio.charset.StandardCharsets;

// Synthetic emulator only. Capture picker controls without password or OTP values.
final class PickerTree {
    private StringBuilder xml;
    private int count;
    private int fields;
    private int missing;
    private int hiddenFields;
    private int recovered;
    private Rect focus;
    private boolean focusSeen;

    Bundle read(UiAutomation ui) {
        int previous = -1;
        for (int i = 0; i < 20; i++) {
            xml = new StringBuilder("<hierarchy>");
            count = 0;
            fields = 0;
            missing = 0;
            hiddenFields = 0;
            recovered = 0;
            focus = null;
            focusSeen = false;
            // On the API 35 test image an incomplete WebView subtree can
            // remain cached even after refreshing its root. Read each child
            // synchronously and do not carry virtual nodes across frames.
            if (i > 0) ui.clearCache();
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null && root.refresh()) {
                // WebView can leave the input that just received focus out of
                // its parent's children. Ask for the focused node directly.
                AccessibilityNodeInfo held = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                boolean input = held != null && held.isVisibleToUser() &&
                    "com.leeguooooo.bwupreview".equals(String.valueOf(held.getPackageName())) &&
                    "android.widget.EditText".equals(String.valueOf(held.getClassName()));
                if (input) {
                    focus = new Rect();
                    held.getBoundsInScreen(focus);
                }
                walk(root);
                if (input && !focusSeen) {
                    recovered = 1;
                    walk(held);
                }
            }
            // Chromium can publish the heading before any of the inputs.
            // A child that is announced but unreadable means a partial frame:
            // keep reading instead of reporting a form without that input.
            if (count > 5 && count == previous && (fields == 4 || (i >= 2 && missing == 0))) break;
            previous = count;
            android.os.SystemClock.sleep(250);
        }
        Bundle out = new Bundle();
        byte[] data = xml.append("</hierarchy>").toString().getBytes(StandardCharsets.UTF_8);
        out.putInt("missing", missing);
        out.putInt("hiddenFields", hiddenFields);
        out.putInt("recovered", recovered);
        out.putString("tree", android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP));
        return out;
    }

    private void walk(AccessibilityNodeInfo node) {
        if (node == null) return;
        boolean include = node.isVisibleToUser() &&
            "com.leeguooooo.bwupreview".equals(String.valueOf(node.getPackageName()));
        if (!include && "android.widget.EditText".equals(String.valueOf(node.getClassName()))) hiddenFields++;
        if (include) {
            count++;
            if ("android.widget.EditText".equals(String.valueOf(node.getClassName()))) fields++;
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            boolean focused = node.isFocused();
            if (focus != null && "android.widget.EditText".equals(String.valueOf(node.getClassName()))) {
                focused = bounds.equals(focus);
                focusSeen |= focused;
            }
            xml.append("<node package='com.leeguooooo.bwupreview'");
            attr("class", node.getClassName());
            attr("resource-id", node.getViewIdResourceName());
            attr("text", node.isPassword() ? "" : node.getText());
            attr("focused", Boolean.toString(focused));
            attr("password", Boolean.toString(node.isPassword()));
            attr("bounds", bounds.toShortString());
            xml.append(">");
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i, 0);
            if (child == null) missing++;
            walk(child);
        }
        if (include) xml.append("</node>");
    }

    private void attr(String key, CharSequence value) {
        // XML parsers normalize literal attribute newlines to spaces. Preserve
        // the native dialog's exact package, blank separator and account name.
        xml.append(" ").append(key).append("=").append('"')
            .append(android.text.TextUtils.htmlEncode(value == null ? "" : value.toString())
                .replace("\n", "&#10;").replace("\r", "&#13;").replace("\t", "&#9;")).append('"');
    }
}
