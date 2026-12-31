package dev.keytomo.autofill;

// Exactly one active fill request. An old intent, delayed cancellation or
// activity teardown must never consume a newer request. No view or credential
// is stored here. The pending value is just the target's field IDs and binding.
final class FillRequests<T> {
    private String id;
    private long deadline;
    private T pending;
    private boolean claimed;

    synchronized void begin(String next, long expiresAt) {
        if (next == null || next.isEmpty()) throw new IllegalArgumentException();
        id = next;
        deadline = expiresAt;
        pending = null;
        claimed = false;
    }

    private boolean matches(String requested, long now) {
        if (id == null || !id.equals(requested)) return false;
        if (now < deadline) return true;
        cancel(requested);
        return false;
    }

    synchronized boolean offer(String requested, T value, long now) {
        if (!matches(requested, now) || value == null || claimed || pending != null) return false;
        pending = value;
        return true;
    }

    synchronized T claim(String requested, long now) {
        if (!matches(requested, now) || claimed || pending == null) return null;
        T value = pending;
        pending = null;
        claimed = true;
        return value;
    }

    synchronized boolean active(String requested, long now) {
        return matches(requested, now) && claimed;
    }

    synchronized boolean complete(String requested, long now) {
        if (!active(requested, now)) return false;
        cancel(requested);
        return true;
    }

    synchronized void cancel(String requested) {
        if (id != null && id.equals(requested)) {
            id = null;
            pending = null;
            claimed = false;
            deadline = 0;
        }
    }
}
