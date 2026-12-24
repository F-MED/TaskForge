package dev.taskforge;

import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

interface Bus {
  void send(String id);

  String take();

  void beat(String name, long now);

  List<String> active(long now);

  String mode();
}

@Component
@ConditionalOnProperty(name = "forge.distributed", havingValue = "false", matchIfMissing = true)
class LocalBus implements Bus {
  private final BlockingQueue<String> queue = new ArrayBlockingQueue<>(48);
  private final Map<String, Long> beats = new ConcurrentHashMap<>();

  public void send(String id) {
    queue.offer(id);
  }

  public String take() {
    return queue.poll();
  }

  public void beat(String name, long now) {
    beats.put(name, now);
  }

  public List<String> active(long now) {
    beats.entrySet().removeIf(e -> e.getValue() <= now - 10000);
    return beats.keySet().stream().sorted().toList();
  }

  public String mode() {
    return "Local";
  }
}

@Component
@ConditionalOnProperty(name = "forge.distributed", havingValue = "true")
class ClusterBus implements Bus {
  static final String QUEUE = "taskforge.ready.v1", KEY = "taskforge:workers";
  private final RabbitTemplate rabbit;
  private final StringRedisTemplate redis;

  ClusterBus(RabbitTemplate rabbit, StringRedisTemplate redis) {
    this.rabbit = rabbit;
    this.redis = redis;
  }

  @Bean
  static Queue readyQueue() {
    return new Queue(QUEUE, true, false, false, Map.of("x-message-ttl", 15000, "x-max-length", 96));
  }

  public void send(String id) {
    rabbit.convertAndSend(QUEUE, id);
  }

  public String take() {
    return (String) rabbit.receiveAndConvert(QUEUE);
  }

  public void beat(String name, long now) {
    redis.opsForZSet().add(KEY, name, now);
    redis.expire(KEY, Duration.ofSeconds(30));
  }

  public List<String> active(long now) {
    var scores = redis.opsForZSet();
    scores.removeRangeByScore(KEY, 0, now - 10000);
    return scores.range(KEY, 0, -1).stream().sorted().toList();
  }

  public String mode() {
    return "Distributed";
  }
}
