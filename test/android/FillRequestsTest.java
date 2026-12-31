package dev.keytomo.autofill;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

// Run against the production Java class. No Android framework, credentials,
// build profile or connected device is needed.
public final class FillRequestsTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("Unexpected fill request lifetime");
    }

    public static void main(String[] args) throws Exception {
        FillRequests<String> requests = new FillRequests<>();
        requests.begin("old", 100);
        check(requests.offer("old", "first", 10));
        requests.begin("new", 180);
        check(requests.offer("new", "second", 90));
        requests.cancel("old");
        check(requests.claim("old", 110) == null);
        check(requests.claim(null, 110) == null);
        check(!requests.complete("new", 110));
        check("second".equals(requests.claim("new", 110)));
        check(requests.claim("new", 110) == null);
        check(!requests.offer("new", "third", 110));
        check(requests.active("new", 179));
        check(!requests.complete("new", 180));
        check(!requests.active("new", 179));

        requests.begin("cancel-before", 200);
        requests.cancel("cancel-before");
        check(!requests.offer("cancel-before", "data", 190));
        requests.begin("cancel-after", 300);
        check(requests.offer("cancel-after", "data", 200));
        check(requests.claim("cancel-after", 250) != null);
        requests.cancel("cancel-after");
        check(!requests.complete("cancel-after", 270));
        requests.begin("superseded", 300);
        check(requests.offer("superseded", "data", 200));
        check(requests.claim("superseded", 210) != null);
        requests.begin("current", 400);
        check(!requests.active("superseded", 220));
        check(!requests.complete("superseded", 220));
        check(requests.offer("current", "data", 230));
        check(requests.claim("current", 400) == null);

        requests.begin("race", 500);
        check(requests.offer("race", "data", 401));
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger claims = new AtomicInteger(), deliveries = new AtomicInteger();
        Thread[] workers = new Thread[4];
        for (int i = 0; i < workers.length; i++) {
            workers[i] = new Thread(() -> {
                try { start.await(); } catch (InterruptedException e) { throw new AssertionError(e); }
                if (requests.claim("race", 410) != null) claims.incrementAndGet();
                if (requests.complete("race", 420)) deliveries.incrementAndGet();
            });
            workers[i].start();
        }
        start.countDown();
        for (Thread worker : workers) worker.join();
        check(claims.get()==1 && deliveries.get()==1 && !requests.active("race", 430));
        System.out.println("Android fill request expiry, cancellation, replacement and single delivery OK");
    }
}
