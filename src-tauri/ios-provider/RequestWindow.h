#pragma once

// Uptime protects against wall-clock changes. Wall time also accounts for
// sleep. Both clocks must still belong to this one foreground request.
static inline int KTWithinRequest(double started, double wall, double uptimeNow, double wallNow) {
    return uptimeNow >= started && uptimeNow - started < 90.0 &&
           wallNow >= wall && wallNow - wall < 90.0;
}

static inline int KTCanDeliverCode(double generated, double checked, double expires) {
    return checked >= generated && expires - checked > 1.0;
}
