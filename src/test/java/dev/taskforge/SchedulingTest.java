package dev.taskforge;

import static dev.taskforge.Tasks.*;
import static org.junit.jupiter.api.Assertions.*;

import java.net.URI;
import java.net.http.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    useMainMethod = SpringBootTest.UseMainMethod.ALWAYS,
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:tests;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "forge.demo=false",
      "forge.dispatch=false",
      "forge.workers=0"
    })
class SchedulingTest {
  @Autowired Store store;
  @Autowired JdbcTemplate db;
  @Autowired Environment env;
  final long now = 1750000000000L;
  final Spec sample = new Spec("Digest", "WORDS", "a b a", 3, 0, 0, 0);

  @BeforeEach
  void clean() {
    db.update("delete from tasks");
    store.pause(false);
  }

  @Test
  void claimIsExclusiveAndTokenFencesLateResults() throws Exception {
    var id = store.create(sample, now).id();
    var pool = Executors.newFixedThreadPool(10);
    var gate = new CyclicBarrier(10);
    try {
      List<Future<Claim>> work = new ArrayList<>();
      for (int i = 0; i < 10; i++) {
        String worker = "racer-" + i;
        work.add(
            pool.submit(
                () -> {
                  gate.await(5, TimeUnit.SECONDS);
                  return store.claim(id, worker, now);
                }));
      }
      List<Claim> winners = new ArrayList<>();
      for (var f : work) {
        var c = f.get(10, TimeUnit.SECONDS);
        if (c != null) winners.add(c);
      }
      assertEquals(1, winners.size());
      var old = winners.get(0);
      assertFalse(store.finish(old, Tasks.execute(old), now + 20000));
      store.recover(now + 20000);
      assertEquals("RETRYING", store.detail(id).job().status());
      assertNull(store.claim(id, "early", now + 21999));
      var replacement = store.claim(id, "replacement", now + 22000);
      assertFalse(store.finish(old, Tasks.execute(old), now + 22001));
      assertTrue(store.finish(replacement, Tasks.execute(replacement), now + 22002));
      assertFalse(store.finish(replacement, Tasks.execute(replacement), now + 22003));
      var detail = store.detail(id);
      assertEquals(2, detail.job().attempts());
      assertEquals(5, detail.events().size());
      assertTrue(detail.job().result().contains("Unique: 2"));
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void delayedDispatchLostMessageRecoveryAndPause() {
    var id = store.create(new Spec("Later", "JSON", "{}", 1, 0, 10, 0), now).id();
    assertTrue(store.reserve(now).isEmpty());
    store.pause(true);
    assertTrue(store.reserve(now + 10000).isEmpty());
    assertNull(store.claim(id, "n", now + 10000));
    store.pause(false);
    assertEquals(List.of(id), store.reserve(now + 10000));
    assertTrue(store.reserve(now + 24999).isEmpty());
    assertEquals(List.of(id), store.reserve(now + 25000));
    var c = store.claim(id, "n", now + 25000);
    assertEquals("CANCELLED", store.update(id, "cancel", now + 25001).status());
    assertFalse(store.finish(c, Tasks.execute(c), now + 25001));
    assertThrows(ResponseStatusException.class, () -> store.update(id, "cancel", now));
    assertThrows(ResponseStatusException.class, () -> store.update(id, "redrive", now));
    assertThrows(ResponseStatusException.class, () -> store.update(id, "bad", now));
    assertThrows(ResponseStatusException.class, () -> store.detail("missing"));
    for (int i = 0; i < 20; i++) store.create(sample, now);
    assertEquals(12, store.reserve(now).size());
    assertTrue(store.reserve(now).isEmpty());
  }

  @Test
  void retriesAreExponentialAndRedriveKeepsHistory() {
    var bus = new LocalBus();
    var engine = new Engine(store, bus, 0, false, "test", false, 0);
    var id = store.create(new Spec("Fault injection", "NUMBERS", "2,3", 3, 3, 0, 0), now).id();
    AtomicLong clock = new AtomicLong(now);
    engine.work("node", clock::get);
    store.pause(true);
    engine.work("node", clock::get);
    store.pause(false);
    for (long offset : new long[] {0, 2000, 6000}) {
      clock.set(now + offset);
      engine.cycle(clock.get());
      engine.work("node", clock::get);
      var job = store.detail(id).job();
      if (offset < 6000) assertEquals(now + (offset == 0 ? 2000 : 6000), job.dueAt());
    }
    assertEquals("DEAD", store.detail(id).job().status());
    store.update(id, "redrive", now + 7000);
    clock.set(now + 7000);
    engine.cycle(clock.get());
    engine.work("node", clock::get);
    assertTrue(store.detail(id).job().result().contains("Mean: 2.5"));
    assertEquals(10, store.detail(id).events().size());
    bus.send(id);
    engine.work("node", clock::get);
    assertEquals(List.of("node"), bus.active(now + 7000));
    assertTrue(bus.active(now + 17000).isEmpty());
    engine.guard(
        () -> {
          throw new IllegalStateException();
        });
    engine.stop();
  }

  @Test
  void recurringTaskResetsAttemptsAndCanBeCancelled() {
    var j = store.create(new Spec("Repeat", "CHECKSUM", "abc", 1, 0, 0, 30), now);
    var c = store.claim(j.id(), "w", now);
    assertTrue(store.finish(c, Tasks.execute(c), now + 100));
    var repeat = store.detail(j.id()).job();
    assertEquals("QUEUED", repeat.status());
    assertEquals(0, repeat.attempts());
    assertEquals(now + 30100, repeat.dueAt());
    assertEquals(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", repeat.result());
    store.update(j.id(), "cancel", now + 200);
    assertTrue(store.reserve(now + 50000).isEmpty());
  }

  @Test
  void seedIsIdempotentAndSchedulerStartsAndStops() {
    store.pause(true);
    store.seed(now);
    assertTrue(store.snapshot(now, "Local", List.of()).jobs().isEmpty());
    store.pause(false);
    store.seed(now);
    var snapshot = store.snapshot(now, "Local", List.of());
    assertTrue(snapshot.ticks().size() > 100);
    store.seed(now);
    assertEquals(snapshot, store.snapshot(now, "Local", List.of()));
    for (boolean demo : new boolean[] {false, true}) {
      var service = new Engine(store, new LocalBus(), 1, true, "agent", demo, 0);
      service.start();
      service.stop();
    }
  }

  @Test
  void interruptedWorkerLeavesRecoverableClaim() throws Exception {
    var bus = new LocalBus();
    var worker = new Engine(store, bus, 0, false, "unit", false, 1);
    var id = store.create(sample, now).id();
    bus.send(id);
    var t =
        new Thread(
            () ->
                worker.work(
                    "agent",
                    () -> {
                      Thread.currentThread().interrupt();
                      return now;
                    }));
    t.start();
    t.join(4000);
    assertFalse(t.isAlive());
    assertEquals("RUNNING", store.detail(id).job().status());
    store.recover(now + 20001);
    assertEquals("RETRYING", store.detail(id).job().status());
    worker.stop();
  }

  HttpResponse<String> http(String path, String body) throws Exception {
    var req =
        HttpRequest.newBuilder(
            URI.create(
                "http://127.0.0.1:" + env.getProperty("local.server.port") + "/api/" + path));
    if (body != null)
      req.POST(HttpRequest.BodyPublishers.ofString(body))
          .header("Content-Type", "application/json")
          .header("X-TaskForge", "dashboard");
    return HttpClient.newHttpClient().send(req.build(), HttpResponse.BodyHandlers.ofString());
  }

  @Test
  void backgroundSchedulerAndDuplicatePublication() throws Exception {
    var job = store.create(sample, now);
    assertTrue(store.reserveOne(job.id(), now));
    assertFalse(store.reserveOne(job.id(), now));
    var bus = new LocalBus();
    var service = new Engine(store, bus, 1, true, "test", false, 0);
    try {
      service.start();
      for (int i = 0; i < 100 && !store.detail(job.id()).job().status().equals("SUCCEEDED"); i++)
        Thread.sleep(50);
      assertEquals("SUCCEEDED", store.detail(job.id()).job().status());
      assertEquals(List.of("test-1"), bus.active(System.currentTimeMillis()));
    } finally {
      service.stop();
    }
  }

  @Test
  void apiRoundTrip() throws Exception {
    assertEquals(200, http("health", null).statusCode());
    assertTrue(http("overview", null).body().contains("Local"));
    assertEquals(400, http("tasks", "{}").statusCode());
    var response = http("tasks", JSON.writeValueAsString(sample));
    assertEquals(201, response.statusCode(), response.body());
    var id = JSON.readTree(response.body()).get("id").asString();
    assertTrue(http("tasks/" + id, null).body().contains("Digest"));
    assertEquals(200, http("tasks/" + id + "/cancel", "").statusCode());
    assertEquals(409, http("tasks/" + id + "/cancel", "").statusCode());
    assertEquals(404, http("tasks/nonexistent", null).statusCode());
    assertTrue(http("queue/pause", "").body().contains("true"));
    assertTrue(http("queue/resume", "").body().contains("false"));
    assertEquals(400, http("queue/unknown", "").statusCode());
  }
}
