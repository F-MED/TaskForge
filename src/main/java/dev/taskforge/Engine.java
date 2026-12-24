package dev.taskforge;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import java.util.function.LongSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
class Engine {
  private static final Logger LOG = LoggerFactory.getLogger(Engine.class);
  private final Store store;
  private final Bus bus;
  private final int workers;
  private final boolean dispatch;
  private final String node;
  private final boolean demo;
  private final long latency;
  private final ScheduledExecutorService pool;

  Engine(
      Store store,
      Bus bus,
      @Value("${forge.workers:3}") int workers,
      @Value("${forge.dispatch:true}") boolean dispatch,
      @Value("${forge.node:local}") String node,
      @Value("${forge.demo:true}") boolean demo,
      @Value("${forge.latency:2200}") long latency) {
    if (workers < 0
        || workers > 16
        || latency < 0
        || latency > 10000
        || !node.matches("[A-Za-z0-9_-]{1,64}"))
      throw new IllegalArgumentException("Invalid worker configuration");
    this.store = store;
    this.bus = bus;
    this.workers = workers;
    this.dispatch = dispatch;
    this.node = node;
    this.demo = demo;
    this.latency = latency;
    pool = Executors.newScheduledThreadPool(workers + 1);
  }

  @EventListener(ApplicationReadyEvent.class)
  void start() {
    if (dispatch) {
      if (demo) store.seed(System.currentTimeMillis());
      repeat(() -> cycle(System.currentTimeMillis()));
    }
    for (int i = 1; i <= workers; i++) {
      String name = node + "-" + i;
      repeat(() -> work(name, System::currentTimeMillis));
    }
  }

  private void repeat(Runnable action) {
    pool.scheduleWithFixedDelay(() -> guard(action), 0, 500, TimeUnit.MILLISECONDS);
  }

  void guard(Runnable action) {
    try {
      action.run();
    } catch (RuntimeException ex) {
      LOG.warn("Scheduler operation failed: {}", ex.getClass().getSimpleName());
    }
  }

  void cycle(long now) {
    store.recover(now);
    store.reserve(now).forEach(bus::send);
  }

  void work(String name, LongSupplier clock) {
    long now = clock.getAsLong();
    bus.beat(name, now);
    if (store.paused()) return;
    String id = bus.take();
    if (id == null) return;
    var claim = store.claim(id, name, now);
    if (claim == null) return;
    try {
      Thread.sleep(latency);
      store.finish(claim, Tasks.execute(claim), clock.getAsLong());
    } catch (InterruptedException ex) {
      Thread.currentThread().interrupt(); // The next scheduler pass will reclaim the lease.
    }
  }

  @PreDestroy
  void stop() {
    pool.shutdownNow();
  }
}
