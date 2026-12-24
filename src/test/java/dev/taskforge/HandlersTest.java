package dev.taskforge;

import static dev.taskforge.Tasks.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.data.redis.core.*;
import org.springframework.web.server.ResponseStatusException;

class HandlersTest {
  @Test
  void validateAllBounds() {
    for (String name : new String[] {null, " ", "x".repeat(81), "\0"})
      invalid(new Spec(name, "WORDS", "ok", 1, 0, 0, 0));
    for (String kind : new String[] {null, "SHELL"}) invalid(new Spec("x", kind, "ok", 1, 0, 0, 0));
    for (String payload : new String[] {null, " ", "x".repeat(8193), "\0"})
      invalid(new Spec("x", "WORDS", payload, 1, 0, 0, 0));
    for (int n : new int[] {0, 6}) invalid(new Spec("x", "JSON", "ok", n, 0, 0, 0));
    for (int n : new int[] {-1, 6}) invalid(new Spec("x", "JSON", "ok", 1, n, 0, 0));
    for (int n : new int[] {-1, 604801}) invalid(new Spec("x", "JSON", "ok", 1, 0, n, 0));
    for (int n : new int[] {-1, 29, 86401}) invalid(new Spec("x", "JSON", "ok", 1, 0, 0, n));
    new Spec("x", "WORDS", "a", 5, 5, 604800, 86400).validate();
    for (int n : new int[] {-1, 17})
      assertThrows(
          IllegalArgumentException.class, () -> new Engine(null, null, n, false, "x", false, 0));
    for (long n : new long[] {-1, 10001})
      assertThrows(
          IllegalArgumentException.class, () -> new Engine(null, null, 0, false, "x", false, n));
    assertThrows(
        IllegalArgumentException.class,
        () -> new Engine(null, null, 1, false, "bad name", false, 0));
  }

  void invalid(Spec s) {
    assertThrows(ResponseStatusException.class, s::validate);
  }

  Outcome run(String kind, String value) {
    return Tasks.execute(
        new Claim(
            new Job("id", "x", kind, 0, 0, "RUNNING", 1, 2, 0, 0, "w", null, null, null),
            value,
            "token"));
  }

  @Test
  void processors() {
    assertEquals("{\"a\":1}", run("JSON", "{ \"a\" : 1 }").result());
    assertNotNull(run("JSON", "{").error());
    assertNotNull(run("NO", "x").error());
    assertNotNull(run("NUMBERS", ",,").error());
    assertNotNull(run("NUMBERS", "1e99999999").error());
    assertEquals("Count: 2 · Sum: 2.5 · Mean: 1.25", run("NUMBERS", "-1.5, 4").result());
  }

  @Test
  @SuppressWarnings("unchecked")
  void brokerAndHeartbeats() {
    var rabbit = mock(RabbitTemplate.class);
    var redis = mock(StringRedisTemplate.class);
    ZSetOperations<String, String> ops = mock(ZSetOperations.class);
    when(redis.opsForZSet()).thenReturn(ops);
    when(ops.range(ClusterBus.KEY, 0, -1)).thenReturn(Set.of("z", "a"));
    var bus = new ClusterBus(rabbit, redis);
    assertEquals("Distributed", bus.mode());
    assertTrue(ClusterBus.readyQueue().isDurable());
    bus.send("id");
    verify(rabbit).convertAndSend(ClusterBus.QUEUE, "id");
    when(rabbit.receiveAndConvert(ClusterBus.QUEUE)).thenReturn("id");
    assertEquals("id", bus.take());
    bus.beat("w", 13000);
    verify(ops).add(ClusterBus.KEY, "w", 13000);
    assertEquals(List.of("a", "z"), bus.active(13000));
    verify(ops).removeRangeByScore(ClusterBus.KEY, 0, 3000);
  }
}
